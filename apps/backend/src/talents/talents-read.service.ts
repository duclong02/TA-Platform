// T-024 talent reads (BE-012, BE-013, BR-003, INT-004.1/.2/.4; ADR-0014 search).
// One search box: a query with "@" is an email (lower-case prefix on the contact key), one with
// 7+ digits and only phone characters is a phone (BE-011 key, exact), anything else is a name
// (substring of the stored search key, with or without diacritics). Parameterised SQL only;
// LIKE wildcards in the query are escaped, so `%` and `_` match literally (TC-110).
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/errors/app-error.js';
import { normalizePhoneVN, searchKey } from '../common/normalize/normalize.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  TALENT_INCLUDE,
  toTalentDto,
  type HistoryEntryDto,
  type TalentDto,
  type TalentSummaryDto,
} from './talent-dto.js';

export type ReviewStatus = 'checked' | 'unchecked';

export interface TalentSearch {
  q?: string;
  reviewStatus?: ReviewStatus;
  page: number;
  pageSize: number;
}

/** What kind of search one query string is. */
export type SearchMode =
  | { kind: 'all' }
  | { kind: 'name'; key: string }
  | { kind: 'email'; prefix: string }
  | { kind: 'phone'; key: string | null; asEntered: string };

const PHONE_CHARS = /^[+\d\s().\-/']+$/;

export function searchMode(q: string | undefined): SearchMode {
  const t = (q ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (t === '') return { kind: 'all' };
  if (t.includes('@')) return { kind: 'email', prefix: t.toLowerCase() };
  if (PHONE_CHARS.test(t) && t.replace(/\D/g, '').length >= 7) {
    const r = normalizePhoneVN(t);
    return { kind: 'phone', key: r.ok ? r.matchKey : null, asEntered: r.ok ? r.value : t };
  }
  return { kind: 'name', key: searchKey(t) };
}

const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (ch) => `\\${ch}`);

interface SummaryRow {
  id: string;
  full_name: string;
  headline: string | null;
  province_code: string | null;
  review_status: ReviewStatus;
  consent_status: 'given' | 'unknown' | 'withdrawn';
  updated_at: Date;
  owner_id: string;
  owner_name: string;
  primary_phone: string | null;
  primary_email: string | null;
}

/** The primary contact of a type, else the first one (SQL fragment for the talent alias `t`). */
const primaryContact = (type: 'phone' | 'email') => Prisma.sql`(
  SELECT c.value FROM talent_contacts c
   WHERE c.talent_id = t.id AND c.type = ${type}::contact_type
   ORDER BY c.is_primary DESC, c.sort_order, c.created_at, c.id LIMIT 1)`;

@Injectable()
export class TalentsReadService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** INT-004.1, BE-013: updatedAt desc (id desc breaks ties), review-status filter, paging. */
  async search(s: TalentSearch) {
    const conds: Prisma.Sql[] = [];
    const mode = searchMode(s.q);
    if (mode.kind === 'name') {
      conds.push(Prisma.sql`t.search_name LIKE ${`%${likeEscape(mode.key)}%`}`);
    } else if (mode.kind === 'email') {
      conds.push(Prisma.sql`EXISTS (SELECT 1 FROM talent_contacts c WHERE c.talent_id = t.id
        AND c.type = 'email' AND c.normalized_value LIKE ${`${likeEscape(mode.prefix)}%`})`);
    } else if (mode.kind === 'phone') {
      conds.push(
        mode.key === null
          ? Prisma.sql`EXISTS (SELECT 1 FROM talent_contacts c WHERE c.talent_id = t.id
              AND c.type = 'phone' AND c.value = ${mode.asEntered})`
          : Prisma.sql`EXISTS (SELECT 1 FROM talent_contacts c WHERE c.talent_id = t.id
              AND c.normalized_value = ${mode.key})`,
      );
    }
    if (s.reviewStatus !== undefined)
      conds.push(Prisma.sql`t.review_status = ${s.reviewStatus}::review_status`);
    const where =
      conds.length === 0 ? Prisma.empty : Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}`;

    const [rows, total] = await Promise.all([
      this.db.$queryRaw<SummaryRow[]>`
        SELECT t.id, t.full_name, t.headline, t.province_code, t.review_status::text AS review_status,
               t.consent_status::text AS consent_status, t.updated_at, u.id AS owner_id,
               u.display_name AS owner_name,
               ${primaryContact('phone')} AS primary_phone, ${primaryContact('email')} AS primary_email
          FROM talents t JOIN users u ON u.id = t.owner_id
          ${where}
         ORDER BY t.updated_at DESC, t.id DESC
         LIMIT ${s.pageSize} OFFSET ${(s.page - 1) * s.pageSize}`,
      this.db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM talents t ${where}`,
    ]);
    return {
      items: rows.map((r): TalentSummaryDto => ({
        id: r.id,
        fullName: r.full_name,
        headline: r.headline,
        primaryPhone: r.primary_phone,
        primaryEmail: r.primary_email,
        provinceCode: r.province_code,
        owner: { id: r.owner_id, displayName: r.owner_name },
        reviewStatus: r.review_status,
        consentStatus: r.consent_status,
        updatedAt: r.updated_at.toISOString(),
      })),
      page: s.page,
      pageSize: s.pageSize,
      total: total[0]?.n ?? 0,
    };
  }

  /** INT-004.2. */
  async get(id: string): Promise<TalentDto> {
    const t = await this.db.talent.findUnique({ where: { id }, include: TALENT_INCLUDE });
    if (t === null) throw new AppError('NOT_FOUND');
    return toTalentDto(t);
  }

  /** INT-004.4, BE-012: newest first. */
  async history(id: string, page: number, pageSize: number) {
    const exists = await this.db.talent.findUnique({ where: { id }, select: { id: true } });
    if (exists === null) throw new AppError('NOT_FOUND');
    const [total, rows] = await Promise.all([
      this.db.talentHistory.count({ where: { talentId: id } }),
      this.db.talentHistory.findMany({
        where: { talentId: id },
        orderBy: { seq: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { actor: { select: { id: true, displayName: true } } },
      }),
    ]);
    return {
      items: rows.map((h): HistoryEntryDto => ({
        id: h.id,
        at: h.at.toISOString(),
        // Users are never deleted (BE-001); the fallback only guards the type.
        actor: h.actor ?? { id: '00000000-0000-0000-0000-000000000000', displayName: '' },
        action: h.action,
        field: h.field,
        oldValue: h.oldValue,
        newValue: h.newValue,
      })),
      page,
      pageSize,
      total,
    };
  }
}
