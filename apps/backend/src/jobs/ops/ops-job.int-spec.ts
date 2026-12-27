// T-070 tahub-ops on real Postgres: the whole job as `createOpsContext` wires it (settings, secret
// file, ops bucket on disk, the outside APIs on a local stub), reading with the role `tahub_ops_ro`
// when the runtime roles exist (TC-150 e, h; TC-124 storage). The levels and the outage mail are
// covered in run-ops.spec.ts, the black-box runs in tests/e2e/integration/ops-alerts.test.ts.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { createOpsContext } from './ops-context.js';
import { runHourly, runRefresh, type OpsContext } from './run-ops.js';

const url = process.env.INT_DATABASE_URL as string;
const asOpsRole = process.env.INT_RUNTIME_ROLES === 'true';

const ADMIN = 'ops-int.admin@example.test';
const OTHERS = [
  ['ops-int.former@example.test', 'ADMIN', 'deactivated'],
  ['ops-int.invited@example.test', 'ADMIN', 'invited'],
  ['ops-int.recruiter@example.test', 'RECRUITER', 'active'],
] as const;

const jobUrl = (): string => {
  if (!asOpsRole) return url;
  const u = new URL(url);
  u.searchParams.set('options', '-c role=tahub_ops_ro');
  return u.toString().replaceAll('+', '%20');
};

let pgc: pg.Client;
let dir: string;
let stub: Server;
let base: string;
const channels = Array.from({ length: 10 }, (_, i) => ({
  name: `projects/int-ops/notificationChannels/${i + 1}`,
  type: 'email',
  displayName: `tahub-admin-${String(i + 1).padStart(2, '0')}`,
  labels: { email_address: 'unused@example.invalid' },
  enabled: false,
}));

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  for (const [email, role, status] of [[ADMIN, 'ADMIN', 'active'], ...OTHERS])
    await pgc.query(
      `INSERT INTO users (email, display_name, role, status) VALUES ($1, 'Ops Int', $2, $3)`,
      [email, role, status],
    );
  // Newer than anything another file records: 80% of the limit set below.
  await pgc.query(
    `INSERT INTO usage_counters (measured_at, db_bytes, storage_bytes, incoming_bytes)
     VALUES ('2040-01-01T00:00:00Z', 800000, 10, 0)`,
  );
  stub = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d.toString()));
    req.on('end', () => {
      const path = (req.url ?? '/').split('?')[0] as string;
      const send = (json: unknown) => res.end(JSON.stringify(json));
      if (path.startsWith('/computeMetadata/')) return send({ access_token: 'stub' });
      if (path.startsWith('/neon/'))
        return send({
          project: {
            data_transfer_bytes: 1,
            compute_time_seconds: 1,
            consumption_period_start: '2027-05-01T00:00:00Z',
            consumption_period_end: '2027-06-01T00:00:00Z',
          },
        });
      if (path.endsWith('/graphql'))
        return send({
          data: { viewer: { accounts: [{ workersInvocationsAdaptive: [] }] } },
        });
      if (path.endsWith('/notificationChannels')) return send({ notificationChannels: channels });
      const channel = channels.find((c) => path.endsWith(c.name));
      if (channel && req.method === 'PATCH') Object.assign(channel, JSON.parse(body) as object);
      return send(channel ?? {});
    });
  });
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await pgc.query(`DELETE FROM usage_counters WHERE measured_at = '2040-01-01T00:00:00Z'`);
  await pgc.query(`DELETE FROM users WHERE email LIKE 'ops-int.%'`);
  await pgc.end();
  await new Promise((r) => stub.close(r));
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tahub-ops-int-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function job(now: string, databaseUrl = jobUrl()): { ctx: OpsContext; opened: () => number } {
  writeFileSync(
    join(dir, 'secrets.json'),
    JSON.stringify({ databaseUrl, neonApiKey: 'n'.repeat(24), cloudflareApiToken: 'c'.repeat(12) }),
  );
  // The mode only decides which secrets are required, and ci requires the same for both.
  const ctx = createOpsContext('hourly', {
    APP_ENV: 'ci',
    ENABLE_TEST_HOOKS: 'true',
    TEST_NOW: now,
    LOG_LEVEL: 'error',
    SECRETS_FILE: join(dir, 'secrets.json'),
    STORAGE_LOCAL_DIR: dir,
    OPS_BUCKET: 'int-ops',
    EMAIL_CAPTURE_DIR: join(dir, 'mail'),
    NEON_PROJECT_ID: 'int-ops',
    NEON_API_BASE_URL: `${base}/neon/api/v2`,
    GCP_PROJECT_ID: 'int-ops',
    MONITORING_API_BASE_URL: base,
    METADATA_BASE_URL: base,
    CLOUDFLARE_API_BASE_URL: `${base}/client/v4`,
    CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32),
    FREE_DB_LIMIT_BYTES: '1000000',
  });
  let count = 0;
  const open = ctx.openDatabase.bind(ctx);
  ctx.openDatabase = () => {
    count += 1;
    return open();
  };
  return { ctx, opened: () => count };
}

