// Maps "the database is not there" errors to 503 SERVICE_UNAVAILABLE (T-005, ADR-0012, TC-136).
// Works on raw node-postgres errors (SQLSTATE in `code`), socket errors (errno names) and Prisma
// errors (P-codes, the driver error kept in `cause` / `meta`), so it needs no Prisma import.
import { AppError } from './app-error.js';

export type DbOutageReason = 'DATABASE_QUOTA' | 'DATABASE_UNAVAILABLE';

/**
 * SQLSTATE class 53 "insufficient resources": Neon answers 53000 when the Free quota is used up
 * (compute suspended), and a write that hits the storage cap fails with 53100 disk_full.
 * https://www.postgresql.org/docs/17/errcodes-appendix.html
 */
const QUOTA_CODES = new Set(['53000', '53100', '53200']);

const UNAVAILABLE_CODES = new Set([
  // SQLSTATE class 08 connection exception, 57P0x shutdown / cannot connect now, 53300 too many connections
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '57P01',
  '57P02',
  '57P03',
  '53300',
  // socket errors
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  // Prisma: can't reach server, timed out, server closed connection, pool timeout
  // https://www.prisma.io/docs/orm/reference/error-reference
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
]);

/** Driver messages that carry no code (node-postgres on a dropped connection). */
const UNAVAILABLE_MESSAGES = [/Connection terminated/i, /connection timeout/i];

function collectCodes(e: unknown, out: string[], depth = 0): void {
  if (depth > 5 || e === null || typeof e !== 'object') return;
  const o = e as Record<string, unknown>;
  for (const k of ['code', 'originalCode', 'errno', 'sqlState']) {
    if (typeof o[k] === 'string') out.push(o[k] as string);
  }
  if (Array.isArray(o.errors)) for (const x of o.errors) collectCodes(x, out, depth + 1);
  collectCodes(o.cause, out, depth + 1);
  collectCodes(o.meta, out, depth + 1);
  collectCodes(o.driverAdapterError, out, depth + 1);
}

/** null = not a database outage (the caller handles it as any other error). */
export function classifyDbError(e: unknown): DbOutageReason | null {
  const codes: string[] = [];
  collectCodes(e, codes);
  if (codes.some((c) => QUOTA_CODES.has(c))) return 'DATABASE_QUOTA';
  if (codes.some((c) => UNAVAILABLE_CODES.has(c))) return 'DATABASE_UNAVAILABLE';
  const msg = e instanceof Error ? e.message : '';
  if (UNAVAILABLE_MESSAGES.some((r) => r.test(msg))) return 'DATABASE_UNAVAILABLE';
  return null;
}

export function serviceUnavailable(reason: DbOutageReason | 'BUSY'): AppError {
  return new AppError('SERVICE_UNAVAILABLE', { retryable: true, reason });
}
