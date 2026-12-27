// One nightly backup run (T-053; ADR-0012, BE-045). The order of ADR-0012 round 3:
//   1. is a permanent deletion still inside some kept dump (`pending`)?
//   2. no business write since the last dump: copy it to today's file, no Neon egress;
//   3. else dump if the month stays at or under 90% of Neon's egress limit; above it only a pending
//      deletion is dumped (forced, up to 100%), otherwise the night is skipped with an urgent mail;
//   4. only after the new file is stored, read back and recorded: delete what retention says.
// A failed dump or copy deletes no earlier file. A second run on the same date takes no second dump
// (unless something was written since) and finishes a cleanup that did not happen.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { ictDate } from '../../clock/time-rules.js';
import { BackupRuns, type GoodRun, type NewRun } from '../backup-runs.js';
import type { DumpFile, ObjectDigest } from '../backup-store.js';
import { sendAlert, type JobContext } from '../job-context.js';
import { pgClientBinary, pgEnv, runTool, toolFailureReason } from '../pg-tools.js';
import { failedAlert, forcedAlert, skippedAlert, type TransferFigures } from './alerts.js';
import {
  dumpsToDelete,
  egressDecision,
  isDeletionPending,
  monthToDateTransfer,
  parseNeonUsage,
  USAGE_STALE_MS,
} from './policy.js';

/** A failure with a code that is safe to log. */
export class BackupError extends Error {
  constructor(readonly code: string) {
    super(`backup failed: ${code}`);
    this.name = 'BackupError';
  }
}

interface Dump {
  bytes: number;
  sha256: string;
  rawBytes: number;
  writeMarker: Date;
  tableRows: Record<string, number>;
}

class BackupRun {
  private readonly runs: BackupRuns;
  private readonly started = performance.now();
  private readonly startedAt: Date;
  private readonly runDate: string;
  private pending = false;
  /** What this night is doing, for the record of a failure. */
  private attempt: { kind: NewRun['kind']; forced: boolean; rawBytes?: number } = {
    kind: 'dump',
    forced: false,
  };
  private transferBefore: number | undefined;
  /** Tonight's file is stored and recorded: what fails from here on is the cleanup only. */
  private stored = false;

  constructor(
    private readonly ctx: JobContext,
    private readonly db: pg.Client,
  ) {
    this.runs = new BackupRuns(db);
    this.startedAt = ctx.clock.now();
    this.runDate = ctx.config.dateOverride ?? ictDate(ctx.clock);
  }

  async run(): Promise<number> {
    await this.checkReading();
    try {
      return await this.decide();
    } catch (e) {
      await this.failed(e);
      return 1;
    }
  }

  /**
   * R1-01: tahub-ops writes the Neon reading every hour, so an old or absent one means it is not
   * doing its work. Said on every night, also one that only copies; it never fails the run. What the
   * guard computes from such a reading is monthToDateTransfer (ADR-0012 round 2).
   */
  private async checkReading(): Promise<void> {
    let reading: ReturnType<typeof parseNeonUsage>;
    try {
      reading = parseNeonUsage(await this.ctx.store.readOps('neon-usage.json'));
    } catch {
      reading = undefined;
    }
    const age = reading && this.ctx.clock.now().getTime() - reading.readAt.getTime();
    if (age !== undefined && age <= USAGE_STALE_MS) return;
    const msg = age === undefined ? 'neon_usage_missing' : 'neon_usage_stale';
    this.ctx.log.warn(msg, { metric: msg, runDate: this.runDate });
  }

  private async decide(): Promise<number> {
    const marker = await this.runs.writeMarker();
    const files = await this.ctx.store.listDumps();
    const good = await this.runs.goodByDate(files.map((f) => f.date));
    this.pending = await this.deletionPending(files, good);

    const unmoved = (run: GoodRun): boolean =>
      run.writeMarker !== null && marker.getTime() <= run.writeMarker.getTime();

    const today = good.get(this.runDate);
    if (today && unmoved(today) && (await this.holds(today))) {
      this.ctx.log.info('backup of this date already done', { runDate: this.runDate });
      await this.cleanUp(files);
      return 0;
    }

    const last = await this.runs.latestGood();
    if (last && last.runDate !== this.runDate && unmoved(last) && (await this.holds(last))) {
      await this.copy(last, files);
      return 0;
    }

    const usage = parseNeonUsage(await this.ctx.store.readOps('neon-usage.json'));
    const dumps = await this.runs.measuredDumps();
    const expected = dumps[0]?.rawBytes ?? 0;
    const projected = monthToDateTransfer(usage, dumps, this.ctx.clock.now()) + expected;
    this.transferBefore = projected - expected;
    const figures: TransferFigures = { projected, limit: this.ctx.config.neonEgressLimitBytes };

    const decision = egressDecision(projected, figures.limit, this.pending);
    if (decision === 'skip') return this.skip(figures);

    this.attempt.forced = decision === 'forced_dump';
    await this.realDump(files);
    // The 90% alert of ADR-0012 step 3 goes out with a forced dump too.
    if (this.attempt.forced) {
      await sendAlert(this.ctx, await this.recipients(), forcedAlert(this.runDate, figures));
    }
    return 0;
  }

