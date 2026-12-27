// T-070: the Cloud Monitoring and Cloudflare calls of tahub-ops, against a recording fetch. The
// real APIs are only reachable on staging.
import { CloudMonitoring } from './cloud-monitoring.js';
import { workersRequests } from './cloudflare.js';

interface Call {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

function recording(answer: (call: Call) => Response): { fetchFn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const call = {
      method: init?.method ?? 'GET',
      url: new URL(String(input)),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body === undefined ? undefined : (JSON.parse(init.body as string) as unknown),
    };
    calls.push(call);
    return answer(call);
  };
  return { fetchFn, calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const TOKEN = '/computeMetadata/v1/instance/service-accounts/default/token';

function monitoring(answer: (call: Call) => Response) {
  const r = recording((c) =>
    c.url.pathname === TOKEN ? json({ access_token: 'tok' }) : answer(c),
  );
  const api = new CloudMonitoring({
    fetch: r.fetchFn,
    metadataBaseUrl: 'http://metadata.google.internal',
    baseUrl: 'https://monitoring.googleapis.com',
    projectId: 'tahub-stg',
  });
  return { api, calls: r.calls };
}

describe('CloudMonitoring', () => {
  it('lists every page of channels with the service account token, fetched once', async () => {
    const channel = (n: number) => ({ name: `projects/tahub-stg/notificationChannels/${n}` });
    const { api, calls } = monitoring((c) =>
      c.url.searchParams.has('pageToken')
        ? json({ notificationChannels: [channel(2)] })
        : json({ notificationChannels: [channel(1)], nextPageToken: 'next' }),
    );
    expect((await api.listChannels()).map((c) => c.name)).toEqual([
      channel(1).name,
      channel(2).name,
    ]);
    expect(calls.filter((c) => c.url.pathname === TOKEN)).toHaveLength(1);
    expect(calls[0]?.headers).toMatchObject({ 'Metadata-Flavor': 'Google' });
    expect(calls[1]?.url.pathname).toBe('/v3/projects/tahub-stg/notificationChannels');
    expect(calls[1]?.headers).toMatchObject({ Authorization: 'Bearer tok' });
  });

  it('patches one channel with a field mask', async () => {
    const { api, calls } = monitoring(() => json({}));
    await api.updateChannel('projects/tahub-stg/notificationChannels/7', ['enabled'], {
      enabled: false,
    });
    expect(calls[1]).toMatchObject({ method: 'PATCH', body: { enabled: false } });
    expect(calls[1]?.url.pathname).toBe('/v3/projects/tahub-stg/notificationChannels/7');
    expect(calls[1]?.url.searchParams.get('updateMask')).toBe('enabled');
  });

  it('refuses a resource name that is not a channel', async () => {
    const { api, calls } = monitoring(() => json({}));
    await expect(
      api.updateChannel('projects/tahub-stg/alertPolicies/7', ['enabled'], {}),
    ).rejects.toMatchObject({ code: 'unusable' });
    expect(calls).toHaveLength(0);
  });

  it('gives the minutes in which a log-based metric counted something', async () => {
    const point = (end: string, count: string) => ({
      interval: { endTime: end },
      value: { int64Value: count },
    });
    const { api, calls } = monitoring(() =>
      json({
        timeSeries: [
          { points: [point('2026-12-10T03:10:00Z', '0'), point('2026-12-10T03:01:00Z', '2')] },
          { points: [point('2026-12-10T02:00:00Z', '1')] },
        ],
      }),
    );
    const since = new Date('2026-12-10T01:00:00Z');
    const until = new Date('2026-12-10T04:00:00Z');
    expect(await api.points('db_unavailable', since, until)).toEqual([
      new Date('2026-12-10T02:00:00Z'),
      new Date('2026-12-10T03:01:00Z'),
    ]);
    const q = calls[1]?.url.searchParams;
    expect(calls[1]?.url.pathname).toBe('/v3/projects/tahub-stg/timeSeries');
    expect(q?.get('filter')).toBe('metric.type="logging.googleapis.com/user/db_unavailable"');
    expect(q?.get('interval.startTime')).toBe(since.toISOString());
    expect(q?.get('interval.endTime')).toBe(until.toISOString());
    // One point a minute, over all services and revisions (decision #45 counts minutes).
    expect(q?.get('aggregation.alignmentPeriod')).toBe('60s');
    expect(q?.get('aggregation.perSeriesAligner')).toBe('ALIGN_DELTA');
    expect(q?.get('aggregation.crossSeriesReducer')).toBe('REDUCE_SUM');
    expect(await monitoring(() => json({})).api.points('x', since, until)).toEqual([]);
  });

  it('says so when the metric does not exist or the call is refused', async () => {
    const at = new Date('2026-12-10T01:00:00Z');
    await expect(monitoring(() => json({}, 404)).api.points('x', at, at)).rejects.toMatchObject({
      code: 'HTTP_404',
    });
    await expect(monitoring(() => json({}, 403)).api.listChannels()).rejects.toMatchObject({
      code: 'HTTP_403',
    });
  });
});

describe('workersRequests (Cloudflare GraphQL Analytics)', () => {
  const read = (answer: () => Response) => {
    const r = recording(answer);
    const result = workersRequests({
      fetch: r.fetchFn,
      baseUrl: 'https://api.cloudflare.com/client/v4',
      accountId: 'a'.repeat(32),
      token: 'cf-tok',
      from: new Date('2026-12-10T00:00:00Z'),
      to: new Date('2026-12-10T09:00:00Z'),
    });
    return { result, calls: r.calls };
  };
  const data = (rows: unknown[]) =>
    json({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: rows }] } }, errors: null });

  it('sums the requests of the account between two instants', async () => {
    const { result, calls } = read(() => data([{ sum: { requests: 81_000 } }]));
    expect(await result).toBe(81_000);
    expect(calls[0]?.url.href).toBe('https://api.cloudflare.com/client/v4/graphql');
    expect(calls[0]).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer cf-tok' },
      body: {
        variables: {
          accountTag: 'a'.repeat(32),
          from: '2026-12-10T00:00:00.000Z',
          to: '2026-12-10T09:00:00.000Z',
        },
      },
    });
  });

  it('is zero when there was no request', async () => {
    expect(await read(() => data([])).result).toBe(0);
  });

  it.each([
    ['graphql', () => json({ data: null, errors: [{ message: 'canary' }] })],
    ['unusable', () => json({ data: { viewer: { accounts: [] } } })],
    ['unusable', () => data([{ sum: {} }])],
    ['HTTP_403', () => json({}, 403)],
  ])('fails with the code %s', async (code, answer) => {
    await expect(read(answer).result).rejects.toMatchObject({ code });
  });
});
