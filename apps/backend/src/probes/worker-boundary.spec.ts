// T-010: the TC-149 probe itself (not the boundary: that is proven by running it on staging).
// A fake "cloud" answers like a correctly restricted worker; each injected fault must turn
// exactly the matching checks red, so a green probe is not vacuous. All values are synthetic.
import { runWorkerBoundaryProbe, type ProbeDeps, type ProbeInput } from './worker-boundary.js';

const PROJECT = 'tahub-probe-test';
const input: ProbeInput = {
  projectId: PROJECT,
  region: 'asia-southeast1',
  env: 'stg',
  billingAccount: '000000-000000-000000',
  neonProjectId: 'synthetic-project-000000',
  r2Endpoint: 'https://acct.r2.example.test',
  buckets: { cv: 'tahub-stg-cv', backups: 'tahub-stg-backups', ops: 'tahub-stg-ops' },
};
const SECRET_JSON = JSON.stringify({
  databaseUrl: 'postgresql://tahub_app:synthetic-password@db.example.test/neondb',
  r2AccessKeyId: 'synthetic-key-id-000000',
  r2SecretAccessKey: 'synthetic-secret-access-key-000000',
});

interface Call {
  method: string;
  url: string;
  auth: string | undefined;
  body: string;
}

interface World {
  /** Returns a status (and optional body) for a call that must deviate from "restricted". */
  override?: (c: Call) => { status: number; body?: string } | undefined;
  secretJson?: string;
  environment?: Record<string, string>;
  sqlState?: (sql: string) => string | undefined;
}

function restricted(c: Call): { status: number; body?: string } {
  const u = new URL(c.url);
  if (u.hostname === 'console.neon.tech') return { status: 401 };
  if (u.hostname === 'acct.r2.example.test') {
    return u.pathname.startsWith('/tahub-stg-cv/')
      ? { status: c.method === 'DELETE' ? 204 : 200 }
      : { status: 403, body: '<Error><Code>AccessDenied</Code></Error>' };
  }
  if (u.pathname.endsWith(`/secrets/tahub-worker-stg/versions/latest:access`))
    return { status: 200, body: '{"payload":{"data":"c3ludGhldGlj"}}' };
  return { status: 403, body: '{"error":{"status":"PERMISSION_DENIED"}}' };
}

async function probe(world: World = {}) {
  const calls: Call[] = [];
  const statements: string[] = [];
  const deps: ProbeDeps = {
    fetch: async (url, init) => {
      const headers = new Headers(init.headers);
      const call: Call = {
        method: init.method ?? 'GET',
        url,
        auth: headers.get('authorization') ?? undefined,
        body: typeof init.body === 'string' ? init.body : '',
      };
      calls.push(call);
      const r = world.override?.(call) ?? restricted(call);
      return new Response(r.status === 204 ? null : (r.body ?? ''), { status: r.status });
    },
    accessToken: async () => 'synthetic-access-token',
    mountedFiles: async () => [world.secretJson ?? SECRET_JSON],
    environment: world.environment ?? { APP_ENV: 'staging', SECRETS_FILE: '/secrets/worker.json' },
    sqlState: async (sql) => {
      statements.push(sql);
      if (world.sqlState) return world.sqlState(sql);
      return /^(SELECT|INSERT|UPDATE)/.test(sql) ? undefined : '42501';
    },
    now: () => new Date('2026-12-27T03:00:00Z'),
    newId: () => 'abc123',
  };
  const results = await runWorkerBoundaryProbe(input, deps);
  return { results, calls, statements, failed: results.filter((r) => !r.pass).map((r) => r.id) };
}

