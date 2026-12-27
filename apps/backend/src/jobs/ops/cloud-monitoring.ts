// The two things tahub-ops does with Cloud Monitoring (ADR-0012 round 3): read two log-based
// metrics and keep the emails of the fixed notification channels. Its account holds
// roles/monitoring.viewer and notificationChannelEditor; no call here creates or deletes a
// channel or names a policy or a budget.
// https://docs.cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.notificationChannels/patch
// https://docs.cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.timeSeries/list
// The token is the service account's, from the metadata server:
// https://cloud.google.com/compute/docs/access-authenticate-workloads#applications
import { getJson, SourceError } from './source-error.js';

export interface Channel {
  name: string;
  type?: string;
  displayName?: string;
  labels?: Record<string, string>;
  enabled?: boolean;
}

export type ChannelChange = Pick<Channel, 'labels' | 'enabled'>;

const CHANNEL_NAME = /^projects\/[a-z0-9-]+\/notificationChannels\/[0-9]+$/;

export class CloudMonitoring {
  private token: Promise<string> | undefined;

  constructor(
    private readonly o: {
      fetch: typeof fetch;
      metadataBaseUrl: string;
      baseUrl: string;
      projectId: string;
    },
  ) {}

  private async fetchToken(): Promise<string> {
    const body = (await getJson(
      this.o.fetch,
      `${this.o.metadataBaseUrl}/computeMetadata/v1/instance/service-accounts/default/token`,
      { headers: { 'Metadata-Flavor': 'Google' } },
    )) as { access_token?: unknown } | null;
    if (typeof body?.access_token !== 'string') throw new SourceError('unusable');
    return body.access_token;
  }

  private async call(path: string, init: RequestInit = {}): Promise<unknown> {
    this.token ??= this.fetchToken();
    return getJson(this.o.fetch, `${this.o.baseUrl}/v3/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${await this.token}`,
        'Content-Type': 'application/json',
      },
    });
  }

  async listChannels(): Promise<Channel[]> {
    const out: Channel[] = [];
    let page: string | undefined;
    do {
      const query = new URLSearchParams({ pageSize: '1000' });
      if (page !== undefined) query.set('pageToken', page);
      const body = (await this.call(
        `projects/${this.o.projectId}/notificationChannels?${query.toString()}`,
      )) as { notificationChannels?: Channel[]; nextPageToken?: string };
      out.push(...(body.notificationChannels ?? []));
      page = body.nextPageToken || undefined;
    } while (page !== undefined);
    return out;
  }

  async updateChannel(name: string, mask: string[], change: ChannelChange): Promise<void> {
    if (!CHANNEL_NAME.test(name)) throw new SourceError('unusable');
    await this.call(`${name}?updateMask=${mask.join(',')}`, {
      method: 'PATCH',
      body: JSON.stringify(change),
    });
  }

  /**
   * The minutes (as their ends, oldest first) in which the log-based counter `metric` counted
   * something in the interval, over all services. Empty = nothing.
   */
  async points(metric: string, since: Date, until: Date): Promise<Date[]> {
    const query = new URLSearchParams({
      filter: `metric.type="logging.googleapis.com/user/${metric}"`,
      'interval.startTime': since.toISOString(),
      'interval.endTime': until.toISOString(),
      'aggregation.alignmentPeriod': '60s',
      'aggregation.perSeriesAligner': 'ALIGN_DELTA',
      'aggregation.crossSeriesReducer': 'REDUCE_SUM',
    });
    const body = (await this.call(
      `projects/${this.o.projectId}/timeSeries?${query.toString()}`,
    )) as {
      timeSeries?: {
        points?: { interval?: { endTime?: string }; value?: { int64Value?: string } }[];
      }[];
    };
    const ends = (body.timeSeries ?? [])
      .flatMap((s) => s.points ?? [])
      .filter((point) => Number(point.value?.int64Value ?? 0) > 0)
      .map((point) => Date.parse(point.interval?.endTime ?? ''))
      .filter((end) => !Number.isNaN(end));
    return [...new Set(ends)].sort((a, b) => a - b).map((end) => new Date(end));
  }
}
