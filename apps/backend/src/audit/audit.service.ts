// Audit log writer (T-017, BE-040, BR-003). Append-only: the table rejects UPDATE, DELETE and
// TRUNCATE for every role (migration 0001 trigger), and no API reads, edits or deletes entries in
// M1 (BE-003). `meta` holds IDs and codes only, never personal data (NFR-005, BE-014: a permanent
// deletion keeps action, talent ID, actor and time only), so it is checked before every write.
import { Inject, Injectable, Module, Global } from '@nestjs/common';
import { currentRequest } from '../common/http/request-context.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Every audited action (BE-040 statement). Later tasks add theirs here. */
export const AUDIT_ACTIONS = [
  'auth.sign_in',
  'auth.sign_out',
  'user.bootstrap_admin',
  'user.invite',
  'user.update',
  'talent.create',
  'talent.update',
  'talent.merge',
  'talent.delete',
  'parse_item.approve',
  'parse_item.resolve_manually',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditSubjectType = 'user' | 'talent' | 'parse_item';

/** A code, enum value, UUID or number: never free text, so no name, email or phone can slip in. */
export type AuditMetaValue =
  string | number | boolean | null | readonly (string | number | boolean)[];
export type AuditMeta = Readonly<Record<string, AuditMetaValue>>;

const CODE = /^[A-Za-z0-9_.:-]{0,64}$/;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 9+ digits in a row would be a phone or national ID (TC-120 patterns); counts are smaller. */
const LONG_DIGITS = /\d{9,}/;

export class AuditMetaError extends Error {
  constructor(key: string) {
    super(`audit meta "${key}" must be a code, number, boolean or UUID (no personal data)`);
    this.name = 'AuditMetaError';
  }
}

function checkScalar(key: string, v: unknown): void {
  if (v === null || typeof v === 'boolean') return;
  if (typeof v === 'number' && Number.isFinite(v)) return;
  if (typeof v === 'string' && (UUID.test(v) || (CODE.test(v) && !LONG_DIGITS.test(v)))) return;
  throw new AuditMetaError(key);
}

export function checkAuditMeta(meta: AuditMeta | undefined): void {
  if (meta === undefined) return;
  const keys = Object.keys(meta);
  if (keys.length > 20) throw new AuditMetaError('(too many keys)');
  for (const k of keys) {
    if (!KEY.test(k)) throw new AuditMetaError(k);
    const v = meta[k];
    if (Array.isArray(v)) {
      if (v.length > 20) throw new AuditMetaError(k);
      for (const x of v) checkScalar(k, x);
    } else checkScalar(k, v);
  }
}

export interface AuditEntry {
  action: AuditAction;
  /** Null for system actions (bootstrap at start-up). */
  actorId: string | null;
  subjectType?: AuditSubjectType;
  subjectId?: string;
  meta?: AuditMeta;
  /**
   * Keep action, subject ID, actor and time only: no meta and no request id (BE-014, permanent
   * deletion).
   */
  idOnly?: boolean;
}

type Writer = Pick<Prisma.TransactionClient, 'auditLog'>;

@Injectable()
export class AuditService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Append one entry. Pass the transaction client (`tx`) so the entry commits or rolls back with
   * the change it records. The request id comes from the request context when there is one.
   */
  async record(entry: AuditEntry, tx?: Writer): Promise<void> {
    if (!(AUDIT_ACTIONS as readonly string[]).includes(entry.action)) {
      throw new Error(`unknown audit action ${entry.action}`);
    }
    if ((entry.subjectType === undefined) !== (entry.subjectId === undefined)) {
      throw new Error('audit subjectType and subjectId go together');
    }
    for (const id of [entry.actorId, entry.subjectId]) {
      if (id !== null && id !== undefined && !UUID.test(id))
        throw new Error('audit ids must be UUIDs');
    }
    if (entry.idOnly && entry.meta !== undefined) {
      throw new Error('an ID-only audit entry takes no meta');
    }
    checkAuditMeta(entry.meta);
    await (tx ?? this.db).auditLog.create({
      data: {
        action: entry.action,
        actorId: entry.actorId,
        entityType: entry.subjectType ?? null,
        entityId: entry.subjectId ?? null,
        ...(entry.meta === undefined ? {} : { details: entry.meta as Prisma.InputJsonObject }),
        requestId: entry.idOnly ? null : (currentRequest()?.requestId ?? null),
      },
    });
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
