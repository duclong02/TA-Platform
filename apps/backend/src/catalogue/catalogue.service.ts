// T-026 catalogue APIs (BE-020 AC2, BE-010 AC5, BR-011, BR-015, BE-003, INT-010): positions,
// application status / channel value lists, provinces. Catalogue data only, never personal data.
// Writes run in one transaction under an advisory lock per catalogue, so the duplicate-position
// and value-in-use rules hold under concurrency; optimistic `version` as everywhere (ADR-0013).
import { Inject, Injectable } from '@nestjs/common';
import type { components } from '@tahub/contracts';
import { Clock } from '../clock/clock.js';
import { AppError } from '../common/errors/app-error.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { Prisma } from '../generated/prisma/client.js';
import { searchKey } from '../common/normalize/normalize.js';

export type PositionDto = components['schemas']['Position'];
export type CodeMeaningDto = components['schemas']['CodeMeaning'];
export type ValueListDto = components['schemas']['ValueList'];
export type ValueListItemDto = components['schemas']['ValueListItem'];
export type ProvinceDto = components['schemas']['Province'];
export type ValueListKind = 'status' | 'channel';

export interface PositionInput {
  levelCode: string;
  departmentCode: string | null;
  title: string;
  version?: number;
}

export interface ValueListItemInput {
  code: string;
  label_vi: string;
  label_en: string;
  hidden: boolean;
}

/** Contract ApplicationInput.statusCode default (Q-053, D-19); decision #25. */
export const DEFAULT_STATUS_CODE = 'NEW';

const POSITIONS_LOCK = 0x7461_7031; // 'tap1'
const VALUE_LISTS_LOCK = 0x7461_7632; // 'tav2'

type Tx = Prisma.TransactionClient;
type UserRef = { id: string; displayName: string };

function versionConflict(cur: {
  version: number;
  updatedAt: Date;
  updatedBy: UserRef | null;
}): AppError {
  return new AppError('VERSION_CONFLICT', {
    current: {
      version: cur.version,
      updatedAt: cur.updatedAt.toISOString(),
      ...(cur.updatedBy
        ? { updatedBy: { id: cur.updatedBy.id, displayName: cur.updatedBy.displayName } }
        : {}),
    },
  });
}

const isForeignKeyViolation = (e: unknown): boolean =>
  (e as { code?: string }).code === 'P2003' ||
  JSON.stringify((e as { meta?: unknown }).meta ?? {}).includes('"23503"');

const validation = (path: string, rule: string): AppError =>
  new AppError('VALIDATION_FAILED', { fields: [{ path, rule }] });

