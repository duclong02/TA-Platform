// T-008 edge Worker unit tests (ADR-0008; TC-121 Worker part, TC-011 IP source, TC-018 one origin,
// TC-113 Worker logs). No Cloudflare account needed: fetch, log, clock and ids are injected.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  handleRequest,
  STRIPPED_REQUEST_HEADERS,
  type Deps,
  type Env,
  type LogLine,
} from './worker';
import { ROUTE_TEMPLATES, routeTemplate } from './routes';

const SECRET = 'synthetic-proxy-secret';
const ORIGIN = 'https://tahub-api.example.test';
const TALENT_ID = '3f0c1d2e-4b5a-4c6d-8e7f-001122334455';
const CANARY = 'canary-Nguyễn-user@example.test';

function setup(
  upstream: (req: Request) => Response | Promise<Response> = () => new Response('{}'),
) {
  const seen: Request[] = [];
  const logs: LogLine[] = [];
  const assets = vi.fn(async () => new Response('<html>app</html>'));
  let t = 1000;
  const deps: Deps = {
    fetch: async (req) => {
      seen.push(req);
      return upstream(req);
    },
    log: (l) => logs.push(l),
    now: () => (t += 5),
    newId: () => 'generated-request-id',
  };
  const env: Env = { ASSETS: { fetch: assets }, API_ORIGIN: ORIGIN, PROXY_AUTH_SECRET: SECRET };
  const call = (path: string, init: RequestInit = {}) =>
    handleRequest(new Request(`https://tahub.example.test${path}`, init), env, deps);
  return { seen, logs, assets, call, env, deps };
}

describe('edge forwarding', () => {
  it('forwards method, path, query, body and headers to API_ORIGIN', async () => {
    const { seen, call } = setup();
    await call(`/api/v1/talents/${TALENT_ID}?x=1`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: '__Host-tahub_session=abc',
        origin: 'https://tahub.example.test',
      },
      body: JSON.stringify({ version: 3 }),
    });
    const req = seen[0]!;
    expect(req.url).toBe(`${ORIGIN}/api/v1/talents/${TALENT_ID}?x=1`);
    expect(req.method).toBe('PATCH');
    expect(await req.text()).toBe('{"version":3}');
    expect(req.headers.get('cookie')).toBe('__Host-tahub_session=abc');
    expect(req.headers.get('origin')).toBe('https://tahub.example.test');
    expect(req.headers.get('content-type')).toBe('application/json');
    expect(req.redirect).toBe('manual');
  });

  it('replaces spoofed X-Client-IP, X-Proxy-Auth, X-Real-IP and X-Forwarded-For (TC-121 c)', async () => {
    const { seen, call } = setup();
    await call('/api/v1/auth/sign-in-links', {
      method: 'POST',
      headers: {
        'cf-connecting-ip': '198.51.100.7',
        'x-client-ip': '203.0.113.66',
        'x-proxy-auth': 'browser-guess',
        'x-real-ip': '203.0.113.66',
        'x-forwarded-for': '203.0.113.66, 10.0.0.1',
      },
      body: '{"email":"user@example.test"}',
    });
    const h = seen[0]!.headers;
    expect(h.get('x-client-ip')).toBe('198.51.100.7');
    expect(h.get('x-proxy-auth')).toBe(SECRET);
    expect(h.get('x-real-ip')).toBeNull();
    expect(h.get('x-forwarded-for')).toBeNull();
    expect(STRIPPED_REQUEST_HEADERS).toEqual([
      'x-client-ip',
      'x-proxy-auth',
      'x-real-ip',
      'x-forwarded-for',
    ]);
  });

  it('sends no X-Client-IP when Cloudflare gave none, rather than the browser value', async () => {
    const { seen, call } = setup();
    await call('/api/v1/health', { headers: { 'x-client-ip': '203.0.113.66' } });
    expect(seen[0]!.headers.get('x-client-ip')).toBeNull();
  });

  it('keeps a well-formed X-Request-Id and replaces a malformed one', async () => {
    const { seen, call } = setup();
    await call('/api/v1/health', { headers: { 'x-request-id': 'req-12345678' } });
    await call('/api/v1/health', { headers: { 'x-request-id': 'bad id; with spaces' } });
    await call('/api/v1/health');
    expect(seen.map((r) => r.headers.get('x-request-id'))).toEqual([
      'req-12345678',
      'generated-request-id',
      'generated-request-id',
    ]);
  });

  it('passes the response through unchanged except Cache-Control: no-store', async () => {
    const { call } = setup(() => {
      const h = new Headers({
        'content-type': 'application/json',
        'cache-control': 'public, max-age=600',
        'x-request-id': 'r-1',
      });
      h.append(
        'set-cookie',
        '__Host-tahub_session=s1; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600',
      );
      h.append('set-cookie', 'other=1; Path=/');
      return new Response('{"user":{}}', { status: 201, statusText: 'Created', headers: h });
    });
    const res = await call('/api/v1/auth/sessions', { method: 'POST', body: '{"token":"t"}' });
    expect(res.status).toBe(201);
    expect(res.statusText).toBe('Created');
    expect(await res.text()).toBe('{"user":{}}');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.headers.getSetCookie()).toEqual([
      '__Host-tahub_session=s1; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600',
      'other=1; Path=/',
    ]);
  });

  it('does not follow redirects: a 3xx and its Location reach the browser as is', async () => {
    const { call } = setup(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://elsewhere.example.test/' },
        }),
    );
    const res = await call('/api/v1/health');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://elsewhere.example.test/');
  });

  it('answers 503 SERVICE_UNAVAILABLE with Retry-After 60 when the API cannot be reached', async () => {
    const { call } = setup(() => {
      throw new TypeError('connect failed');
    });
    const res = await call('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      details: { retryable: true },
    });
  });

  it('fails closed without forwarding when the secret or origin is missing', async () => {
    const { seen, env, deps } = setup();
    const res = await handleRequest(
      new Request('https://tahub.example.test/api/v1/health'),
      { ...env, PROXY_AUTH_SECRET: '' },
      deps,
    );
    expect(res.status).toBe(500);
    expect(seen).toHaveLength(0);
  });

  it('never serves internal operations (TC-106)', async () => {
    const { seen, call } = setup();
    const res = await call('/api/v1/internal/maintenance', { method: 'POST' });
    expect(res.status).toBe(404);
    expect(seen).toHaveLength(0);
  });

  it('hands non-API paths to static assets without calling the API, and logs the slip', async () => {
    const { seen, assets, call, logs } = setup();
    const res = await call('/talents/view?id=x');
    expect(await res.text()).toBe('<html>app</html>');
    expect(assets).toHaveBeenCalledOnce();
    expect(seen).toHaveLength(0);
    expect(logs).toEqual([expect.objectContaining({ route: 'static-fallback', status: 200 })]);
    expect(JSON.stringify(logs)).not.toContain('talents');
  });
});

