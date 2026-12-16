// TaskQueue (T-035, ADR-0009): how the api hands a parse job to the worker. The task carries only
// the parse item id (no personal data). Adapters: CloudTasksQueue (staging/production),
// InProcessQueue (`memory`: the job runs in this process) and HttpQueue (`http`: posted to a local
// worker process), the last two with Cloud Tasks' retry rules; FaultyQueue arrives with T-062.

export interface ParseTask {
  parseItemId: string;
  /** Bumped when a new task is created for the same item; part of the de-duplicating task name. */
  generation: number;
}

/** Cloud Tasks task id: `parse-<parseItemId>-<generation>` (ADR-0009). */
export function taskId(t: ParseTask): string {
  return `parse-${t.parseItemId}-${t.generation}`;
}

/** ADR-0009 queue `parse-cv`: maxAttempts 3 (first try + 2 retries). */
export const MAX_ATTEMPTS = 3;

/** Thrown when a task could not be created; the caller marks the item FAILED/PARSER_ERROR (ADR-0009). */
export class EnqueueError extends Error {
  constructor(readonly status?: number) {
    super(`enqueue failed${status ? ` (${status})` : ''}`);
    this.name = 'EnqueueError';
  }
}

export abstract class TaskQueue {
  abstract readonly kind: string;
  /** Resolves once the task is accepted (a duplicate task name counts as accepted). */
  abstract enqueueParse(task: ParseTask): Promise<void>;
}

/** What one delivery of a task ended with: 2xx (`done`) or a retry request (5xx, `retry`). */
export type Delivery = 'done' | 'retry';

/** The worker side of a delivery: runParseJob with Cloud Tasks' X-CloudTasks-TaskRetryCount. */
export type ParseJobHandler = (parseItemId: string, retryCount: number) => Promise<Delivery>;

/** Cloud Tasks style backoff: min × 2^(retry), capped at max. */
export function backoffMs(retryCount: number, minMs: number, maxMs: number): number {
  return Math.min(maxMs, minMs * 2 ** retryCount);
}
