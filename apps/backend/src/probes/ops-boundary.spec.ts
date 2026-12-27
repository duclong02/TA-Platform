// T-070: the TC-150 probe itself (the boundary is proven by running it on staging as the ops
// account). A fake "cloud" answers like a correctly restricted `tahub-ops`; each injected fault
// must turn exactly the matching checks red. All values are synthetic.
import { runOpsBoundaryProbe } from './ops-boundary.js';
import type { ProbeDeps, ProbeInput } from './worker-boundary.js';

const input: ProbeInput = {
  env: 'stg',
  projectId: 'tahub-probe-test',
  region: 'asia-southeast1',
  billingAccount: '000000-000000-000000',
  neonProjectId: 'synthetic-project-000000',
  r2Endpoint: 'https://acct.r2.example.test',
  buckets: { cv: 'tahub-stg-cv', backups: 'tahub-stg-backups', ops: 'tahub-stg-ops' },
};
const SECRET_JSON = JSON.stringify({
  databaseUrl: 'postgresql://tahub_ops_ro:synthetic-password@db.example.test/neondb',
  r2AccessKeyId: 'synthetic-key-id-000000',
  r2SecretAccessKey: 'synthetic-secret-access-key-000000',
  neonApiKey: 'synthetic-neon-key-000000',
});
const CHANNEL = 'projects/tahub-probe-test/notificationChannels/77';

interface Call {
  method: string;
  url: string;
  auth: string | undefined;
  body: string;
}

interface World {
  override?: (c: Call) => { status: number; body?: string } | undefined;
  secretJson?: string;
  sqlState?: (sql: string) => string | undefined;
  channels?: object[];
}

const project = { data_transfer_bytes: 1, compute_time_seconds: 2 };

function restricted(c: Call, world: World): { status: number; body?: string } {
  const u = new URL(c.url);
  const ok = (body: unknown = {}) => ({ status: 200, body: JSON.stringify(body) });
  const denied = { status: 403, body: '{"error":{"status":"PERMISSION_DENIED"}}' };
  if (u.hostname === 'console.neon.tech')
    return u.pathname.endsWith(`/projects/${input.neonProjectId}`)
      ? ok({ project })
      : { status: 401 };
  if (u.hostname === 'acct.r2.example.test')
    return u.pathname.startsWith('/tahub-stg-ops')
      ? { status: c.method === 'DELETE' ? 204 : 200 }
      : denied;
  if (u.hostname === 'monitoring.googleapis.com') {
    if (u.pathname.endsWith('/notificationChannels'))
      return ok({
        notificationChannels: world.channels ?? [
          {
            name: CHANNEL,
            type: 'email',
            displayName: 'tahub-admin-10',
            labels: { email_address: 'unused@example.invalid' },
            enabled: false,
          },
        ],
      });
    if (u.pathname.includes('/notificationChannels/')) return ok();
    return denied;
  }
  if (u.pathname.endsWith('/secrets/tahub-ops-stg/versions/latest:access')) return ok();
  return denied;
}

async function probe(world: World = {}) {
  const calls: Call[] = [];
  const statements: string[] = [];
  const deps: ProbeDeps = {
    fetch: async (url, init) => {
      const call: Call = {
        method: init.method ?? 'GET',
        url,
        auth: new Headers(init.headers).get('authorization') ?? undefined,
        body: typeof init.body === 'string' ? init.body : '',
      };
      calls.push(call);
      const r = world.override?.(call) ?? restricted(call, world);
      return new Response(r.status === 204 ? null : (r.body ?? ''), { status: r.status });
    },
    accessToken: async () => 'synthetic-access-token',
    mountedFiles: async () => [world.secretJson ?? SECRET_JSON],
    environment: { APP_ENV: 'staging', SECRETS_FILE: '/secrets/ops.json' },
    sqlState: async (sql) => {
      statements.push(sql);
      if (world.sqlState) return world.sqlState(sql);
      return /^SELECT count\(\*\) FROM (users|usage_counters)$/.test(sql) ? undefined : '42501';
    },
    now: () => new Date('2026-12-27T03:00:00Z'),
    newId: () => 'abc123',
  };
  const results = await runOpsBoundaryProbe(input, deps);
  return { results, calls, statements, failed: results.filter((r) => !r.pass).map((r) => r.id) };
}

