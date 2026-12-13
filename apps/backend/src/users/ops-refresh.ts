// After every committed user change the API starts the Cloud Run job `tahub-ops-refresh`
// (T-014, ADR-0012 review 3, T-070) so the alert recipients follow the Admin set at once.
// Cloud Run Admin API v2 `jobs.run`: POST {base}/v2/{name}:run with an empty RunJobRequest
// (no overrides: the API's identity holds run.invoker on that job only, TC-150 (g)).
// https://cloud.google.com/run/docs/reference/rest/v2/projects.locations.jobs/run
// The access token is the service account's, from the metadata server:
// https://cloud.google.com/compute/docs/access-authenticate-workloads#applications
// A failed start is logged and never fails the user change; the daily ops run catches up.
import { Inject, Injectable } from '@nestjs/common';
import { JsonLogger } from '../common/logging/json-logger.js';

export abstract class OpsRefreshTrigger {
  /** Never throws. */
  abstract userSetChanged(): Promise<void>;
}

/** Local/CI, or no job configured: nothing to start. */
export class NoOpsRefresh extends OpsRefreshTrigger {
  userSetChanged(): Promise<void> {
    return Promise.resolve();
  }
}

export const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

export interface CloudRunJobOptions {
  job: string;
  runApiBaseUrl: string;
  tokenUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

@Injectable()
export class CloudRunJobRefresh extends OpsRefreshTrigger {
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly opts: CloudRunJobOptions,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {
    super();
    this.fetchFn = opts.fetch ?? fetch;
  }

  async userSetChanged(): Promise<void> {
    const signal = AbortSignal.timeout(this.opts.timeoutMs ?? 5_000);
    try {
      const tokenRes = await this.fetchFn(this.opts.tokenUrl ?? METADATA_TOKEN_URL, {
        headers: { 'Metadata-Flavor': 'Google' },
        signal,
      });
      if (!tokenRes.ok) throw new Error(`token HTTP ${tokenRes.status}`);
      const { access_token: token } = (await tokenRes.json()) as { access_token?: string };
      if (typeof token !== 'string') throw new Error('token missing');
      const res = await this.fetchFn(`${this.opts.runApiBaseUrl}/v2/${this.opts.job}:run`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
        signal,
      });
      await res.arrayBuffer().catch(() => undefined);
      if (!res.ok) throw new Error(`run HTTP ${res.status}`);
      this.logger.info('ops_refresh_started', { metric: 'ops_refresh_started' });
    } catch (e) {
      this.logger.warn('ops_refresh_start_failed', {
        metric: 'ops_refresh_start_failed',
        reason:
          e instanceof Error && /^(token|run) HTTP \d+$/.test(e.message)
            ? e.message
            : (e as Error).name,
      });
    }
  }
}
