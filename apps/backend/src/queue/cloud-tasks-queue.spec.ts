// T-035: the Cloud Tasks adapter's requests against a recording fetch (Cloud Tasks is not
// reachable from CI; the real queue is proven on staging, TC-070/TC-093).
import { TEST_TASKS_SERVICE_ACCOUNT } from '../testing/gcp.js';
import { CloudTasksQueue, DISPATCH_DEADLINE, type FetchFn } from './cloud-tasks-queue.js';
import { EnqueueError } from './task-queue.js';

const QUEUE = 'projects/tahub-stg-000/locations/asia-southeast1/queues/parse-cv';
const TARGET = 'https://tahub-worker-stg-abc.a.run.app/internal/parse-jobs';
const SA = TEST_TASKS_SERVICE_ACCOUNT;
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

function setup(responses: (() => Response)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    return next ? next() : new Response('{}', { status: 200 });
  };
  let now = 1_000_000;
  const q = new CloudTasksQueue({
    queue: QUEUE,
    targetUrl: TARGET,
    serviceAccountEmail: SA,
    apiBaseUrl: 'https://cloudtasks.googleapis.com',
    metadataBaseUrl: 'http://metadata.google.internal',
    fetch: fetchFn,
    now: () => now,
  });
  return { q, calls, advance: (ms: number) => (now += ms) };
}

const token =
  (v = 'tok-1', expiresIn = 3600) =>
  () =>
    new Response(JSON.stringify({ access_token: v, expires_in: expiresIn, token_type: 'Bearer' }));

describe('CloudTasksQueue (ADR-0009)', () => {
  it('creates an OIDC HTTP task named parse-<id>-<generation> whose body is only the item id', async () => {
    const { q, calls } = setup([token(), () => new Response('{}', { status: 200 })]);
    await q.enqueueParse({ parseItemId: ID, generation: 0 });
    const [meta, create] = calls;
    expect(meta?.url).toBe(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    );
    expect((meta?.init.headers as Record<string, string>)['Metadata-Flavor']).toBe('Google');
    expect(create?.url).toBe(`https://cloudtasks.googleapis.com/v2/${QUEUE}/tasks`);
    expect(create?.init.method).toBe('POST');
    expect((create?.init.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');
    const body = JSON.parse(String(create?.init.body)) as {
      task: {
        name: string;
        dispatchDeadline: string;
        httpRequest: {
          httpMethod: string;
          url: string;
          body: string;
          headers: Record<string, string>;
          oidcToken: { serviceAccountEmail: string; audience: string };
        };
      };
    };
    expect(body.task.name).toBe(`${QUEUE}/tasks/parse-${ID}-0`);
    expect(body.task.dispatchDeadline).toBe(DISPATCH_DEADLINE);
    expect(body.task.httpRequest).toMatchObject({
      httpMethod: 'POST',
      url: TARGET,
      headers: { 'Content-Type': 'application/json' },
      oidcToken: { serviceAccountEmail: SA, audience: 'https://tahub-worker-stg-abc.a.run.app' },
    });
    expect(JSON.parse(Buffer.from(body.task.httpRequest.body, 'base64').toString())).toEqual({
      parseItemId: ID,
    });
  });

  it('a task name that exists already (409) counts as queued; the token is cached until near expiry', async () => {
    const { q, calls, advance } = setup([
      token('tok-1', 3600),
      () => new Response('{}', { status: 409 }),
      () => new Response('{}', { status: 200 }),
      token('tok-2', 3600),
      () => new Response('{}', { status: 200 }),
    ]);
    await q.enqueueParse({ parseItemId: ID, generation: 0 });
    await q.enqueueParse({ parseItemId: ID, generation: 1 });
    expect(calls).toHaveLength(3);
    advance(3600_000 - 30_000);
    await q.enqueueParse({ parseItemId: ID, generation: 2 });
    expect(calls).toHaveLength(5);
    expect((calls[4]?.init.headers as Record<string, string>).Authorization).toBe('Bearer tok-2');
  });

  it('a refused create or an unreachable metadata server is an EnqueueError', async () => {
    const a = setup([token(), () => new Response('{}', { status: 403 })]);
    await expect(a.q.enqueueParse({ parseItemId: ID, generation: 0 })).rejects.toBeInstanceOf(
      EnqueueError,
    );
    const b = setup([() => new Response('', { status: 500 })]);
    await expect(b.q.enqueueParse({ parseItemId: ID, generation: 0 })).rejects.toBeInstanceOf(
      EnqueueError,
    );
  });
});
