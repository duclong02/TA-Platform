// T-053 backup job on real Postgres with the real pg_dump (BE-045; ADR-0012). The nightly rules are
// proven black-box in tests/e2e/integration/backup.test.ts; here: the job needs nothing beyond the
// rights of the role `tahub_backup` (TC-148 e, when the roles exist), what it records, and an urgent
// alert that could not be sent is sent by the next run (TC-138).
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { EmailSendError, EmailSender } from '../../email/email-sender.js';
import { capturingLogger, counted } from '../../testing/log-metrics.js';
import { connect, createJobContext, type JobContext } from '../job-context.js';
import { runBackup } from './run-backup.js';

const url = process.env.INT_DATABASE_URL as string;
const asBackupRole = process.env.INT_RUNTIME_ROLES === 'true';
const LIMIT = 100_000_000_000;

let pgc: pg.Client;
let dir: string;

const jobUrl = (): string => {
  if (!asBackupRole) return url;
  const u = new URL(url);
  u.searchParams.set('options', '-c role=tahub_backup');
  return u.toString().replaceAll('+', '%20');
};

async function night(
  day: number,
  egressPercent: number,
  email?: EmailSender,
  prepare?: (ctx: JobContext) => void,
): Promise<number> {
  const now = `2027-03-${String(day).padStart(2, '0')}T19:05:00Z`;
  await mkdir(join(dir, 'int-ops', 'ops'), { recursive: true });
  writeFileSync(
    join(dir, 'int-ops', 'ops', 'neon-usage.json'),
    JSON.stringify({
      readAt: now,
      dataTransferBytes: (LIMIT * egressPercent) / 100,
      periodEnd: '2027-04-01T00:00:00Z',
    }),
  );
  writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ databaseUrl: jobUrl() }));
  const ctx: JobContext = createJobContext({
    APP_ENV: 'ci',
    ENABLE_TEST_HOOKS: 'true',
    TEST_NOW: now,
    LOG_LEVEL: 'error',
    SECRETS_FILE: join(dir, 'secrets.json'),
    STORAGE_LOCAL_DIR: dir,
    BACKUP_BUCKET: 'int-backups',
    OPS_BUCKET: 'int-ops',
    EMAIL_CAPTURE_DIR: join(dir, 'mail'),
    NEON_EGRESS_LIMIT_BYTES: String(LIMIT),
  });
  if (email) ctx.email = email;
  prepare?.(ctx);
  const db = await connect(ctx.databaseUrl, 'backup-int');
  try {
    return await runBackup(ctx, db);
  } finally {
    await db.end();
  }
}

const runs = async () =>
  (
    await pgc.query(
      `SELECT kind::text, result::text, bytes::float8, raw_bytes::float8 AS raw,
              kept_bytes::float8 AS kept, write_marker AS marker, table_rows AS "tables"
         FROM backup_runs ORDER BY started_at, id`,
    )
  ).rows;
const files = (): number =>
  readdirSync(join(dir, 'int-backups', 'daily'))
    .filter((f) => f.endsWith('.dump'))
    .reduce((n, f) => n + statSync(join(dir, 'int-backups', 'daily', f)).size, 0);
const mails = (): { to: string[] }[] =>
  readdirSync(join(dir, 'mail')).map(
    (f) => JSON.parse(readFileSync(join(dir, 'mail', f), 'utf8')) as { to: string[] },
  );

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  await pgc.query('DELETE FROM backup_runs');
  await pgc.query(
    `INSERT INTO users (email, display_name, role, status)
     VALUES ('backup.int.admin@example.test', 'Quản trị Sao lưu', 'ADMIN', 'active')
     ON CONFLICT (email) DO NOTHING`,
  );
  dir = mkdtempSync(join(tmpdir(), 'tahub-backup-it-'));
});
afterAll(async () => {
  await pgc.query('DELETE FROM backup_runs');
  await pgc.query(`DELETE FROM users WHERE email = 'backup.int.admin@example.test'`);
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});