  /** The start of the run that made a file; a file without a record counts from its date (ICT). */
  private async deletionPending(
    files: readonly DumpFile[],
    good: ReadonlyMap<string, GoodRun>,
  ): Promise<boolean> {
    const starts = files.map((f) =>
      (good.get(f.date)?.startedAt ?? new Date(`${f.date}T00:00:00+07:00`)).getTime(),
    );
    const oldest = starts.length === 0 ? undefined : new Date(Math.min(...starts));
    return isDeletionPending(oldest, await this.runs.newestDeletionAt());
  }

  private async holds(run: GoodRun): Promise<boolean> {
    const stored = await this.ctx.store.digest(run.runDate);
    return stored !== null && stored.sha256 === run.sha256;
  }

  /** The files that stay once tonight's file is there, and those that go. */
  private retention(
    files: readonly DumpFile[],
    tonight?: DumpFile,
  ): { remove: string[]; keptBytes: number } {
    const all = tonight ? [...files.filter((f) => f.date !== tonight.date), tonight] : files;
    const remove = dumpsToDelete(
      all.map((f) => f.date),
      this.runDate,
      this.pending,
    );
    const keptBytes = all.reduce((n, f) => (remove.includes(f.date) ? n : n + f.bytes), 0);
    return { remove, keptBytes };
  }

  private async cleanUp(files: readonly DumpFile[]): Promise<void> {
    await this.remove(this.retention(files).remove);
  }

  private async remove(dates: readonly string[]): Promise<void> {
    for (const date of dates) await this.ctx.store.deleteDump(date);
    if (dates.length > 0)
      this.ctx.log.info('old dumps deleted', { count: dates.length, pending: this.pending });
  }

  /** Records a stored file, then applies retention (never before the record exists). */
  private async succeed(
    stored: ObjectDigest,
    extra: Pick<NewRun, 'rawBytes' | 'writeMarker' | 'tableRows'>,
    files: readonly DumpFile[],
  ): Promise<void> {
    const { remove, keptBytes } = this.retention(files, {
      date: this.runDate,
      bytes: stored.bytes,
    });
    await this.record({
      kind: this.attempt.kind,
      forced: this.attempt.forced,
      result: 'ok',
      bytes: stored.bytes,
      sha256: stored.sha256,
      keptBytes,
      ...extra,
    });
    this.stored = true;
    await this.remove(remove);
  }

  private async record(run: Omit<NewRun, 'runDate' | 'startedAt' | 'durationMs'>): Promise<void> {
    const durationMs = performance.now() - this.started;
    await this.runs.record({
      ...run,
      runDate: this.runDate,
      startedAt: this.startedAt,
      durationMs,
      neonTransferBytesBefore: this.transferBefore,
    });
    this.ctx.log.info('backup_run', {
      metric: 'backup_run',
      runDate: this.runDate,
      kind: run.kind,
      result: run.result,
      forced: run.forced ?? false,
      pending: this.pending,
      sizeBytes: run.bytes,
      durationMs: Math.round(durationMs),
      neonTransferBytesBefore: this.transferBefore,
    });
  }

  private async copy(source: GoodRun, files: readonly DumpFile[]): Promise<void> {
    this.attempt.kind = 'copy_unchanged';
    await this.ctx.store.copyDump(source.runDate, this.runDate);
    const stored = await this.verify({ bytes: source.bytes, sha256: source.sha256 });
    await this.succeed(
      stored,
      { writeMarker: source.writeMarker, tableRows: source.tableRows },
      files,
    );
  }

  private async skip(figures: TransferFigures): Promise<number> {
    this.ctx.log.warn('backup_skipped_quota', {
      metric: 'backup_skipped_quota',
      runDate: this.runDate,
      pending: this.pending,
    });
    // One urgent mail per date: a run that could not send it records a failure and tries again.
    if (await this.runs.skippedOn(this.runDate)) return 0;
    const sent = await sendAlert(
      this.ctx,
      await this.recipients(),
      skippedAlert(this.runDate, figures, this.pending),
    );
    await this.record({ kind: 'skipped_quota', result: sent ? 'ok' : 'failed' });
    return sent ? 0 : 1;
  }

  /** The stored file must be the one that was written: not empty, same size and SHA-256. */
  private async verify(written: ObjectDigest): Promise<ObjectDigest> {
    const stored = await this.ctx.store.digest(this.runDate);
    if (
      stored === null ||
      stored.bytes === 0 ||
      stored.bytes !== written.bytes ||
      stored.sha256 !== written.sha256
    ) {
      // Only tonight's broken file goes; it must not count as a dump.
      await this.ctx.store.deleteDump(this.runDate);
      throw new BackupError('upload_mismatch');
    }
    return stored;
  }

