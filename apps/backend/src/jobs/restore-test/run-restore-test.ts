// The monthly restore test (T-053; ADR-0012, BE-045 AC2, TC-099): restore the newest dump into a
// throw-away database and compare the row count of every table with what was counted in the dump's
// own snapshot. The outcome is a backup_runs row and one `restore_test` log line. The live database
// is only read for the record and written for the result; the dump's content never leaves the job.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ictDate } from '../../clock/time-rules.js';
import { BackupRuns, type GoodRun } from '../backup-runs.js';
import { dumpKey } from '../backup-store.js';
import { connect, type JobContext } from '../job-context.js';
import { pgClientBinary, runTool, toolFailureReason } from '../pg-tools.js';
import { scratchInContainer, scratchOnServer, type ScratchDatabase } from './scratch-database.js';

class RestoreError extends Error {
  constructor(readonly code: string) {
    super(`restore test failed: ${code}`);
    this.name = 'RestoreError';
  }
}

interface Restored {
  date: string;
  bytes: number;
  sha256: string;
}

async function withRuns<T>(ctx: JobContext, work: (runs: BackupRuns) => Promise<T>): Promise<T> {
  // A new connection each time: a restore takes minutes, and Neon drops idle ones.
  const db = await connect(ctx.databaseUrl, 'tahub-restore-test');
  try {
    return await work(new BackupRuns(db));
  } finally {
    await db.end().catch(() => undefined);
  }
}

async function compare(scratch: ScratchDatabase, expected: GoodRun): Promise<void> {
  const client = await scratch.connect();
  try {
    const counts = await new BackupRuns(client).tableCounts();
    const recorded = expected.tableRows ?? {};
    const tables = new Set([...Object.keys(recorded), ...Object.keys(counts)]);
    const different = [...tables].filter((t) => recorded[t] !== counts[t]);
    if (different.length > 0) throw new RestoreError(`row_count_mismatch:${different.join(',')}`);
    // Every environment has at least its Admin: an empty restore is not a restore.
    if (!counts.users) throw new RestoreError('no_users');
  } finally {
    await client.end();
  }
}

async function restoreNewest(ctx: JobContext, note: (r: Restored) => void): Promise<void> {
  const newest = (await ctx.store.listDumps()).at(-1);
  if (newest === undefined) throw new RestoreError('no_dump');
  note({ date: newest.date, bytes: newest.bytes, sha256: '' });
  const record = await withRuns(ctx, async (runs) =>
    (await runs.goodByDate([newest.date])).get(newest.date),
  );
  if (record?.tableRows == null) throw new RestoreError('no_record');

  const dir = await mkdtemp(join(tmpdir(), 'tahub-restore-'));
  let scratch: ScratchDatabase | undefined;
  try {
    const file = join(dir, 'database.dump');
    const got = await ctx.store.downloadDump(newest.date, file);
    note({ date: newest.date, ...got });
    if (got.sha256 !== record.sha256) throw new RestoreError('checksum_mismatch');

    scratch = ctx.config.restoreScratchAdminUrl
      ? await scratchOnServer(ctx.config.restoreScratchAdminUrl)
      : await scratchInContainer();
    // Roles and grants of the source do not exist here.
    const run = await runTool(
      pgClientBinary('pg_restore'),
      ['--no-owner', '--no-privileges', '--exit-on-error', `--dbname=${scratch.name}`, file],
      scratch.env,
    );
    if (run.code !== 0) throw new RestoreError(`pg_restore_${toolFailureReason(run.stderr)}`);
    await compare(scratch, record);
  } finally {
    await scratch?.drop();
    await rm(dir, { recursive: true, force: true });
  }
}

export async function runRestoreTest(ctx: JobContext): Promise<number> {
  const started = performance.now();
  const startedAt = ctx.clock.now();
  const runDate = ictDate(ctx.clock);
  let restored: Restored | undefined;
  let reason: string | undefined;
  try {
    await restoreNewest(ctx, (r) => (restored = r));
  } catch (e) {
    reason = e instanceof RestoreError ? e.code : 'error';
    ctx.log.error('restore test failed', { reason, err: e });
  }

  const result = reason === undefined ? 'ok' : 'failed';
  const durationMs = Math.round(performance.now() - started);
  ctx.log.info('restore_test', {
    metric: 'restore_test',
    runDate,
    dump: restored ? dumpKey(restored.date) : null,
    durationMs,
    result,
  });
  await withRuns(ctx, (runs) =>
    runs.record({
      runDate,
      kind: 'restore_test',
      result,
      bytes: restored?.bytes,
      sha256: restored?.sha256 || undefined,
      startedAt,
      durationMs,
    }),
  );
  return result === 'ok' ? 0 : 1;
}