describe('TC-098 backup job on Postgres', () => {
  it(`TC-098 dumps and copies ${asBackupRole ? 'with the rights of tahub_backup only' : '(runtime roles absent: as the owner)'}`, async () => {
    const { logger, lines } = capturingLogger();
    const log = (ctx: JobContext) => {
      ctx.log = logger;
    };
    expect(await night(1, 1, undefined, log)).toBe(0);
    expect(await night(2, 1, undefined, log)).toBe(0);
    // T-054: what the backup_run metric counts.
    expect(counted('backup_run', lines)).toEqual([
      expect.objectContaining({ kind: 'dump', result: 'ok' }),
      expect.objectContaining({ kind: 'copy_unchanged', result: 'ok' }),
    ]);
    expect(counted('backup_problem', lines)).toEqual([]);
    const [dump, copy] = await runs();
    expect(dump).toMatchObject({ kind: 'dump', result: 'ok' });
    expect(dump.raw).toBeGreaterThan(0);
    expect(dump.kept).toBe(dump.bytes);
    const users = (await pgc.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
    expect(dump.tables).toMatchObject({ users, db_write_marker: 1 });
    expect(dump.tables).not.toHaveProperty('_prisma_migrations');
    expect(copy).toMatchObject({ kind: 'copy_unchanged', result: 'ok', raw: null });
    expect(copy.bytes).toBe(dump.bytes);
    expect(copy.kept).toBe(files());
    expect(copy.marker).toEqual(dump.marker);
    expect(copy.tables).toEqual(dump.tables);
  });
});

describe('TC-138 an urgent alert that could not be sent', () => {
  class Down extends EmailSender {
    send(): Promise<void> {
      return Promise.reject(new EmailSendError('PROVIDER_ERROR', true, 503));
    }
  }

  it('TC-138 is recorded as a failed run and sent by the next run, once', async () => {
    await pgc.query(`UPDATE users SET display_name = display_name`); // a write, so not a copy
    const { logger, lines } = capturingLogger();
    expect(
      await night(3, 99, new Down(), (ctx) => {
        ctx.log = logger;
      }),
    ).toBe(1);
    // T-054: a skipped backup is a problem for the alert policy.
    expect(counted('backup_problem', lines)).toEqual([
      expect.objectContaining({ msg: 'backup_skipped_quota' }),
    ]);
    expect((await runs()).at(-1)).toMatchObject({ kind: 'skipped_quota', result: 'failed' });

    expect(await night(3, 99)).toBe(0);
    expect((await runs()).at(-1)).toMatchObject({ kind: 'skipped_quota', result: 'ok' });
    expect(mails().flatMap((m) => m.to)).toContain('backup.int.admin@example.test');
    const sent = mails().length;

    expect(await night(3, 99)).toBe(0);
    expect(mails()).toHaveLength(sent);
  });
});

describe('TC-098 a cleanup that fails after the dump is recorded', () => {
  it('TC-098 fails the run without calling the backup failed, and the next run finishes it', async () => {
    const daily = join(dir, 'int-backups', 'daily');
    const dates = () => readdirSync(daily).filter((f) => f.endsWith('.dump'));
    for (let d = 1; d <= 7; d++) writeFileSync(join(daily, `2027-02-0${d}.dump`), 'older dump');
    await pgc.query(`UPDATE users SET display_name = display_name`);
    const before = dates().length;

    const code = await night(10, 1, undefined, (ctx) => {
      ctx.store.deleteDump = () => Promise.reject(new Error('synthetic storage failure'));
    });
    expect(code).toBe(1);
    expect((await runs()).at(-1)).toMatchObject({ kind: 'dump', result: 'ok' });
    expect(dates()).toHaveLength(before + 1);

    expect(await night(10, 1)).toBe(0);
    expect(dates()).toHaveLength(7);
    expect((await runs()).filter((r) => r.kind === 'dump' && r.result === 'failed')).toEqual([]);
  });
});
