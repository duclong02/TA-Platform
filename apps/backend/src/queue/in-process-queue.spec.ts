// T-035: the local/CI queues follow Cloud Tasks' rules (ADR-0009): 3 attempts, backoff, the retry
// count on each delivery, de-duplication by task name.
import { HttpQueue, InProcessQueue, type FetchFn } from './in-process-queue.js';
import { backoffMs, type Delivery } from './task-queue.js';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const fast = { minBackoffMs: 1, maxBackoffMs: 4 };

describe('InProcessQueue', () => {
  it('delivers once when the job is done', async () => {
    const q = new InProcessQueue(fast);
    const seen: number[] = [];
    q.setHandler(async (_id, rc) => {
      seen.push(rc);
      return 'done';
    });
    await q.enqueueParse({ parseItemId: ID, generation: 0 });
    await q.drain();
    expect(seen).toEqual([0]);
  });

  it('retries a retry request or a thrown delivery, at most 3 attempts in total', async () => {
    const q = new InProcessQueue(fast);
    const seen: number[] = [];
    q.setHandler(async (_id, rc): Promise<Delivery> => {
      seen.push(rc);
      if (rc === 0) throw new Error('connection reset');
      return 'retry';
    });
    await q.enqueueParse({ parseItemId: ID, generation: 0 });
    await q.drain();
    expect(seen).toEqual([0, 1, 2]);
  });

  it('a task name seen before is not queued again; a new generation is', async () => {
    const q = new InProcessQueue(fast);
    let n = 0;
    q.setHandler(async () => {
      n += 1;
      return 'done';
    });
    await q.enqueueParse({ parseItemId: ID, generation: 0 });
    await q.enqueueParse({ parseItemId: ID, generation: 0 });
    await q.drain();
    expect(n).toBe(1);
    await q.enqueueParse({ parseItemId: ID, generation: 1 });
    await q.drain();
    expect(n).toBe(2);
  });

  it('backoff doubles from the minimum up to the maximum (ADR-0009: 5 s .. 30 s)', () => {
    expect([0, 1, 2, 3, 4].map((r) => backoffMs(r, 5_000, 30_000))).toEqual([
      5_000, 10_000, 20_000, 30_000, 30_000,
    ]);
  });
});

describe('HttpQueue', () => {
  it('posts {parseItemId} with X-CloudTasks-TaskRetryCount and retries non-2xx', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const statuses = [500, 503, 200];
    const fetchFn: FetchFn = async (url, init) => {
      calls.push({ url, init });
      return new Response(null, { status: statuses.shift() ?? 200 });
    };
    const q = new HttpQueue('http://127.0.0.1:8081/internal/parse-jobs', fast, fetchFn);
    await q.enqueueParse({ parseItemId: ID, generation: 0 });
    await q.drain();
    expect(
      calls.map((c) => (c.init.headers as Record<string, string>)['X-CloudTasks-TaskRetryCount']),
    ).toEqual(['0', '1', '2']);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ parseItemId: ID });
    expect(calls[0]?.url).toBe('http://127.0.0.1:8081/internal/parse-jobs');
  });
});
