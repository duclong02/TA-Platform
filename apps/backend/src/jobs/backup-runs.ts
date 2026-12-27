// The database side of the backup and restore-test jobs (T-053). They connect as `tahub_backup`
// (migration 0010/0012): SELECT on the business tables, INSERT on backup_runs, nothing else.
import type pg from 'pg';

export type BackupKind = 'dump' | 'copy_unchanged' | 'skipped_quota' | 'restore_test';

export interface GoodRun {
  runDate: string;
  startedAt: Date;
  bytes: number;
  sha256: string;
  writeMarker: Date | null;
  tableRows: Record<string, number> | null;
}

export interface NewRun {
  runDate: string;
  kind: BackupKind;
  forced?: boolean;
  result: 'ok' | 'failed';
  bytes?: number;
  sha256?: string;
  rawBytes?: number;
  keptBytes?: number;
  writeMarker?: Date | null;
  tableRows?: Record<string, number> | null;
  startedAt: Date;
  durationMs: number;
  neonTransferBytesBefore?: number;
}

/** A dump or copy that succeeded, i.e. a file with known content. */
const GOOD = `result = 'ok' AND kind IN ('dump', 'copy_unchanged')`;
const COLUMNS = `run_date::text AS "runDate", started_at AS "startedAt", bytes::float8 AS bytes,
  sha256, write_marker AS "writeMarker", table_rows AS "tableRows"`;

export class BackupRuns {
  constructor(private readonly db: pg.Client) {}

  private async rows<T extends pg.QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]> {
    return (await this.db.query<T>(sql, values)).rows;
  }

  async writeMarker(): Promise<Date> {
    const [row] = await this.rows<{ at: Date }>(
      'SELECT last_write_at AS at FROM db_write_marker WHERE id = 1',
    );
    if (row === undefined) throw new Error('db_write_marker row is missing');
    return row.at;
  }

  /** The newest permanent deletion (BE-014), if any. */
  async newestDeletionAt(): Promise<Date | undefined> {
    const [row] = await this.rows<{ at: Date | null }>(
      `SELECT max(occurred_at) AS at FROM audit_log WHERE action = 'talent.delete'`,
    );
    return row?.at ?? undefined;
  }

  async latestGood(): Promise<GoodRun | undefined> {
    const [row] = await this.rows<GoodRun>(
      `SELECT ${COLUMNS} FROM backup_runs WHERE ${GOOD} ORDER BY started_at DESC, id DESC LIMIT 1`,
    );
    return row;
  }

  /** For each date the latest successful run: what the file of that date holds. */
  async goodByDate(dates: readonly string[]): Promise<Map<string, GoodRun>> {
    const rows = await this.rows<GoodRun>(
      `SELECT DISTINCT ON (run_date) ${COLUMNS} FROM backup_runs
        WHERE ${GOOD} AND run_date = ANY($1::date[])
        ORDER BY run_date, started_at DESC, id DESC`,
      [dates],
    );
    return new Map(rows.map((r) => [r.runDate, r]));
  }

  /** Real dumps that crossed Neon's network, newest first (two consumption periods are plenty). */
  async measuredDumps(): Promise<{ startedAt: Date; rawBytes: number }[]> {
    return this.rows(
      `SELECT started_at AS "startedAt", raw_bytes::float8 AS "rawBytes" FROM backup_runs
        WHERE raw_bytes IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 70`,
    );
  }

  async skippedOn(runDate: string): Promise<boolean> {
    const found = await this.rows(
      `SELECT 1 FROM backup_runs WHERE run_date = $1 AND kind = 'skipped_quota' AND result = 'ok'`,
      [runDate],
    );
    return found.length > 0;
  }

  async record(run: NewRun): Promise<void> {
    await this.db.query(
      `INSERT INTO backup_runs (run_date, kind, forced, result, bytes, sha256, raw_bytes, kept_bytes,
         write_marker, table_rows, started_at, duration_ms, neon_transfer_bytes_before)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        run.runDate,
        run.kind,
        run.forced ?? false,
        run.result,
        run.bytes ?? null,
        run.sha256 ?? null,
        run.rawBytes ?? null,
        run.keptBytes ?? null,
        run.writeMarker ?? null,
        run.tableRows ? JSON.stringify(run.tableRows) : null,
        run.startedAt,
        Math.round(run.durationMs),
        run.neonTransferBytesBefore === undefined ? null : Math.round(run.neonTransferBytesBefore),
      ],
    );
  }

  /** Rows per table of the public schema, i.e. of everything the dump holds. */
  async tableCounts(): Promise<Record<string, number>> {
    const tables = await this.rows<{ name: string; quoted: string }>(
      `SELECT tablename AS name, quote_ident(tablename) AS quoted FROM pg_tables
        WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`,
    );
    const counts: Record<string, number> = {};
    for (const t of tables) {
      // The name comes from pg_tables and is quoted by the server.
      const [row] = await this.rows<{ n: number }>(
        `SELECT count(*)::float8 AS n FROM public.${t.quoted}`,
      );
      counts[t.name] = row?.n ?? 0;
    }
    return counts;
  }

  async adminEmails(): Promise<string[]> {
    const rows = await this.rows<{ email: string }>(
      `SELECT email FROM users WHERE role = 'ADMIN' AND status = 'active' ORDER BY email`,
    );
    return rows.map((r) => r.email);
  }
}
