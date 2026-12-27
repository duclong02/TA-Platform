// T-051 getUsage on real Postgres over HTTP (INT-011.2): TC-046 backend half (BE-044 AC1: database
// and storage against configured limits, warning from 80.0 % and not at 79.9 %, backup size
// included (BE-045), Admin only), and the daily record and R2 cross-check of runMaintenance.
// The exact boundary uses a stub of the size source; the sizes themselves are checked on real rows.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { Clock, TestClock } from '../clock/clock.js';
import type { Env } from '../config/config.js';
import { ObjectStorage, cvKey } from '../storage/object-storage.js';
import { boot, viaWorker, type BootOptions, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { seedUser } from '../testing/parse-item-seed.js';
import { BackupRecords } from './backup-records.js';
import { UsageSizes } from './usage-sizes.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
const GIB = 1024 ** 3;
const NOW = new Date('2026-12-20T03:00:00.000Z');
let pgc: pg.Client;
let dir: string;
type U = Awaited<ReturnType<typeof seedUser>>;
let admin: U;
let recruiter: U;
const open: Booted[] = [];

async function app(env: Env = {}, overrides: BootOptions['overrides'] = []): Promise<Booted> {
  const b = await boot({
    env: { ENABLE_TEST_HOOKS: 'true', STORAGE_LOCAL_DIR: dir, ...env },
    secrets: { databaseUrl: url },
    overrides,
  });
  (b.app.get(Clock) as TestClock).set(NOW);
  open.push(b);
  return b;
}

const usage = (b: Booted, as: U = admin) =>
  request(b.server)
    .get('/api/v1/admin/usage')
    .set({ ...viaWorker, ...as.cookie });

function ok(status: number, body: unknown): void {
  const r = contract.validateResponse('getUsage', status, body);
  expect([status, r.errors]).toEqual([status, []]);
}

/** The "usage-provider stub" of TC-046. */
const sizes = (s: {
  database: number;
  cvFiles?: number;
  incoming?: number;
  backups?: number;
}): BootOptions['overrides'] => [
  {
    provide: UsageSizes,
    useValue: {
      databaseBytes: async () => s.database,
      cvFilesBytes: async () => s.cvFiles ?? 0,
      incomingBytes: async () => s.incoming ?? 0,
      backupsBytes: async () => s.backups ?? 0,
      lastBackupAt: async () => null,
    },
  },
];

const backups = (bytes: number, at: Date | null): BootOptions['overrides'] => [
  {
    provide: BackupRecords,
    useValue: { retainedDumpBytes: async () => bytes, lastBackupAt: async () => at },
  },
];

async function cvFile(size: number, renditionSize: number | null): Promise<string> {
  const sha = createHash('sha256').update(randomUUID()).digest('hex');
  const r = await pgc.query(
    `INSERT INTO cv_files (sha256, storage_key, mime_type, size_bytes, rendition_key, rendition_size_bytes)
     VALUES ($1, $2, 'application/pdf', $3, $4, $5) RETURNING id`,
    [
      sha,
      cvKey(sha, 'pdf'),
      size,
      renditionSize === null ? null : `cv/${sha}.rendition.pdf`,
      renditionSize,
    ],
  );
  return r.rows[0].id as string;
}

const recordedCvBytes = async () =>
  Number(
    (
      await pgc.query(
        `SELECT coalesce(sum(size_bytes::bigint + coalesce(rendition_size_bytes, 0)), 0) AS n FROM cv_files`,
      )
    ).rows[0].n,
  );

const databaseSize = async () =>
  Number((await pgc.query(`SELECT pg_database_size(current_database()) AS n`)).rows[0].n);

const seededFiles: string[] = [];

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-usage-it-'));
  const tag = randomUUID().slice(0, 8);
  admin = await seedUser(pgc, `usage.admin.${tag}@example.test`, 'Quản trị Dung lượng');
  recruiter = await seedUser(pgc, `usage.recruiter.${tag}@example.test`, 'Tuyển dụng Dung lượng');
  await pgc.query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [admin.id]);
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((b) => b.close()));
});
afterAll(async () => {
  await pgc.query(`DELETE FROM cv_files WHERE id = ANY($1::uuid[])`, [seededFiles]);
  await pgc.query(`DELETE FROM usage_counters`);
  await pgc.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[admin.id, recruiter.id]]);
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});