describe('edge logging (TC-113)', () => {
  it('logs only method, route template, status, duration and request id', async () => {
    const { call, logs } = setup(() => new Response('{}', { status: 200 }));
    await call(`/api/v1/talents/${TALENT_ID}?q=${encodeURIComponent(CANARY)}`, {
      method: 'GET',
      headers: { cookie: `s=${encodeURIComponent(CANARY)}`, 'x-request-id': 'req-abcdefgh' },
    });
    await call('/api/v1/talents/search', { method: 'POST', body: JSON.stringify({ q: CANARY }) });
    expect(logs[0]).toEqual({
      method: 'GET',
      route: '/api/v1/talents/{talentId}',
      status: 200,
      durationMs: 5,
      requestId: 'req-abcdefgh',
    });
    expect(Object.keys(logs[1]!).sort()).toEqual([
      'durationMs',
      'method',
      'requestId',
      'route',
      'status',
    ]);
    const text = JSON.stringify(logs);
    for (const leak of [
      CANARY,
      encodeURIComponent(CANARY),
      TALENT_ID,
      'example.test',
      'cookie',
      '?',
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it('logs unknown paths and methods without echoing them', async () => {
    const { call, logs } = setup();
    await call(`/api/v1/${encodeURIComponent(CANARY)}`, { method: 'PROPFIND' });
    expect(logs[0]).toMatchObject({ method: 'OTHER', route: 'unmatched' });
    expect(JSON.stringify(logs)).not.toContain('canary');
  });

  it('writes one JSON line per API request through console.log in the deployed Worker', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const worker = (await import('./worker')).default;
    await worker.fetch(new Request('https://tahub.example.test/api/v1/health'), {
      ASSETS: { fetch: async () => new Response('') },
      API_ORIGIN: ORIGIN,
      PROXY_AUTH_SECRET: SECRET,
    });
    expect(spy).toHaveBeenCalledOnce();
    const line = JSON.parse(String(spy.mock.calls[0]![0]));
    expect(line).toMatchObject({ method: 'GET', route: '/api/v1/health', status: 200 });
    spy.mockRestore();
    fetchSpy.mockRestore();
  });
});

describe('edge route templates', () => {
  it('match the paths of contracts/openapi.yaml exactly', () => {
    const yaml = readFileSync(new URL('../../../contracts/openapi.yaml', import.meta.url), 'utf8');
    const contractPaths = [...yaml.matchAll(/^ {2}(\/[^:\s]*):\s*$/gm)].map((m) => m[1]);
    expect([...ROUTE_TEMPLATES].sort()).toEqual(contractPaths.sort());
  });
  it('map concrete paths to templates', () => {
    expect(routeTemplate(`/api/v1/parse-items/${TALENT_ID}/approve`)).toBe(
      '/api/v1/parse-items/{parseItemId}/approve',
    );
    expect(routeTemplate('/api/v1/health')).toBe('/api/v1/health');
    expect(routeTemplate('/api/v1/talents/a/b/c')).toBe('unmatched');
  });
});

describe('edge wrangler.jsonc', () => {
  const raw = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  // Strip // comments and trailing commas (JSONC) for a plain JSON parse.
  const cfg = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
  it('serves out/ as assets with SPA fallback; only /api/* runs the script', () => {
    expect(cfg.main).toBe('edge/worker.ts');
    expect(cfg.assets).toEqual({
      directory: './out',
      binding: 'ASSETS',
      not_found_handling: 'single-page-application',
      run_worker_first: ['/api/*'],
    });
  });
  it('turns off invocation logs, which would record URLs, headers and IPs (TC-113)', () => {
    expect(cfg.observability.logs.invocation_logs).toBe(false);
  });
  it('keeps the secret out of the config', () => {
    expect(raw).not.toMatch(/PROXY_AUTH_SECRET"\s*:/);
  });
});
