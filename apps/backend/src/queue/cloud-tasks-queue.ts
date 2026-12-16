// Cloud Tasks adapter (T-035, ADR-0009). Creates an HTTP-target task with an OIDC token for the
// private worker service. REST API v2:
// https://cloud.google.com/tasks/docs/reference/rest/v2/projects.locations.queues.tasks/create
// The access token comes from the metadata server of the api's own service account
// (https://cloud.google.com/compute/docs/access/authenticate-workloads#applications); the queue's
// own account (`tahub-tasks-<env>`) signs the OIDC token Cloud Run IAM checks on the worker.
// Not reachable from CI: request shapes are unit-tested against a recording fetch; the real queue
// is proven only on staging (TC-070, TC-093).
import { EnqueueError, TaskQueue, taskId, type ParseTask } from './task-queue.js';

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface CloudTasksOptions {
  /** projects/<p>/locations/<l>/queues/<q> */
  queue: string;
  /** The worker's runParseJob URL. */
  targetUrl: string;
  /** Service account Cloud Tasks uses to mint the OIDC token. */
  serviceAccountEmail: string;
  apiBaseUrl: string;
  metadataBaseUrl: string;
  fetch?: FetchFn;
  now?: () => number;
}

/** ADR-0009: the worker's handler may run up to its request timeout; Cloud Tasks waits 150 s. */
export const DISPATCH_DEADLINE = '150s';

export class CloudTasksQueue extends TaskQueue {
  readonly kind = 'cloud-tasks';
  private token: { value: string; expiresAt: number } | undefined;
  private readonly fetchFn: FetchFn;
  private readonly now: () => number;

  constructor(private readonly o: CloudTasksOptions) {
    super();
    this.fetchFn = o.fetch ?? ((u, i) => fetch(u, i));
    this.now = o.now ?? Date.now;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - 60_000 > this.now()) return this.token.value;
    const res = await this.fetchFn(
      `${this.o.metadataBaseUrl}/computeMetadata/v1/instance/service-accounts/default/token`,
      { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5_000) },
    ).catch(() => undefined);
    if (!res?.ok) throw new EnqueueError(res?.status);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (typeof body.access_token !== 'string') throw new EnqueueError(res.status);
    this.token = {
      value: body.access_token,
      expiresAt: this.now() + (body.expires_in ?? 0) * 1000,
    };
    return this.token.value;
  }

  async enqueueParse(task: ParseTask): Promise<void> {
    const token = await this.accessToken();
    const payload = { parseItemId: task.parseItemId };
    const res = await this.fetchFn(`${this.o.apiBaseUrl}/v2/${this.o.queue}/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: {
          name: `${this.o.queue}/tasks/${taskId(task)}`,
          dispatchDeadline: DISPATCH_DEADLINE,
          httpRequest: {
            httpMethod: 'POST',
            url: this.o.targetUrl,
            headers: { 'Content-Type': 'application/json' },
            body: Buffer.from(JSON.stringify(payload)).toString('base64'),
            // Cloud Run checks the token's audience against the service URL.
            oidcToken: {
              serviceAccountEmail: this.o.serviceAccountEmail,
              audience: new URL(this.o.targetUrl).origin,
            },
          },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
    if (res === undefined) throw new EnqueueError();
    // 409 ALREADY_EXISTS: the same task name was created before (de-duplication), so it is queued.
    if (res.ok || res.status === 409) return;
    throw new EnqueueError(res.status);
  }
}
