// T-007 typed apiClient: base /api/v1 on the page's own origin, credentials same-origin,
// 401 -> sign-in redirect (INT-012.1x) except for the sign-in operations; one 503 retry (FE-020 AC7).
import { describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { createApiClient } from './client';
import { loadWithOneRetry } from './useApiQuery';

describe('shell apiClient', () => {
  it('calls the same origin under /api/v1 with credentials same-origin', async () => {
    let seen: Request | undefined;
    server.use(
      http.get(api('/health'), ({ request }) => {
        seen = request;
        return HttpResponse.json(fixtures.health);
      }),
    );
    const client = createApiClient({ origin: 'http://localhost:3000' });
    const { data } = await client.GET('/health');
    expect(data).toEqual(fixtures.health);
    expect(seen?.url).toBe('http://localhost:3000/api/v1/health');
    expect(seen?.credentials).toBe('same-origin');
  });

  it('defaults to the page origin', async () => {
    let url = '';
    server.use(
      http.get(api('/health'), ({ request }) => {
        url = request.url;
        return HttpResponse.json(fixtures.health);
      }),
    );
    await createApiClient().GET('/health');
    expect(url).toBe(`${window.location.origin}/api/v1/health`);
  });

  it('moves to sign-in on a 401 from a session operation', async () => {
    server.use(
      http.get(api('/users'), () => HttpResponse.json(fixtures.unauthenticated, { status: 401 })),
    );
    const onUnauthenticated = vi.fn();
    const { error } = await createApiClient({ onUnauthenticated }).GET('/users');
    expect(onUnauthenticated).toHaveBeenCalledOnce();
    expect(error).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('leaves a 401 from getCurrentSession to the session bootstrap (INT-012.1x)', async () => {
    server.use(
      http.get(api('/auth/sessions/current'), () =>
        HttpResponse.json(fixtures.unauthenticated, { status: 401 }),
      ),
    );
    const onUnauthenticated = vi.fn();
    const { error } = await createApiClient({ onUnauthenticated }).GET('/auth/sessions/current');
    expect(onUnauthenticated).not.toHaveBeenCalled();
    expect(error).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('does not redirect on 401 LINK_INVALID from confirmSignInLink (FE-002 AC3)', async () => {
    server.use(
      http.post(api('/auth/sessions'), () =>
        HttpResponse.json(
          {
            code: 'LINK_INVALID',
            message_vi: 'Liên kết không hợp lệ.',
            message_en: 'Invalid link.',
          },
          { status: 401 },
        ),
      ),
    );
    const onUnauthenticated = vi.fn();
    await createApiClient({ onUnauthenticated }).POST('/auth/sessions', {
      body: { token: 'synthetic-token' },
    });
    expect(onUnauthenticated).not.toHaveBeenCalled();
  });
});

describe('shell 503 retry once (FE-020 AC7)', () => {
  const client = () => createApiClient({ onUnauthenticated: () => {} });

  it('waits Retry-After seconds and retries once', async () => {
    let n = 0;
    server.use(
      http.get(api('/health'), () =>
        ++n === 1 ? unavailableResponse('60') : HttpResponse.json(fixtures.health),
      ),
    );
    const sleep = vi.fn(async () => {});
    const onUnavailable = vi.fn();
    const out = await loadWithOneRetry(() => client().GET('/health'), { sleep, onUnavailable });
    expect(out).toEqual({ ok: true, data: fixtures.health });
    expect(sleep).toHaveBeenCalledExactlyOnceWith(60);
    expect(onUnavailable).toHaveBeenCalledExactlyOnceWith(60);
    expect(n).toBe(2);
  });

  it('uses the header value, and 60 s when the header is missing', async () => {
    server.use(http.get(api('/health'), () => unavailableResponse('5')));
    const sleep = vi.fn(async () => {});
    await loadWithOneRetry(() => client().GET('/health'), { sleep });
    expect(sleep).toHaveBeenCalledWith(5);
    server.use(
      http.get(api('/health'), () => HttpResponse.json(fixtures.unavailable, { status: 503 })),
    );
    sleep.mockClear();
    await loadWithOneRetry(() => client().GET('/health'), { sleep });
    expect(sleep).toHaveBeenCalledWith(60);
  });

  it('gives up after the second 503 and returns the failure', async () => {
    let n = 0;
    server.use(
      http.get(api('/health'), () => {
        n++;
        return unavailableResponse();
      }),
    );
    const out = await loadWithOneRetry(() => client().GET('/health'), { sleep: async () => {} });
    expect(n).toBe(2);
    expect(out).toMatchObject({ ok: false, failure: { kind: 'http', status: 503 } });
  });

  it('does not retry other errors, and reports a network failure', async () => {
    let n = 0;
    server.use(
      http.get(api('/health'), () => {
        n++;
        return HttpResponse.json(fixtures.forbidden, { status: 403 });
      }),
    );
    const sleep = vi.fn(async () => {});
    const out = await loadWithOneRetry(() => client().GET('/health'), { sleep });
    expect(n).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: false, failure: { status: 403, body: { code: 'FORBIDDEN' } } });

    server.use(http.get(api('/health'), () => HttpResponse.error()));
    expect(await loadWithOneRetry(() => client().GET('/health'), { sleep })).toEqual({
      ok: false,
      failure: { kind: 'network' },
    });
  });
});