@Injectable()
export class CatalogueService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  // ------------------------------------------------------------------ positions

  /**
   * INT-010.1. `q` matches the title (with or without diacritics) or a level/department code.
   * Ordered like the code catalogues (level, then department, unmapped last), then by title.
   */
  async listPositions(p: { q?: string; page: number; pageSize: number }) {
    const key = p.q === undefined ? '' : searchKey(p.q.trim());
    const pattern = `%${key.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const where =
      key === ''
        ? Prisma.empty
        : Prisma.sql`WHERE lower(f_unaccent(p.title)) LIKE ${pattern}
             OR lower(f_unaccent(p.level_code)) LIKE ${pattern}
             OR lower(f_unaccent(coalesce(p.department_code, ''))) LIKE ${pattern}`;
    const [rows, totals, levels, departments] = await Promise.all([
      this.db.$queryRaw<
        {
          id: string;
          level_code: string;
          department_code: string | null;
          title: string;
          version: number;
        }[]
      >`SELECT p.id, p.level_code, p.department_code, p.title, p.version
          FROM positions p
          JOIN position_levels l ON l.code = p.level_code
          LEFT JOIN position_departments d ON d.code = p.department_code
          ${where}
         ORDER BY l.sort_order, d.sort_order NULLS LAST, p.title, p.id
         LIMIT ${p.pageSize} OFFSET ${(p.page - 1) * p.pageSize}`,
      this.db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM positions p ${where}`,
      this.db.positionLevel.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.db.positionDepartment.findMany({ orderBy: { sortOrder: 'asc' } }),
    ]);
    return {
      items: rows.map((r): PositionDto => ({
        id: r.id,
        levelCode: r.level_code,
        departmentCode: r.department_code,
        title: r.title,
        version: r.version,
      })),
      levels: levels.map((l): CodeMeaningDto => ({ code: l.code, meaning: l.meaning })),
      departments: departments.map((d): CodeMeaningDto => ({ code: d.code, meaning: d.meaning })),
      page: p.page,
      pageSize: p.pageSize,
      total: totals[0]?.n ?? 0,
    };
  }

  /**
   * INT-010.2, BE-020 AC2. Creates when the id is new (no `version`), edits otherwise (`version`
   * required). The same level + department + title twice is refused (TC-044).
   */
  async upsertPosition(
    actorId: string,
    id: string,
    input: PositionInput,
  ): Promise<{ created: boolean; position: PositionDto }> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${POSITIONS_LOCK}::bigint)`;
      const [level, department] = await Promise.all([
        tx.positionLevel.findUnique({ where: { code: input.levelCode } }),
        input.departmentCode === null
          ? Promise.resolve(null)
          : tx.positionDepartment.findUnique({ where: { code: input.departmentCode } }),
      ]);
      const fields: { path: string; rule: string }[] = [];
      if (level === null) fields.push({ path: 'levelCode', rule: 'unknown_code' });
      if (input.departmentCode !== null && department === null)
        fields.push({ path: 'departmentCode', rule: 'unknown_code' });
      if (fields.length > 0) throw new AppError('VALIDATION_FAILED', { fields });

      const cur = await tx.position.findUnique({
        where: { id },
        include: { updatedBy: { select: { id: true, displayName: true } } },
      });
      if (cur === null && input.version !== undefined)
        throw validation('version', 'not_allowed_on_create');
      if (cur !== null && input.version === undefined) throw validation('version', 'required');
      if (cur !== null && cur.version !== input.version) throw versionConflict(cur);

      const same = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM positions
         WHERE level_code = ${input.levelCode}
           AND department_code IS NOT DISTINCT FROM ${input.departmentCode}
           AND lower(title) = lower(${input.title})
           AND id <> ${id}::uuid
         LIMIT 1`;
      if (same.length > 0) throw validation('title', 'position_exists');

      const now = this.clock.now();
      const data = {
        levelCode: input.levelCode,
        departmentCode: input.departmentCode,
        title: input.title,
        updatedById: actorId,
        updatedAt: now,
      };
      const row =
        cur === null
          ? await tx.position.create({ data: { id, ...data, createdAt: now } })
          : await tx.position.update({
              where: { id },
              data: { ...data, version: { increment: 1 } },
            });
      return {
        created: cur === null,
        position: {
          id: row.id,
          levelCode: row.levelCode,
          departmentCode: row.departmentCode,
          title: row.title,
          version: row.version,
        },
      };
    });
  }

  // ------------------------------------------------------------------ value lists

  /** INT-010.0, BR-015: both lists with VI/EN labels; hidden values included and flagged. */
  async listValueLists(): Promise<{ status: ValueListDto; channel: ValueListDto }> {
    const [status, channel] = await Promise.all([
      this.readList(this.db, 'status'),
      this.readList(this.db, 'channel'),
    ]);
    return { status, channel };
  }

  /**
   * INT-010.3, BE-010 AC5. Replaces the list: values may be renamed, hidden, reordered or added;
   * omitting a value that an application (or a talent's source channel) uses is 409 VALUE_IN_USE.
   */
  async updateValueList(
    actorId: string,
    kind: ValueListKind,
    version: number,
    values: ValueListItemInput[],
  ): Promise<ValueListDto> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${VALUE_LISTS_LOCK}::bigint)`;
      const list = await tx.valueList.findUniqueOrThrow({
        where: { kind },
        include: { updatedBy: { select: { id: true, displayName: true } } },
      });
      if (list.version !== version) throw versionConflict(list);
      // Decision #25: the default status (createTalent / applications) can be renamed, but never
      // removed or hidden.
      if (kind === 'status') {
        const def = values.find((v) => v.code === DEFAULT_STATUS_CODE);
        if (def === undefined || def.hidden)
          throw new AppError('VALUE_IN_USE', { codes: [DEFAULT_STATUS_CODE] });
      }

      const existing = await tx.valueListItem.findMany({ where: { kind }, select: { code: true } });
      const keep = new Set(values.map((v) => v.code));
      const removed = existing.map((e) => e.code).filter((c) => !keep.has(c));
      if (removed.length > 0) {
        const used = await this.usedCodes(tx, kind, removed);
        if (used.length > 0) throw new AppError('VALUE_IN_USE', { codes: used });
        try {
          await tx.valueListItem.deleteMany({ where: { kind, code: { in: removed } } });
        } catch (e) {
          // Backstop: a row that started using the value after the check (foreign key, 23503).
          if (isForeignKeyViolation(e)) throw new AppError('VALUE_IN_USE', { codes: removed });
          throw e;
        }
      }
      for (const [i, v] of values.entries()) {
        const data = {
          labelVi: v.label_vi,
          labelEn: v.label_en,
          hidden: v.hidden,
          sortOrder: i + 1,
        };
        await tx.valueListItem.upsert({
          where: { kind_code: { kind, code: v.code } },
          create: { kind, code: v.code, ...data },
          update: data,
        });
      }
      await tx.valueList.update({
        where: { kind },
        data: { version: { increment: 1 }, updatedById: actorId, updatedAt: this.clock.now() },
      });
      return this.readList(tx, kind);
    });
  }

  private async readList(db: Database | Tx, kind: ValueListKind): Promise<ValueListDto> {
    const list = await db.valueList.findUniqueOrThrow({
      where: { kind },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    const used = new Set(
      await this.usedCodes(
        db,
        kind,
        list.items.map((i) => i.code),
      ),
    );
    return {
      kind,
      version: list.version,
      values: list.items.map((i): ValueListItemDto => ({
        code: i.code,
        label_vi: i.labelVi,
        label_en: i.labelEn,
        hidden: i.hidden,
        inUse: used.has(i.code),
        sortOrder: i.sortOrder,
      })),
    };
  }

  /** Codes of `kind` among `codes` that an application or a talent references. */
  private async usedCodes(
    db: Database | Tx,
    kind: ValueListKind,
    codes: string[],
  ): Promise<string[]> {
    if (codes.length === 0) return [];
    const rows =
      kind === 'status'
        ? await db.$queryRaw<{ code: string }[]>`
            SELECT DISTINCT status_code AS code FROM applications WHERE status_code = ANY(${codes}::text[])`
        : await db.$queryRaw<{ code: string }[]>`
            SELECT channel_code AS code FROM applications WHERE channel_code = ANY(${codes}::text[])
            UNION
            SELECT source_channel_code FROM talents WHERE source_channel_code = ANY(${codes}::text[])`;
    const used = new Set(rows.map((r) => r.code));
    return codes.filter((c) => used.has(c));
  }

  // ------------------------------------------------------------------ provinces

  /** INT-010.0, Q-043: the official post-2025 list, in the order of the source document. */
  async listProvinces(): Promise<{ items: ProvinceDto[] }> {
    const rows = await this.db.province.findMany({ orderBy: { sortOrder: 'asc' } });
    return { items: rows.map((r) => ({ code: r.code, name: r.name })) };
  }
}
