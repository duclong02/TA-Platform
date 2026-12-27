// T-070: the hourly Neon reading (ADR-0012 round 2, T-068). GET /projects/{id} is a control-plane
// call: it does not start the database compute.
import { readNeonUsage } from './neon.js';
import { SourceError } from './source-error.js';

const project = {
  id: 'p',
  data_transfer_bytes: 123,
  compute_time_seconds: 456,
  consumption_period_start: '2026-12-01T00:00:00Z',
  consumption_period_end: '2027-01-01T00:00:00Z',
};
const answer =
  (status: number, body: unknown): typeof fetch =>
  async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const read = (fetchFn: typeof fetch, apiKey: string | undefined = 'k'.repeat(16)) =>
  readNeonUsage({
    fetch: fetchFn,
    baseUrl: 'https://console.neon.tech/api/v2',
    projectId: 'still-sun-1',
    apiKey,
  });

describe('readNeonUsage', () => {
  it('asks for the project with the key as a Bearer token', async () => {
    const calls: [string, RequestInit][] = [];
    const usage = await read(async (url, init) => {
      calls.push([String(url), init as RequestInit]);
      return new Response(JSON.stringify({ project }));
    });
    expect(usage).toEqual({
      dataTransferBytes: 123,
      computeTimeSeconds: 456,
      periodStart: '2026-12-01T00:00:00Z',
      periodEnd: '2027-01-01T00:00:00Z',
    });
    expect(calls[0]?.[0]).toBe('https://console.neon.tech/api/v2/projects/still-sun-1');
    expect(calls[0]?.[1].headers).toMatchObject({ Authorization: `Bearer ${'k'.repeat(16)}` });
  });

  it.each([
    ['HTTP_500', answer(500, { message: 'canary' })],
    ['HTTP_401', answer(401, {})],
    ['unusable', answer(200, 'not json')],
    ['unusable', answer(200, {})],
    ['unusable', answer(200, { project: { ...project, data_transfer_bytes: undefined } })],
    ['unusable', answer(200, { project: { ...project, compute_time_seconds: -1 } })],
    ['unusable', answer(200, { project: { ...project, consumption_period_start: '' } })],
    ['unusable', answer(200, { project: { ...project, consumption_period_end: 'soon' } })],
    [
      'network',
      (async () => {
        throw new TypeError('canary');
      }) as typeof fetch,
    ],
  ])('fails with the code %s and no response text', async (code, fetchFn) => {
    const error = await read(fetchFn).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).code).toBe(code);
    expect((error as SourceError).message).not.toContain('canary');
  });

  it('without a key makes no call', async () => {
    let calls = 0;
    const fetchFn: typeof fetch = async () => {
      calls += 1;
      return new Response('{}');
    };
    await expect(
      readNeonUsage({ fetch: fetchFn, baseUrl: 'x', projectId: 'p', apiKey: undefined }),
    ).rejects.toMatchObject({ code: 'no_key' });
    expect(calls).toBe(0);
  });
});
