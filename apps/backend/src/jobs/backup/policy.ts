// The nightly decisions of ADR-0012 (round 3 "deletion wins", BE-045 AC3/AC4) as pure rules: no
// database, storage or clock in here. run-backup.ts applies them.
import { BACKUP_RETENTION_DAYS } from '../../clock/time-rules.js';

/** AC1: the newest dumps kept; also the most dump files that ever exist (CTO decision #21). */
export const KEEP_DUMPS = 7;
/** tahub-ops writes the Neon reading hourly; older than this it is stale (ADR-0012 round 2). */
export const USAGE_STALE_MS = 3 * 3_600_000;
/**
 * A permanent deletion's audit row carries the start of its transaction, which the delete may hold
 * open for up to 30 s. A dump that started inside that window may still contain the data.
 */
export const DELETION_SLACK_MS = 60_000;

export type EgressDecision = 'dump' | 'forced_dump' | 'skip';

/**
 * `projected` = month-to-date transfer plus the expected dump size. Up to 90% of the limit: dump.
 * Above it only a pending deletion is dumped (forced), and only up to 100% (Q-057, Q-058).
 * Integer arithmetic, so that exactly 90% is exactly 90%.
 */
export function egressDecision(projected: number, limit: number, pending: boolean): EgressDecision {
  if (projected * 10 <= limit * 9) return 'dump';
  return pending && projected <= limit ? 'forced_dump' : 'skip';
}

export interface NeonUsage {
  readAt: Date;
  dataTransferBytes: number;
  periodEnd: Date;
}

/** `ops/neon-usage.json` as tahub-ops writes it; anything else counts as "no reading". */
export function parseNeonUsage(json: string | null): NeonUsage | undefined {
  if (json === null) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (typeof data !== 'object' || data === null) return undefined;
  const o = data as Record<string, unknown>;
  const readAt = new Date(typeof o.readAt === 'string' ? o.readAt : Number.NaN);
  const periodEnd = new Date(typeof o.periodEnd === 'string' ? o.periodEnd : Number.NaN);
  const bytes = o.dataTransferBytes;
  if (Number.isNaN(readAt.getTime()) || Number.isNaN(periodEnd.getTime())) return undefined;
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return undefined;
  return { readAt, dataTransferBytes: bytes, periodEnd };
}

export interface MeasuredDump {
  startedAt: Date;
  /** Uncompressed size: what crossed Neon's network. */
  rawBytes: number;
}

const sum = (dumps: readonly MeasuredDump[], since: Date): number =>
  dumps.reduce((n, d) => (d.startedAt > since ? n + d.rawBytes : n), 0);

/**
 * Neon transfer of the current consumption period. A stale reading gets the real dumps taken since
 * added (over-estimates, so errs towards skipping); a reading of an ended period, or none at all,
 * leaves only our own dumps.
 */
export function monthToDateTransfer(
  reading: NeonUsage | undefined,
  dumps: readonly MeasuredDump[],
  now: Date,
): number {
  if (reading === undefined) {
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return sum(dumps, monthStart);
  }
  if (reading.periodEnd <= now) return sum(dumps, reading.periodEnd);
  if (now.getTime() - reading.readAt.getTime() <= USAGE_STALE_MS) return reading.dataTransferBytes;
  return reading.dataTransferBytes + sum(dumps, reading.readAt);
}

/** True while some kept dump may still hold permanently deleted data (ADR-0012 step 1). */
export function isDeletionPending(
  oldestKeptStartedAt: Date | undefined,
  newestDeletionAt: Date | undefined,
): boolean {
  if (oldestKeptStartedAt === undefined || newestDeletionAt === undefined) return false;
  return newestDeletionAt.getTime() > oldestKeptStartedAt.getTime() - DELETION_SLACK_MS;
}

/** Whole calendar days between two YYYY-MM-DD dates (both Asia/Ho_Chi_Minh). */
export function ageDays(runDate: string, fileDate: string): number {
  return (Date.parse(runDate) - Date.parse(fileDate)) / 86_400_000;
}

/**
 * The dump dates to delete after a successful dump or copy. Not pending: all but the 7 newest.
 * Pending: every dump 7 days old or older, even if fewer than 7 remain (AC4). Never more than 7 stay.
 */
export function dumpsToDelete(
  dates: readonly string[],
  runDate: string,
  pending: boolean,
): string[] {
  const oldestFirst = [...dates].sort();
  const expired = pending
    ? oldestFirst.filter((d) => ageDays(runDate, d) >= BACKUP_RETENTION_DAYS)
    : [];
  const left = oldestFirst.filter((d) => !expired.includes(d));
  return [...expired, ...left.slice(0, Math.max(0, left.length - KEEP_DUMPS))];
}