  private async realDump(files: readonly DumpFile[]): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'tahub-dump-'));
    try {
      const dump = await this.dumpAndUpload(join(dir, 'database.dump'));
      await this.succeed(
        dump,
        { rawBytes: dump.rawBytes, writeMarker: dump.writeMarker, tableRows: dump.tableRows },
        files,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async dumpAndUpload(file: string): Promise<Dump> {
    const snapshot = await this.dumpSnapshot(file);
    const size = await stat(file).then(
      (s) => s.size,
      () => 0,
    );
    if (size === 0) throw new BackupError('empty_dump');

    // The uncompressed script is about what crossed Neon's network, and reading it through shows
    // that the archive is readable.
    const script = await runTool(pgClientBinary('pg_restore'), ['--file=-', file]);
    if (script.code !== 0) throw new BackupError('unreadable_dump');
    this.attempt.rawBytes = script.stdoutBytes;

    const body = await readFile(file);
    const written = { bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') };
    const cut = this.ctx.config.uploadFault === 'truncate';
    await this.ctx.store.putDump(
      this.runDate,
      cut ? body.subarray(0, Math.floor(body.length / 2)) : body,
    );
    const stored = await this.verify(written);
    return { ...stored, ...snapshot, rawBytes: script.stdoutBytes };
  }

  /**
   * pg_dump of one exported snapshot, so the recorded write marker and row counts describe exactly
   * what is in the file. https://www.postgresql.org/docs/17/app-pgdump.html (--snapshot)
   */
  private async dumpSnapshot(
    file: string,
  ): Promise<{ writeMarker: Date; tableRows: Record<string, number> }> {
    await this.db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      await this.db.query('SET LOCAL idle_in_transaction_session_timeout = 0');
      const exported = await this.db.query<{ id: string }>('SELECT pg_export_snapshot() AS id');
      const writeMarker = await this.runs.writeMarker();
      const tableRows = await this.runs.tableCounts();
      const run = await runTool(
        this.ctx.config.pgDumpBin ?? pgClientBinary('pg_dump'),
        [
          '--format=custom',
          '--compress=9',
          '--no-owner',
          `--snapshot=${exported.rows[0]?.id}`,
          `--file=${file}`,
        ],
        pgEnv(this.ctx.databaseUrl),
      );
      if (run.code !== 0) throw new BackupError(`pg_dump_${toolFailureReason(run.stderr)}`);
      return { writeMarker, tableRows };
    } finally {
      await this.db.query('ROLLBACK');
    }
  }

  /** Every active Admin (Q-049); the cache in the ops bucket when the database cannot say. */
  private async recipients(): Promise<string[]> {
    try {
      return await this.runs.adminEmails();
    } catch {
      const cached = await this.ctx.store.readOps('alert-recipients.json').catch(() => null);
      return parseRecipients(cached);
    }
  }

  private async failed(e: unknown): Promise<void> {
    if (this.stored) {
      // The backup itself succeeded; the next run takes no second dump and deletes what is left.
      this.ctx.log.error('backup_cleanup_failed', {
        metric: 'backup_cleanup_failed',
        runDate: this.runDate,
        pending: this.pending,
        err: e,
      });
      return;
    }
    this.ctx.log.error('backup_failed', {
      metric: 'backup_run',
      runDate: this.runDate,
      kind: this.attempt.kind,
      result: 'failed',
      forced: this.attempt.forced,
      pending: this.pending,
      reason: e instanceof BackupError ? e.code : 'error',
      err: e,
    });
    // With the database down this fails too; the log line above is then the record (ADR-0012).
    await this.record({
      kind: this.attempt.kind,
      forced: this.attempt.forced,
      result: 'failed',
      rawBytes: this.attempt.rawBytes,
    }).catch((err: unknown) => this.ctx.log.error('failed run not recorded', { err }));
    // A pending deletion that does not leave the backups: tell the Admins (BE-045 AC4).
    if (this.pending) {
      await sendAlert(this.ctx, await this.recipients(), failedAlert(this.runDate));
    }
  }
}

export function parseRecipients(json: string | null): string[] {
  if (json === null) return [];
  try {
    const emails = (JSON.parse(json) as { emails?: unknown }).emails;
    return Array.isArray(emails)
      ? emails.filter((e): e is string => typeof e === 'string' && /^[^\s@,]+@[^\s@,]+$/.test(e))
      : [];
  } catch {
    return [];
  }
}

export function runBackup(ctx: JobContext, db: pg.Client): Promise<number> {
  return new BackupRun(ctx, db).run();
}
