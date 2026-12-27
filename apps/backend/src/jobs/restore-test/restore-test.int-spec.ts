// T-053 restore test on real Postgres (BE-045 AC2, TC-099). The black-box run is
// tests/e2e/integration/restore-test.test.ts; here: a restore that does not match what was recorded
// fails, and the throw-away server the job starts inside its container (production path; initdb
// refuses root, so that case runs as an ordinary user only).
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { capturingLogger, counted } from '../../testing/log-metrics.js';
import { runBackup } from '../backup/run-backup.js';
import { connect, createJobContext, type JobContext } from '../job-context.js';
import { pgServerBinDir } from '../pg-tools.js';
import { runRestoreTest } from './run-restore-test.js';

const url = process.env.INT_DATABASE_URL as string;
let pgc: pg.Client;
let dir: string;

/** The job's own login is `tahub_backup` where the runtime roles exist (TC-148 e). */
function jobUrl(): string {
  if (process.env.INT_RUNTIME_ROLES !== 'true') return url;
  const u = new URL(url);
  u.searchParams.set('options', '-c role=tahub_backup');
  return u.toString().replaceAll('+', '%20');
}

function context(now: string, scratch: string | undefined): JobContext {
  writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ databaseUrl: jobUrl() }));
  return createJobContext({
    APP_ENV: 'ci',
    ENABLE_TEST_HOOKS: 'true',
    TEST_NOW: now,
    LOG_LEVEL: 'error',
    SECRETS_FILE: join(dir, 'secrets.json'),
    STORAGE_LOCAL_DIR: dir,
    BACKUP_BUCKET: 'int-backups',
    OPS_BUCKET: 'int-ops',
    ...(scratch === undefined ? {} : { RESTORE_SCRATCH_ADMIN_URL: scratch }),
  });
}

const last = async () =>
  (
    await pgc.query(
      `SELECT kind::text, result::text, bytes::float8 FROM backup_runs ORDER BY started_at DESC, id DESC LIMIT 1`,
    )
  ).rows[0];

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  await pgc.query('DELETE FROM backup_runs');
  await pgc.query(
    `INSERT INTO users (email, display_name, role) VALUES ('restore.int@example.test', 'Khôi phục', 'ADMIN')
     ON CONFLICT (email) DO NOTHING`,
  );
  dir = mkdtempSync(join(tmpdir(), 'tahub-restore-it-'));
  const ctx = context('2027-03-01T19:05:00Z', undefined);
  const db = await connect(ctx.databaseUrl, 'restore-int');
  try {
    expect(await runBackup(ctx, db)).toBe(0);
  } finally {
    await db.end();
  }
});
afterAll(async () => {
  await pgc.query('DELETE FROM backup_runs');
  await pgc.query(`DELETE FROM users WHERE email = 'restore.int@example.test'`);
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});

describe('TC-099 restore test', () => {
  it('TC-099 passes on an existing scratch server', async () => {
    const { logger, lines } = capturingLogger();
    const ctx = context('2027-03-02T20:00:00Z', url);
    ctx.log = logger;
    expect(await runRestoreTest(ctx)).toBe(0);
    // T-054: what the restore_test metric counts.
    expect(counted('restore_test', lines)).toEqual([expect.objectContaining({ result: 'ok' })]);
    expect(await last()).toMatchObject({ kind: 'restore_test', result: 'ok' });
  });

  it('TC-099 fails when a restored table differs from the count taken at dump time', async () => {
    await pgc.query(
      `UPDATE backup_runs SET table_rows = jsonb_set(table_rows, '{talents}', '999999') WHERE kind = 'dump'`,
    );
    try {
      expect(await runRestoreTest(context('2027-03-03T20:00:00Z', url))).toBe(1);
      expect(await last()).toMatchObject({ kind: 'restore_test', result: 'failed' });
    } finally {
      await pgc.query(
        `UPDATE backup_runs SET table_rows = jsonb_set(table_rows, '{talents}',
           to_jsonb((SELECT count(*) FROM talents))) WHERE kind = 'dump'`,
      );
    }
  });

  const ordinaryUser = process.getuid?.() !== 0;
  const serverInstalled = existsSync('/usr/lib/postgresql');
  (ordinaryUser && serverInstalled ? it : it.skip)(
    'TC-099 restores into a server the job starts itself and removes it',
    async () => {
      expect(existsSync(join(pgServerBinDir(), 'pg_ctl'))).toBe(true);
      expect(await runRestoreTest(context('2027-03-04T20:00:00Z', undefined))).toBe(0);
      expect(await last()).toMatchObject({ kind: 'restore_test', result: 'ok' });
    },
    180_000,
  );
});
