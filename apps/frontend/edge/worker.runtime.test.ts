// T-008 runtime test: the real Workers runtime (workerd via wrangler's local test harness, no
// Cloudflare account) with wrangler.jsonc and the built out/ directory. Proves the routing claims
// that unit tests cannot: static paths never run the script; /api/* does and is forwarded.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { createTestHarness, type TestHarness } from 'wrangler';

const root = new URL('..', import.meta.url).pathname;
const SECRET = 'synthetic-proxy-secret';

type Seen = { method: string; url: string; headers: IncomingMessage['headers']; body: string };
let upstream: Server;
const seen: Seen[] = [];
let harness: TestHarness;

/** The script's own log lines (one JSON object per API request). */
const scriptLogs = () =>
  harness
    .getLogs()
    .map((l) => String((l as { message?: unknown }).message ?? ''))
    .filter((m) => m.includes('durationMs'))
    .map((m) => JSON.parse(m) as Record<string, unknown>);

beforeAll(async () => {
  if (!existsSync(`${root}out/index.html`)) {
    throw new Error(
      'test:edge needs the static export: run `pnpm --filter @tahub/frontend build` first',
    );
  }
  upstream = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      res.setHeader('content-type', 'application/json');
      res.setHeader('set-cookie', [
        '__Host-tahub_session=s1; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=60',
        'second=2; Path=/',
      ]);
      res.end('{"status":"ok","version":"synthetic"}');
    });
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const port = (upstream.address() as { port: number }).port;
  harness = createTestHarness({
    root,
    workers: [
      {
        configPath: './wrangler.jsonc',
        vars: { API_ORIGIN: `http://127.0.0.1:${port}` },
        secrets: { PROXY_AUTH_SECRET: SECRET },
      },
    ],
  });
  await harness.listen();
}, 120_000);

afterAll(async () => {
  await harness?.close();
  await new Promise((r) => upstream?.close(r));
});

describe('edge runtime (workerd)', () => {
  it('serves static pages and SPA deep links without running the script', async () => {
    harness.clearLogs();
    for (const path of ['/', '/health', '/talents/view?id=3f0c1d2e-4b5a-4c6d-8e7f-a1b2c3d4e5f6']) {
      const res = await harness.fetch(path, { headers: { accept: 'text/html' } });
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain('TA Talent Hub');
      expect(res.headers.get('x-request-id')).toBeNull();
    }
    expect(seen).toHaveLength(0);
    expect(scriptLogs()).toEqual([]);
  });

  it('runs the script for /api/*: forwards with Worker-set headers and passes cookies back', async () => {
    harness.clearLogs();
    const res = await harness.fetch('/api/v1/health', {
      headers: {
        'x-client-ip': '203.0.113.66',
        'x-proxy-auth': 'browser-guess',
        'x-real-ip': '203.0.113.66',
        'x-forwarded-for': '203.0.113.66',
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.getSetCookie()).toEqual([
      '__Host-tahub_session=s1; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=60',
      'second=2; Path=/',
    ]);
    const req = seen.at(-1)!;
    expect(req.url).toBe('/api/v1/health');
    expect(req.headers['x-proxy-auth']).toBe(SECRET);
    expect(req.headers['x-client-ip']).not.toBe('203.0.113.66');
    expect(req.headers['x-real-ip']).toBeUndefined();
    expect(String(req.headers['x-forwarded-for'] ?? '')).not.toContain('203.0.113.66');
    expect(req.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const logs = scriptLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toEqual({
      method: 'GET',
      route: '/api/v1/health',
      status: 200,
      durationMs: expect.any(Number),
      requestId: req.headers['x-request-id'],
    });
  });

  it('logs no URL, query or body of an API request (TC-113)', async () => {
    harness.clearLogs();
    const canary = 'canary-user@example.test';
    await harness.fetch(`/api/v1/talents/search?probe=${encodeURIComponent(canary)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: canary }),
    });
    expect(seen.at(-1)!.body).toContain(canary);
    const all = JSON.stringify(harness.getLogs());
    expect(all).not.toContain('canary');
    expect(all).not.toContain('probe=');
  });
});
