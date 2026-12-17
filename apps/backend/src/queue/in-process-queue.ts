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

abstract class RetryingQueue extends TaskQueue {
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
    this.schedule(task.parseItemId, 0, 0);
    return Promise.resolve();
  }

  private schedule(parseItemId: string, retryCount: number, delayMs: number): void {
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
    try {
      outcome = await this.deliver(parseItemId, retryCount);
    } catch {
      outcome = 'retry'; // like a dropped connection or a crashed worker
    }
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
  readonly kind = 'memory';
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