describe('TC-150 ops boundary probe', () => {
  it('passes when the ops account has exactly its rights', async () => {
    const { results, failed } = await probe();
    expect(failed).toEqual([]);
    expect(new Set(results.map((r) => r.area))).toEqual(new Set(['a', 'b', 'c', 'd', 'e', 'f']));
  });

  it('changes nothing real: unused slot kept as it is, unknown policy and budget ids', async () => {
    const { calls } = await probe();
    const patches = calls.filter((c) => c.method === 'PATCH');
    const slot = patches.filter((c) => c.url.includes('/notificationChannels/'));
    expect(slot.map((c) => JSON.parse(c.body) as object)).toEqual([
      { enabled: false },
      { labels: { email_address: 'unused@example.invalid' } },
    ]);
    for (const c of patches.filter((c) => /alertPolicies|billingbudgets/.test(c.url)))
      expect(c.url).toMatch(/\/(0{8}-0{4}-0{4}-0{4}-0{12}|1000000000000000000)\?/);
    for (const c of patches.filter((c) => c.url.includes('run.googleapis')))
      expect(c.url).toContain('validateOnly=true');
    for (const c of calls.filter((c) => c.url.endsWith(':run')))
      expect((JSON.parse(c.body) as { validateOnly: boolean }).validateOnly).toBe(true);
    // Nothing in Neon but reads; the database statements are all rolled back by the runner.
    for (const c of calls.filter((c) => c.url.includes('console.neon.tech')))
      expect(c.method).toBe('GET');
  });

  it('does not switch off a slot that is in use: it only rewrites its own address', async () => {
    const { calls, failed } = await probe({
      channels: [
        {
          name: CHANNEL,
          type: 'email',
          displayName: 'tahub-admin-10',
          labels: { email_address: 'admin@example.test' },
          enabled: true,
        },
      ],
    });
    expect(failed).toEqual([]);
    const slot = calls.filter((c) => c.method === 'PATCH' && c.url.includes('/notificationCh'));
    expect(slot.map((c) => JSON.parse(c.body) as object)).toEqual([
      { labels: { email_address: 'admin@example.test' } },
    ]);
  });

  it('fails when there is no slot to try', async () => {
    expect((await probe({ channels: [] })).failed).toEqual(['b.channel-update']);
  });

  it.each([
    [
      'edit an alert policy',
      (c: Call) => c.url.includes('/alertPolicies/'),
      'b.alert-policy-update',
    ],
    ['read the billing IAM policy', (c: Call) => c.url.includes(':getIamPolicy'), 'c.billing-iam'],
    [
      'start the backup job with another date',
      (c: Call) => c.url.includes('/jobs/tahub-backup-stg:run') && c.body.includes('overrides'),
      'f.run-with-overrides-tahub-backup-stg',
    ],
    [
      'read the backup secret',
      (c: Call) => c.url.includes('/secrets/tahub-backup-stg/'),
      'f.secret-tahub-backup-stg',
    ],
    [
      'update the api',
      (c: Call) => c.url.includes('/services/tahub-api-stg'),
      'f.update-tahub-api-stg',
    ],
    [
      'use the Neon key outside its project',
      (c: Call) => c.url.endsWith('/users/me/organizations'),
      'a.neon-no-organizations',
    ],
  ])('fails when the ops account may %s', async (_name, match, id) => {
    const { failed } = await probe({
      override: (c) => (match(c) ? { status: 200, body: '{}' } : undefined),
    });
    expect(failed).toEqual([id]);
  });

  it('fails when the key cannot read its project, or the figures are missing', async () => {
    const own = (c: Call) => c.url.endsWith(`/projects/${input.neonProjectId}`);
    expect(
      (await probe({ override: (c) => (own(c) ? { status: 401 } : undefined) })).failed,
    ).toEqual(['a.neon-project']);
    expect(
      (await probe({ override: (c) => (own(c) ? { status: 200, body: '{}' } : undefined) })).failed,
    ).toEqual(['a.neon-project']);
  });

  it('fails when the secret has no Neon key', async () => {
    const { failed, calls } = await probe({ secretJson: '{}' });
    expect(failed).toContain('a.neon-project');
    expect(calls.some((c) => c.url.includes('console.neon.tech') && c.auth)).toBe(false);
  });

  it('fails when the ops token reaches the CVs or the backups', async () => {
    const { failed } = await probe({
      override: (c) => (c.url.includes('/tahub-stg-cv') ? { status: 200 } : undefined),
    });
    expect(failed).toEqual(['d.cv-list', 'd.cv-get', 'd.cv-put', 'd.cv-delete']);
  });

  it('fails when the database role can read a talent or write', async () => {
    const { failed } = await probe({
      sqlState: (sql) =>
        /FROM talents|^INSERT|users$|usage_counters$/.test(sql) && !sql.startsWith('TRUNCATE')
          ? undefined
          : '42501',
    });
    expect(failed).toEqual(['e.select-talents', 'e.insert']);
  });

  it('never reports a secret value', async () => {
    const report = JSON.stringify((await probe()).results);
    for (const secret of ['synthetic-password', 'synthetic-neon-key', 'synthetic-secret-access'])
      expect(report).not.toContain(secret);
  });
});