const file = (name: string): Record<string, unknown> | null => {
  const path = join(dir, 'int-ops', 'ops', name);
  return existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>)
    : null;
};
const mails = (): { to: string[]; text: string }[] =>
  existsSync(join(dir, 'mail'))
    ? readdirSync(join(dir, 'mail')).map(
        (f) => JSON.parse(readFileSync(join(dir, 'mail', f), 'utf8')) as never,
      )
    : [];

describe('tahub-ops on Postgres', () => {
  it('TC-140 TC-150 (h) refresh: one read, the active Admins in the cache and the slots', async () => {
    const { ctx, opened } = job('2027-05-10T02:00:00Z');
    expect(await runRefresh(ctx)).toBe(0);
    expect(opened()).toBe(1);
    const emails = (file('alert-recipients.json')?.emails ?? []) as string[];
    expect(emails).toContain(ADMIN);
    for (const [email] of OTHERS) expect(emails).not.toContain(email);
    const enabled = channels.filter((c) => c.enabled).map((c) => c.labels.email_address);
    expect(enabled).toEqual(emails.slice(0, 10));
    expect(file('alert-state.json')).toBeNull();
    expect(mails()).toEqual([]);
  });

  it('TC-124 TC-150 (h) the window run reads users and usage_counters once: 80% storage', async () => {
    // 19:00 UTC = 02:00 ICT of 11 May.
    const first = job('2027-05-10T19:00:00Z');
    expect(await runHourly(first.ctx)).toBe(0);
    expect(first.opened()).toBe(1);
    expect(file('alert-state.json')).toMatchObject({
      lastRecipientRefreshDate: '2027-05-11',
      counters: { dbBytes: 800_000, storageBytes: 10 },
    });
    const sent = mails();
    expect(sent.flatMap((m) => m.to)).toContain(ADMIN);
    expect(sent[0]?.text).toContain('80.0%');

    const second = job('2027-05-10T20:00:00Z', 'postgresql://nobody@127.0.0.1:1/none');
    expect(await runHourly(second.ctx)).toBe(0);
    expect(second.opened()).toBe(0);
  });

  (asOpsRole ? it : it.skip)('TC-150 (e) the role of the job cannot write', async () => {
    const db = new pg.Client({ connectionString: jobUrl() });
    await db.connect();
    try {
      for (const sql of [
        `INSERT INTO usage_counters (measured_at, db_bytes, storage_bytes, incoming_bytes) VALUES (now(), 1, 1, 1)`,
        `UPDATE users SET display_name = 'x'`,
        `DELETE FROM users`,
        'SELECT * FROM talents',
      ])
        await expect(db.query(sql)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.end();
    }
  });
});
