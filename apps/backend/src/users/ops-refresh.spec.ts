// T-014: starting `tahub-ops-refresh` after a user change (TC-140 trigger part, TC-150 (g) shape).
import { JsonLogger } from '../common/logging/json-logger.js';
import { CloudRunJobRefresh, METADATA_TOKEN_URL } from './ops-refresh.js';

const JOB = 'projects/tahub-stg-000/locations/asia-southeast1/jobs/tahub-ops-refresh';

function setup(respond: (url: string) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const logs: string[] = [];
  const f = (async (u: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(u), init: init ?? {} });
    return respond(String(u));
  }) as typeof fetch;
  const t = new CloudRunJobRefresh(
    { job: JOB, runApiBaseUrl: 'https://run.stub', fetch: f, timeoutMs: 200 },
    new JsonLogger('debug', (l) => logs.push(l)),
  );
  return { t, calls, logs };
}

describe('CloudRunJobRefresh', () => {
  it('gets a token from the metadata server, then runs the job without overrides', async () => {
    const { t, calls, logs } = setup((u) =>
      u === METADATA_TOKEN_URL
        ? Response.json({ access_token: 'synthetic-token' })
        : Response.json({ name: 'op' }),
    );
    await t.userSetChanged();
    expect(calls.map((c) => c.url)).toEqual([METADATA_TOKEN_URL, `https://run.stub/v2/${JOB}:run`]);
    expect((calls[0]?.init.headers as Record<string, string>)['Metadata-Flavor']).toBe('Google');
    expect(calls[1]?.init.method).toBe('POST');
    expect((calls[1]?.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer synthetic-token',
    );
    expect(calls[1]?.init.body).toBe('{}'); // no overrides
    expect(logs.join()).toContain('ops_refresh_started');
    expect(logs.join()).not.toContain('synthetic-token');
  });

  it.each([
    [
      'the run call fails',
      (u: string) =>
        u === METADATA_TOKEN_URL
          ? Response.json({ access_token: 't' })
          : new Response('', { status: 403 }),
      'run HTTP 403',
    ],
    ['no token', () => new Response('', { status: 404 }), 'token HTTP 404'],
    ['the network is down', () => Promise.reject(new TypeError('fetch failed')), 'TypeError'],
  ])('%s: logged as ops_refresh_start_failed, never thrown', async (_l, respond, reason) => {
    const { t, logs } = setup(respond);
    await expect(t.userSetChanged()).resolves.toBeUndefined();
    const line = JSON.parse(logs[logs.length - 1] as string);
    expect(line).toMatchObject({ level: 'warn', msg: 'ops_refresh_start_failed', reason });
  });
});