describe('TC-046: usage against the configured limits, warning from 80 %', () => {
  it.each([
    [799, false],
    [800, true],
    [950, true],
  ])('%i of 1000 bytes: warning %s, for the database and for storage', async (used, warning) => {
    const b = await app(
      { FREE_DB_LIMIT_BYTES: '1000', FREE_STORAGE_LIMIT_BYTES: '1000' },
      // Storage is the sum of its three parts, backups included (BE-045).
      sizes({ database: used, cvFiles: used - 300, incoming: 100, backups: 200 }),
    );
    const res = await usage(b);
    expect(res.status).toBe(200);
    ok(200, res.body);
    const meter = { usedBytes: used, limitBytes: 1000, ratio: used / 1000, warning };
    expect(res.body).toEqual({
      database: meter,
      storage: {
        ...meter,
        breakdown: { cvFilesBytes: used - 300, backupsBytes: 200, incomingBytes: 100 },
      },
      lastBackupAt: null,
      measuredAt: NOW.toISOString(),
    });
  });

  it('the limits are configuration: 1 GiB and 10 GiB by default, another database limit moves the warning', async () => {
    const used = Math.ceil(0.8 * GIB);
    const stub = sizes({ database: used });
    const byDefault = await usage(await app({}, stub));
    expect(byDefault.body.database).toMatchObject({ limitBytes: GIB, warning: true });
    expect(byDefault.body.storage).toMatchObject({ limitBytes: 10 * GIB, warning: false });

    const doubled = await usage(await app({ FREE_DB_LIMIT_BYTES: String(2 * GIB) }, stub));
    expect(doubled.body.database).toEqual({
      usedBytes: used,
      limitBytes: 2 * GIB,
      ratio: used / (2 * GIB),
      warning: false,
    });
  });

  it('a failing size source is an error, never a zero', async () => {
    const b = await app({}, [
      {
        provide: UsageSizes,
        useValue: {
          databaseBytes: async () => Promise.reject(new Error('synthetic failure')),
          cvFilesBytes: async () => 0,
          incomingBytes: async () => 0,
          backupsBytes: async () => 0,
          lastBackupAt: async () => null,
        },
      },
    ]);
    const res = await usage(b);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.body.database).toBeUndefined();
  });

  it('a Recruiter gets 403, anonymous 401', async () => {
    const b = await app();
    const refused = await usage(b, recruiter);
    expect(refused.status).toBe(403);
    ok(403, refused.body);
    expect((await request(b.server).get('/api/v1/admin/usage').set(viaWorker)).status).toBe(401);
  });
});

describe('TC-046: the sizes come from our own records (BE-044, BE-045)', () => {
  it('real database size; CV files with renditions, the latest incoming record and no backup yet', async () => {
    await pgc.query(`DELETE FROM usage_counters`);
    await pgc.query(
      `INSERT INTO usage_counters (measured_at, db_bytes, storage_bytes, incoming_bytes)
       VALUES ($1, 1, 999, 999), ($2, 1, 500, 70)`,
      [new Date('2026-12-18T19:00:00Z'), new Date('2026-12-19T19:00:00Z')],
    );
    const before = await recordedCvBytes();
    seededFiles.push(await cvFile(4000, null), await cvFile(5000, 600));
    const b = await app();

    const res = await usage(b);
    expect(res.status).toBe(200);
    ok(200, res.body);
    expect(res.body.storage.breakdown).toEqual({
      cvFilesBytes: before + 9600,
      backupsBytes: 0,
      incomingBytes: 70,
    });
    expect(res.body.storage.usedBytes).toBe(before + 9670);
    expect(res.body.lastBackupAt).toBeNull();
    const size = await databaseSize();
    expect(res.body.database.usedBytes).toBeGreaterThan(size * 0.9);
    expect(res.body.database.usedBytes).toBeLessThan(size * 1.1);
  });

  it('backup bytes and the last backup time come from the backup records', async () => {
    const at = new Date('2026-12-19T19:00:00.000Z');
    const res = await usage(await app({}, backups(12_345, at)));
    ok(200, res.body);
    expect(res.body.storage.breakdown.backupsBytes).toBe(12_345);
    expect(res.body.storage.usedBytes).toBe(
      res.body.storage.breakdown.cvFilesBytes + res.body.storage.breakdown.incomingBytes + 12_345,
    );
    expect(res.body.lastBackupAt).toBe(at.toISOString());
  });

  it('reads backup_runs: the bytes kept after the newest successful dump or copy, and its time', async () => {
    const run = (kind: string, result: string, kept: number | null, at: string) =>
      pgc.query(
        `INSERT INTO backup_runs (run_date, kind, result, bytes, kept_bytes, started_at, duration_ms)
         VALUES ($4::timestamptz::date, $1, $2, 40, $3, $4, 1)`,
        [kind, result, kept, at],
      );
    await run('dump', 'ok', 700, '2026-12-17T19:00:00Z');
    await run('copy_unchanged', 'ok', 740, '2026-12-18T19:00:00Z');
    // Later runs that are no successful backup change neither number.
    await run('dump', 'failed', null, '2026-12-19T19:00:00Z');
    await run('skipped_quota', 'ok', null, '2026-12-19T19:30:00Z');
    await run('restore_test', 'ok', null, '2026-12-19T20:00:00Z');
    try {
      const res = await usage(await app());
      ok(200, res.body);
      expect(res.body.storage.breakdown.backupsBytes).toBe(740);
      expect(res.body.lastBackupAt).toBe('2026-12-18T19:00:00.000Z');
    } finally {
      await pgc.query('DELETE FROM backup_runs');
    }
  });

  it('the daily maintenance records the same storage sum and logs the drift from the CV bucket', async () => {
    const b = await app({ ROLE: 'worker' }, backups(1000, null));
    const storage = b.app.get(ObjectStorage);
    const listedBefore = (await storage.list('cv/')).reduce((n, o) => n + o.size, 0);
    await storage.put(cvKey('a'.repeat(64), 'pdf'), Buffer.alloc(33), 'application/pdf');
    const recorded = await recordedCvBytes();

    const res = await request(b.server).post('/internal/maintenance').send({ scope: 'full' });
    expect(res.status).toBe(200);

    const row = (
      await pgc.query(
        `SELECT storage_bytes, incoming_bytes FROM usage_counters ORDER BY measured_at DESC, id DESC LIMIT 1`,
      )
    ).rows[0];
    expect(Number(row.storage_bytes)).toBe(recorded + Number(row.incoming_bytes) + 1000);
    const drift = b.logs
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((l) => l.metric === 'storage_drift');
    expect(drift).toMatchObject({
      listedBytes: listedBefore + 33,
      recordedBytes: recorded,
      driftBytes: listedBefore + 33 - recorded,
    });
    await storage.delete(cvKey('a'.repeat(64), 'pdf'));
  });
});
