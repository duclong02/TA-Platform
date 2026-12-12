// Pure time rules. Each takes the Clock (or an instant read from it), never the wall clock, so tests
// can drive them with TestClock (T-061). Values come from the requirements/ADRs named in the comments.
import type { Clock } from './clock.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Asia/Ho_Chi_Minh is UTC+7 all year (no daylight saving). */
const ICT_OFFSET = 7 * HOUR;

/** Sign-in link: single use, valid 1 hour (INT-001.3, BE-002). */
export const LINK_TTL_MS = HOUR;
/** Session: until the earlier of 23:59:59 ICT and 12 h after sign-in (BE-002, ADR-0015). */
export const SESSION_MAX_MS = 12 * HOUR;
/** Backup dumps 7 days old or older are deleted while a permanent deletion is pending (BE-045 AC4). */
export const BACKUP_RETENTION_DAYS = 7;

export function isLinkExpired(issuedAt: Date, clock: Clock): boolean {
  return clock.nowMs() >= issuedAt.getTime() + LINK_TTL_MS;
}

export function sessionEndsAt(signedInAt: Date): Date {
  const t = signedInAt.getTime();
  const endOfIctDay = Math.floor((t + ICT_OFFSET) / DAY) * DAY + DAY - 1000 - ICT_OFFSET;
  return new Date(Math.min(endOfIctDay, t + SESSION_MAX_MS));
}

export function isSessionExpired(signedInAt: Date, clock: Clock): boolean {
  return clock.nowMs() > sessionEndsAt(signedInAt).getTime();
}

/** A parse item in PROCESSING for PARSE_STUCK_TIMEOUT_MS or longer is stuck (BE-032, TC-067). */
export function isParseItemStuck(
  processingSince: Date,
  clock: Clock,
  stuckTimeoutMs: number,
): boolean {
  return clock.nowMs() - processingSince.getTime() >= stuckTimeoutMs;
}

/** Upload sessions expire UPLOAD_EXPIRY_H hours after creation (BE-014, ADR-0010). */
export function uploadExpiresAt(clock: Clock, expiryH: number): Date {
  return new Date(clock.nowMs() + expiryH * HOUR);
}

/** Signed PUT/GET URL expiry (ADR-0010: PUT 10 min, GET 5 min by default). */
export function signedUrlExpiresAt(clock: Clock, ttlS: number): Date {
  return new Date(clock.nowMs() + ttlS * 1000);
}

/** Parse time budget: min(base + perPage x pages, max) (ADR-0011, TC-068). */
export function parseBudgetMs(
  pages: number,
  budget: { baseMs: number; perPageMs: number; maxMs: number },
): number {
  return Math.min(budget.baseMs + budget.perPageMs * Math.max(0, pages), budget.maxMs);
}

/** Calendar date in Asia/Ho_Chi_Minh as YYYY-MM-DD (backup run dates, ADR-0012). */
export function ictDate(clock: Clock): string {
  return new Date(clock.nowMs() + ICT_OFFSET).toISOString().slice(0, 10);
}

/** Calendar month in Asia/Ho_Chi_Minh as YYYY-MM (period key for usage alerts, TC-124). */
export function billingMonthIct(clock: Clock): string {
  return ictDate(clock).slice(0, 7);
}

/** run date - dump date >= 7, by ICT calendar dates (BE-045 AC4, TC-151). */
export function isBackupDumpExpired(dumpDate: string, clock: Clock): boolean {
  const days =
    (Date.parse(`${ictDate(clock)}T00:00:00Z`) - Date.parse(`${dumpDate}T00:00:00Z`)) / DAY;
  return days >= BACKUP_RETENTION_DAYS;
}
