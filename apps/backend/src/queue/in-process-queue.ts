// Local/CI queues (T-035, ADR-0009 "Local/CI"): `memory` runs the parse job in this process,
// `http` posts it to a local worker process's /internal/parse-jobs. Both apply Cloud Tasks' rules:
// at most MAX_ATTEMPTS deliveries, a retry after a 5xx/failed delivery with exponential backoff,
// X-CloudTasks-TaskRetryCount on each delivery, and de-duplication by task name.
import type { JsonLogger } from '../common/logging/json-logger.js';
import {
  MAX_ATTEMPTS,
  TaskQueue,
  backoffMs,
  taskId,
  type Delivery,
  type ParseJobHandler,
  type ParseTask,
} from './task-queue.js';

export interface RetryingQueueOptions {
  minBackoffMs: number;
  maxBackoffMs: number;
  logger?: JsonLogger;
}

export interface DeliveryRecord {
  parseItemId: string;
  retryCount: number;
  outcome: Delivery | 'dropped';
}

export abstract class RetryingQueue extends TaskQueue {
  /** Every delivery made (tests and the faulty queue read it). */
  readonly deliveries: DeliveryRecord[] = [];
  private readonly seen = new Set<string>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private running = 0;
  private idleWaiters: (() => void)[] = [];
  private closed = false;

  constructor(protected readonly opts: RetryingQueueOptions) {
    super();
  }

  protected abstract deliver(parseItemId: string, retryCount: number): Promise<Delivery>;

  enqueueParse(task: ParseTask): Promise<void> {
    const id = taskId(task);
    if (this.seen.has(id)) return Promise.resolve(); // same task name: already queued
    this.seen.add(id);
    this.firstDelivery(task.parseItemId);
    return Promise.resolve();
  }

  /** The first delivery of a new task (the faulty queue delays or duplicates it). */
  protected firstDelivery(parseItemId: string): void {
    this.schedule(parseItemId, 0, 0);
  }

  protected schedule(parseItemId: string, retryCount: number, delayMs: number): void {
    if (this.closed) return;
    this.running += 1;
    const t = setTimeout(() => {
      this.timers.delete(t);
      void this.attempt(parseItemId, retryCount);
    }, delayMs);
    this.timers.add(t);
  }

  private async attempt(parseItemId: string, retryCount: number): Promise<void> {
    let outcome: Delivery;
    let dropped = false;
    try {
      outcome = await this.deliver(parseItemId, retryCount);
    } catch {
      outcome = 'retry'; // like a dropped connection or a crashed worker
      dropped = true;
    }
    this.deliveries.push({ parseItemId, retryCount, outcome: dropped ? 'dropped' : outcome });
    if (outcome === 'retry' && retryCount + 1 < MAX_ATTEMPTS) {
      this.schedule(
        parseItemId,
        retryCount + 1,
        backoffMs(retryCount, this.opts.minBackoffMs, this.opts.maxBackoffMs),
      );
    } else if (outcome === 'retry') {
      this.opts.logger?.warn('parse_task_dropped', {
        metric: 'parse_task_dropped',
        attempts: MAX_ATTEMPTS,
      });
    }
    this.running -= 1;
    if (this.running === 0) for (const w of this.idleWaiters.splice(0)) w();
  }

  /** Resolves when no delivery is running or waiting (tests). */
  drain(): Promise<void> {
    return this.running === 0 ? Promise.resolve() : new Promise((r) => this.idleWaiters.push(r));
  }

  close(): void {
    this.closed = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.running = 0;
    for (const w of this.idleWaiters.splice(0)) w();
  }
}

/** `memory`: the parse job runs in this process (the handler is the ParseJobService). */
export class InProcessQueue extends RetryingQueue {
  readonly kind: string = 'memory';
  private handler: ParseJobHandler | undefined;

  setHandler(h: ParseJobHandler): void {
    this.handler = h;
  }

  protected deliver(parseItemId: string, retryCount: number): Promise<Delivery> {
    if (this.handler === undefined) return Promise.resolve('retry');
    return this.handler(parseItemId, retryCount);
  }
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** `http`: posts the task to a local worker process, as Cloud Tasks would (InlineHttpQueue of ADR-0009). */
export class HttpQueue extends RetryingQueue {
  readonly kind = 'http';

  constructor(
    private readonly url: string,
    opts: RetryingQueueOptions,
    private readonly fetchFn: FetchFn = (u, i) => fetch(u, i),
  ) {
    super(opts);
  }

  protected async deliver(parseItemId: string, retryCount: number): Promise<Delivery> {
    const res = await this.fetchFn(this.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CloudTasks-TaskRetryCount': String(retryCount),
      },
      body: JSON.stringify({ parseItemId }),
      signal: AbortSignal.timeout(150_000),
    });
    return res.status >= 200 && res.status < 300 ? 'done' : 'retry';
  }
}

export interface QueueFaults {
  /** Extra copies of every first delivery, sent at the same time (Cloud Tasks may deliver twice). */
  redeliver: number;
  /** Delay before the first delivery. */
  delayMs: number;
  /** Deliveries (by retry count, 0 = first) that are lost before reaching the worker, like a crash. */
  crashOn: ReadonlySet<number>;
}

/**
 * `faulty` (T-062, ENABLE_TEST_HOOKS only, never staging/production): the in-process queue with
 * injected faults from QUEUE_FAULTS, for TC-067/TC-069/TC-142. Same retry rules otherwise.
 */
export class FaultyQueue extends InProcessQueue {
  override readonly kind = 'faulty';

  constructor(
    opts: RetryingQueueOptions,
    readonly faults: QueueFaults,
  ) {
    super(opts);
  }

  protected override firstDelivery(parseItemId: string): void {
    for (let i = 0; i <= this.faults.redeliver; i++)
      this.schedule(parseItemId, 0, this.faults.delayMs);
  }

  protected override deliver(parseItemId: string, retryCount: number): Promise<Delivery> {
    if (this.faults.crashOn.has(retryCount)) return Promise.reject(new Error('injected crash'));
    return super.deliver(parseItemId, retryCount);
  }
}

/** QUEUE_FAULTS: comma list of `redeliver=N`, `delay=MS`, `crash=0+1` (retry counts). */
export function parseQueueFaults(spec: string): QueueFaults | null {
  const f = { redeliver: 0, delayMs: 0, crashOn: new Set<number>() };
  for (const part of spec
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)) {
    const m = /^(redeliver|delay|crash)=(\d+(?:\+\d+)*)$/.exec(part);
    if (!m) return null;
    const nums = (m[2] as string).split('+').map(Number);
    if (m[1] === 'redeliver') f.redeliver = Math.min(nums[0] as number, 5);
    else if (m[1] === 'delay') f.delayMs = Math.min(nums[0] as number, 600_000);
    else for (const n of nums) f.crashOn.add(n);
  }
  return f;
}