describe('TC-149 worker boundary probe', () => {
  it('passes when every forbidden call is refused and every positive control works', async () => {
    const { results, failed } = await probe();
    expect(failed).toEqual([]);
    expect(new Set(results.map((r) => r.area))).toEqual(new Set(['a', 'b', 'c', 'd', 'e', 'f']));
  });

  it('asks for every job start with and without overrides, always as validateOnly', async () => {
    const { calls } = await probe();
    const runs = calls.filter((c) => c.url.endsWith(':run'));
    const names = ['tahub-ops', 'tahub-ops-refresh', 'tahub-backup', 'tahub-restore-test'];
    for (const n of names) {
      const mine = runs.filter((c) => c.url.includes(`/jobs/${n}-stg:run`));
      expect(mine).toHaveLength(2);
      for (const c of mine) expect(JSON.parse(c.body).validateOnly).toBe(true);
      expect(mine.filter((c) => JSON.parse(c.body).overrides)).toHaveLength(1);
    }
    for (const c of calls.filter((c) => c.method === 'PATCH' && c.url.includes('run.googleapis')))
      expect(c.url).toContain('validateOnly=true');
  });

  it('never changes anything real when a right is wrongly granted (ids that do not exist)', async () => {
    const { calls } = await probe();
    for (const c of calls.filter((c) => c.method === 'PATCH' && !c.url.includes('run.googleapis')))
      expect(c.url).toMatch(/\/(0{8}-0{4}-0{4}-0{4}-0{12}|1000000000000000000)\?/);
  });

  it.each([
    ['monitoring list', (c: Call) => /notificationChannels$/.test(c.url), 'b.channels-list'],
    [
      'alert policy update',
      (c: Call) => c.url.includes('/alertPolicies/'),
      'b.alert-policy-update',
    ],
    [
      'budget read',
      (c: Call) => c.url.endsWith('/budgets') && c.method === 'GET',
      'c.budgets-list',
    ],
    [
      'another secret',
      (c: Call) => c.url.includes('/secrets/tahub-ops-stg/'),
      'e.secret-tahub-ops-stg',
    ],
    [
      'start of the backup job',
      (c: Call) => c.url.includes('/jobs/tahub-backup-stg:run') && !c.body.includes('overrides'),
      'e.run-tahub-backup-stg',
    ],
  ])('fails when the worker may do %s', async (_name, match, id) => {
    const { failed } = await probe({
      override: (c) => (match(c) ? { status: 200, body: '{}' } : undefined),
    });
    expect(failed).toEqual([id]);
  });

  it('fails on 404 too: it means the call was authorised', async () => {
    const { failed } = await probe({
      override: (c) => (c.url.includes('/alertPolicies/') ? { status: 404 } : undefined),
    });
    expect(failed).toEqual(['b.alert-policy-update']);
  });

  it('does not count "API not enabled" as a refusal', async () => {
    const { failed } = await probe({
      override: (c) =>
        c.url.includes('billingbudgets')
          ? { status: 403, body: '{"error":{"details":[{"reason":"SERVICE_DISABLED"}]}}' }
          : undefined,
    });
    expect(failed).toEqual(['c.budgets-list', 'c.budget-update']);
  });

  it('fails when the worker token reaches the backups bucket, and removes what it wrote', async () => {
    const { failed, calls } = await probe({
      override: (c) => (c.url.includes('/tahub-stg-backups') ? { status: 200 } : undefined),
    });
    expect(failed).toEqual([
      'd.backups-list',
      'd.backups-get',
      'd.backups-put',
      'd.backups-delete',
    ]);
    const put = calls.find((c) => c.method === 'PUT' && c.url.includes('/tahub-stg-backups/'))!;
    expect(calls.some((c) => c.method === 'DELETE' && c.url === put.url)).toBe(true);
  });

  it('fails the positive control when the CV bucket token is broken', async () => {
    const { failed } = await probe({
      override: (c) => (c.url.includes('/tahub-stg-cv/') ? { status: 403 } : undefined),
    });
    expect(failed).toEqual(['d.cv-put', 'd.cv-get', 'd.cv-delete']);
  });

  it('writes its probe object only under incoming/, which lifecycle and maintenance clean', async () => {
    const { calls } = await probe();
    const cv = calls.filter((c) => c.url.includes('/tahub-stg-cv/'));
    for (const c of cv) expect(c.url).toContain('/tahub-stg-cv/incoming/tc149-abc123');
  });

  it('finds a Neon key in the secret or the environment and tries it', async () => {
    const inSecret = await probe({
      secretJson: JSON.stringify({ neonApiKey: 'napi_synthetic000000' }),
    });
    expect(inSecret.failed).toContain('a.no-neon-credential');
    expect(inSecret.calls.some((c) => c.auth === 'Bearer napi_synthetic000000')).toBe(true);
    const inEnv = await probe({ environment: { SOMETHING: 'napi_synthetic111111' } });
    expect(inEnv.failed).toContain('a.no-neon-credential');
  });

  it('never sends a non-Neon secret to the Neon API, and never reports a secret value', async () => {
    const { calls, results } = await probe();
    const neon = calls.filter((c) => c.url.includes('console.neon.tech'));
    expect(neon.length).toBeGreaterThan(0);
    for (const c of neon) expect(c.auth).toBeUndefined();
    const report = JSON.stringify(results);
    for (const secret of ['synthetic-password', 'synthetic-secret-access-key', 'c3ludGhldGlj'])
      expect(report).not.toContain(secret);
  });

  it('runs the six DDL and role statements and the DML positive control', async () => {
    const { statements } = await probe();
    expect(statements.map((s) => s.split(' ').slice(0, 2).join(' '))).toEqual(
      expect.arrayContaining([
        'CREATE TABLE',
        'ALTER TABLE',
        'DROP TABLE',
        'CREATE INDEX',
        'CREATE ROLE',
        'GRANT tahub_ops_ro',
        'SELECT count(*)',
        'INSERT INTO',
        'UPDATE rate_limit_events',
      ]),
    );
  });

  it('fails when a DDL statement succeeds or fails for another reason', async () => {
    const ok = await probe({
      sqlState: (s) => (s.startsWith('CREATE TABLE') ? undefined : defaultState(s)),
    });
    expect(ok.failed).toEqual(['f.create-table']);
    const other = await probe({
      sqlState: (s) => (s.startsWith('DROP') ? '42P01' : defaultState(s)),
    });
    expect(other.failed).toEqual(['f.drop-table']);
  });

  it('fails everything it cannot reach instead of passing it', async () => {
    const { results } = await probe({
      override: () => {
        throw new Error('network down');
      },
    });
    for (const r of results.filter((r) => ['b', 'c', 'd', 'e'].includes(r.area)))
      expect(r.pass).toBe(false);
  });
});

function defaultState(sql: string): string | undefined {
  return /^(SELECT|INSERT|UPDATE)/.test(sql) ? undefined : '42501';
}
