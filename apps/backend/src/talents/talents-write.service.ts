// T-025 talent writes (BE-012 AC1-AC4, BE-035 AC1-AC2, BE-010 consent rules incl. AC4, BE-011,
// BR-003, BR-008, BR-012, Q-034, Q-053, Q-054; INT-004.3/.3x, INT-005.1/.1d/.2).
// One transaction per save: the talent row is locked (FOR UPDATE) before its version is checked,
// so of two saves from the same version exactly one wins (TC-033). Every change writes field-level
// history (who, when, field, old -> new) and an audit entry with IDs and codes only.
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DEFAULT_STATUS_CODE } from '../catalogue/catalogue.service.js';
import { Clock } from '../clock/clock.js';
import { AppError } from '../common/errors/app-error.js';
import type { FieldError } from '../common/validation.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { Prisma } from '../generated/prisma/client.js';
import { normalizeEmail, phoneMatchKey } from '../common/normalize/normalize.js';
import type { TalentDraft } from '../parsing/cv-parser.js';
import { contactKeys, DuplicateService } from './duplicates.service.js';
import {
  GROUP_FIELDS,
  SCALAR_FIELDS,
  type ApplicationIn,
  type ConsentIn,
  type DuplicateDecisionIn,
  type TalentFieldsIn,
  type TalentGroups,
  type TalentScalars,
  type WithdrawalIn,
} from './talent-input.js';
import {
  isoDate,
  TALENT_INCLUDE,
  toTalentDto,
  type TalentDto,
  type TalentRow,
} from './talent-dto.js';

type Tx = Prisma.TransactionClient;
type Json = Prisma.InputJsonValue | null;
type GroupName = (typeof GROUP_FIELDS)[number];
type HistoryAction =
  | 'create'
  | 'update'
  | 'merge'
  | 'owner_change'
  | 'consent_withdrawal'
  | 'approve'
  | 'resolve_manually';

interface HistoryRow {
  action: HistoryAction;
  field: string | null;
  oldValue: Json;
  newValue: Json;
}

export interface CreateTalentIn {
  talent: TalentFieldsIn & { fullName: string };
  consent: ConsentIn;
  applications: ApplicationIn[];
  duplicateDecision?: DuplicateDecisionIn;
}

/**
 * T-044/T-045: the talent comes from a parse item. Its application links to the CV file and is
 * dated the upload date unless given (Q-053); provenance names the CV file, and for an approval
 * (BE-033 AC2) the fields TA left as the parser drafted them are "CV parse, approved by <user>"
 * while the fields TA edited are marked `manual`.
 */
export interface ParseOrigin {
  cvFileId: string;
  /** Upload date (Asia/Ho_Chi_Minh), the default applied date. */
  uploadDate: string;
  /** Approval only: the reviewer and the draft they approved. */
  approval?: { by: { id: string; displayName: string }; draft: TalentDraft | null };
}

export interface CreateOutcome {
  talent: TalentDto;
  merged: boolean;
}

export interface UpdateTalentIn {
  version: number;
  fields: TalentFieldsIn;
  applications?: ApplicationIn[];
  consentWithdrawal?: WithdrawalIn;
}

/** Today in Asia/Ho_Chi_Minh, as `YYYY-MM-DD` (ConsentInput.grantedDate, appliedDate defaults). */
export function todayInVietnam(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now);
}

const dateCol = (s: string | null | undefined): Date | null | undefined =>
  s === undefined ? undefined : s === null ? null : new Date(`${s}T00:00:00Z`);

/** Comparable plain form of a group item (no id). */
const plainGroupItem = (group: GroupName, x: Record<string, unknown>): Record<string, unknown> => {
  const keys: Record<GroupName, string[]> = {
    contacts: ['type', 'value', 'isPrimary'],
    experiences: [
      'company',
      'title',
      'startMonth',
      'endMonth',
      'datePrecision',
      'isCurrent',
      'bullets',
    ],
    educations: ['level', 'school', 'major', 'startMonth', 'endMonth'],
    skills: ['rawText', 'canonicalName', 'category', 'level'],
    items: ['kind', 'name', 'issuer', 'year'],
  };
  return Object.fromEntries(keys[group].map((k) => [k, x[k] ?? null]));
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Scalars of a stored talent in input form. */
function currentScalars(t: TalentRow): TalentScalars {
  return {
    fullName: t.fullName,
    headline: t.headline,
    summary: t.summary,
    birthDate: t.birthDate === null ? null : isoDate(t.birthDate),
    birthDatePrecision: t.birthDatePrecision,
    gender: t.gender,
    provinceCode: t.provinceCode,
    wardDistrictText: t.wardDistrictText,
    locationText: t.locationText,
    selfIntroduction: t.selfIntroduction,
    sourceChannelCode: t.sourceChannelCode,
    ownerId: t.ownerId,
  };
}

function scalarData(f: Partial<TalentScalars>): Prisma.TalentUncheckedUpdateInput {
  const d: Prisma.TalentUncheckedUpdateInput = {};
  for (const k of SCALAR_FIELDS) {
    if (f[k] === undefined) continue;
    if (k === 'birthDate') d.birthDate = dateCol(f.birthDate);
    else (d as Record<string, unknown>)[k] = f[k];
  }
  return d;
}

const draftContactKey = (c: { type: 'phone' | 'email'; value: string }): string =>
  `${c.type}:${(c.type === 'phone' ? phoneMatchKey(c.value) : normalizeEmail(c.value)) ?? c.value}`;

/** The submitted value of a top-level field equals what the parser drafted (T-044 provenance). */
function sameAsDraft(field: string, t: TalentFieldsIn, draft: TalentDraft | null): boolean {
  if (draft === null) return false;
  const d = draft as Record<string, unknown>;
  const v = (t as Record<string, unknown>)[field];
  if (field === 'contacts') {
    const a = (t.contacts ?? []).map((c) => `${c.type}:${c.normalizedValue ?? c.value}`).sort();
    const b = (draft.contacts ?? []).map(draftContactKey).sort();
    return same(a, b);
  }
  if ((GROUP_FIELDS as readonly string[]).includes(field)) {
    const g = field as GroupName;
    // Defaults the input fills in (empty bullets, isCurrent false, nulls) are not edits.
    const canon = (x: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(plainGroupItem(g, x)).filter(
          ([, y]) => !(y === null || y === false || (Array.isArray(y) && y.length === 0)),
        ),
      );
    const a = ((v ?? []) as Record<string, unknown>[]).map(canon);
    const b = ((d[field] ?? []) as Record<string, unknown>[]).map(canon);
    return same(a, b);
  }
  return same(v ?? null, d[field] ?? null);
}

@Injectable()
export class TalentsWriteService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DuplicateService) private readonly duplicates: DuplicateService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /**
   * INT-005.1/.2. Runs the possible-duplicate check (BE-012 AC4, BE-035); KEEP_SEPARATE or no
   * match creates a talent (owner = caller unless given, consent `given`, review `checked`);
   * MERGE adds the applications and consent to the one talent TA picked and applies `takeFields`.
   */
  async create(actorId: string, input: CreateTalentIn): Promise<TalentDto> {
    return this.db.$transaction(
      async (tx) =>
        (await this.createWithin(tx, actorId, input, undefined, (i) => `applications[${i}]`))
          .talent,
    );
  }

  /**
   * The create-or-merge step inside the caller's transaction (createTalent, and approval /
   * manual resolution of a parse item, T-044/T-045): contact-key locks, reference checks, the
   * duplicate re-check against the acknowledged set (BE-035 AC3) and the merge-target rule.
   */
  async createWithin(
    tx: Tx,
    actorId: string,
    input: CreateTalentIn,
    origin: ParseOrigin | undefined,
    appPath: (i: number) => string,
  ): Promise<CreateOutcome> {
    const keys = contactKeys(input.talent.contacts ?? []);
    await this.duplicates.lockKeys(tx, keys);
    await this.checkRefs(tx, 'talent.', input.talent, appPath, input.applications, null);
    const matches = await this.duplicates.findMatches(tx, keys);
    const target = this.duplicates.checkDecision(matches, input.duplicateDecision);
    if (target !== null)
      return {
        talent: await this.merge(
          tx,
          actorId,
          target,
          input,
          input.duplicateDecision as DuplicateDecisionIn,
          origin,
        ),
        merged: true,
      };
    return { talent: await this.insert(tx, actorId, input, matches.length, origin), merged: false };
  }

  /** INT-004.3/.3x. No duplicate check on edit (Q-053, D-22). */
  async update(actorId: string, id: string, input: UpdateTalentIn): Promise<TalentDto> {
    return this.db.$transaction(async (tx) => {
      const cur = await this.lockedTalent(tx, id);
      if (cur.version !== input.version) throw this.versionConflict(cur);
      await this.checkRefs(
        tx,
        '',
        input.fields,
        (i) => `applications[${i}]`,
        input.applications ?? [],
        cur,
      );

      const now = this.clock.now();
      const history: HistoryRow[] = [];
      const old = currentScalars(cur);
      const changedScalars: Partial<TalentScalars> = {};
      for (const k of SCALAR_FIELDS) {
        const v = input.fields[k];
        if (v === undefined || same(v, old[k])) continue;
        (changedScalars as Record<string, unknown>)[k] = v;
        history.push(
          k === 'ownerId'
            ? {
                action: 'owner_change',
                field: 'ownerId',
                oldValue: await this.userRef(tx, old.ownerId),
                newValue: await this.userRef(tx, v as string),
              }
            : { action: 'update', field: k, oldValue: old[k] as Json, newValue: v as Json },
        );
      }
      const changedGroups: GroupName[] = [];
      for (const g of GROUP_FIELDS) {
        const next = input.fields[g];
        if (next === undefined) continue;
        const rows = this.groupDiff(g, cur, next as unknown as Record<string, unknown>[], history);
        if (rows === null) continue;
        changedGroups.push(g);
      }
      const appsChanged =
        input.applications !== undefined &&
        this.applicationsDiff(cur, input.applications, history, now);

      let consentStatus: 'withdrawn' | undefined;
      if (input.consentWithdrawal) {
        if (cur.consentStatus === 'withdrawn')
          throw new AppError('VALIDATION_FAILED', {
            fields: [{ path: 'consentWithdrawal', rule: 'already_withdrawn' }],
          });
        consentStatus = 'withdrawn';
        history.push({
          action: 'consent_withdrawal',
          field: 'consentStatus',
          oldValue: cur.consentStatus,
          newValue: 'withdrawn',
        });
      }
      if (history.length === 0) return toTalentDto(cur);

      // Children of changed groups are replaced as whole lists, keeping the ids of kept items.
      for (const g of changedGroups)
        await this.replaceGroup(tx, cur.id, g, input.fields[g] as never);
      if (appsChanged)
        await this.replaceApplications(tx, cur, input.applications as ApplicationIn[], now);
      if (input.consentWithdrawal) {
        await tx.consent.updateMany({
          where: { talentId: cur.id, withdrawnDate: null },
          data: {
            withdrawnDate: dateCol(input.consentWithdrawal.withdrawnDate) as Date,
            withdrawalNote: input.consentWithdrawal.note,
          },
        });
      }
      const changedNames = [
        ...Object.keys(changedScalars),
        ...changedGroups,
        ...(appsChanged ? ['applications'] : []),
      ];
      await tx.talent.update({
        where: { id: cur.id },
        data: {
          ...scalarData(changedScalars),
          ...(consentStatus ? { consentStatus } : {}),
          provenance: this.provenance(cur.provenance, changedNames, 'manual', now),
          version: { increment: 1 },
          updatedAt: now,
          updatedById: actorId,
        },
      });
      await this.writeHistory(tx, cur.id, actorId, now, history);
      await this.audit.record(
        {
          action: 'talent.update',
          actorId,
          subjectType: 'talent',
          subjectId: cur.id,
          meta: {
            fields: [...changedNames, ...(consentStatus ? ['consentStatus'] : [])],
            version: cur.version + 1,
          },
        },
        tx,
      );
      return this.reload(tx, cur.id);
    });
  }

  // ------------------------------------------------------------------ create / merge

  private async insert(
    tx: Tx,
    actorId: string,
    input: CreateTalentIn,
    matched: number,
    origin?: ParseOrigin,
  ): Promise<TalentDto> {
    const now = this.clock.now();
    const t = input.talent;
    const scalars = { ...scalarData(t) } as Prisma.TalentUncheckedCreateInput;
    const given = [
      ...SCALAR_FIELDS.filter((k) => t[k] !== undefined && t[k] !== null && k !== 'ownerId'),
      ...GROUP_FIELDS.filter((g) => (t[g]?.length ?? 0) > 0),
    ];
    const created = await tx.talent.create({
      data: {
        ...scalars,
        fullName: t.fullName,
        ownerId: t.ownerId ?? actorId,
        consentStatus: 'given',
        reviewStatus: 'checked',
        provenance: this.provenance({}, given, 'manual', now, origin, t),
        createdAt: now,
        updatedAt: now,
        createdById: actorId,
        updatedById: actorId,
      },
    });
    for (const g of GROUP_FIELDS)
      if (t[g] !== undefined) await this.replaceGroup(tx, created.id, g, t[g] as never, false);
    await this.addConsent(tx, created.id, actorId, input.consent, now);
    const appIds = await this.addApplications(tx, created.id, input.applications, now, origin);
    await this.writeHistory(tx, created.id, actorId, now, [
      {
        // A talent from a parse item: `approve` (BE-033) or `resolve_manually` (BE-034).
        action: origin ? (origin.approval ? 'approve' : 'resolve_manually') : 'create',
        field: null,
        oldValue: null,
        newValue: origin ? { cvFileId: origin.cvFileId } : null,
      },
    ]);
    await this.audit.record(
      {
        action: 'talent.create',
        actorId,
        subjectType: 'talent',
        subjectId: created.id,
        meta: {
          consentSource: input.consent.source,
          applications: appIds.length,
          keptSeparateFrom: matched,
        },
      },
      tx,
    );
    return this.reload(tx, created.id);
  }

  /**
   * Q-054: only the chosen target changes; every other match stays as it is. Applications and the
   * consent are added; `takeFields` scalars replace the target's values (only when submitted),
   * repeating groups are appended (contacts de-duplicated by value).
   */
  private async merge(
    tx: Tx,
    actorId: string,
    targetId: string,
    input: CreateTalentIn,
    d: DuplicateDecisionIn,
    origin?: ParseOrigin,
  ): Promise<TalentDto> {
    const cur = await this.lockedTalent(tx, targetId);
    if (d.mergeIntoVersion !== undefined && d.mergeIntoVersion !== cur.version)
      throw this.versionConflict(cur);
    const now = this.clock.now();
    const history: HistoryRow[] = [];
    const t = input.talent;
    const old = currentScalars(cur);
    const changed: Partial<TalentScalars> = {};
    const taken: string[] = [];
    for (const k of SCALAR_FIELDS) {
      if (!d.takeFields.includes(k) || t[k] === undefined) continue;
      taken.push(k);
      if (same(t[k], old[k])) continue;
      (changed as Record<string, unknown>)[k] = t[k];
      history.push({
        action: 'merge',
        field: k,
        oldValue: k === 'ownerId' ? await this.userRef(tx, old.ownerId) : (old[k] as Json),
        newValue: k === 'ownerId' ? await this.userRef(tx, t[k] as string) : (t[k] as Json),
      });
    }
    for (const g of GROUP_FIELDS) {
      if (!d.takeFields.includes(g) || !t[g]?.length) continue;
      taken.push(g);
      const existing = (cur[g] as unknown as Record<string, unknown>[]).map((x) =>
        plainGroupItem(g, x),
      );
      let added = (t[g] as unknown as Record<string, unknown>[]).map((x) => plainGroupItem(g, x));
      if (g === 'contacts') {
        added = added.filter(
          (x) => !existing.some((e) => e.type === x.type && e.value === x.value),
        );
        // The target keeps its primary contacts.
        added = added.map((x) =>
          existing.some((e) => e.type === x.type && e.isPrimary) ? { ...x, isPrimary: false } : x,
        );
      }
      added.forEach((x, i) =>
        history.push({
          action: 'merge',
          field: `${g}[${existing.length + i}]`,
          oldValue: null,
          newValue: x as Json,
        }),
      );
      await this.appendGroup(tx, cur.id, g, added, existing.length);
    }
    await this.addConsent(tx, cur.id, actorId, input.consent, now);
    const appIds = await this.addApplications(tx, cur.id, input.applications, now, origin);
    history.unshift({
      action: 'merge',
      field: null,
      oldValue: null,
      newValue: { takeFields: taken, applicationsAdded: appIds.length },
    });
    if (cur.consentStatus !== 'given')
      history.push({
        action: 'merge',
        field: 'consentStatus',
        oldValue: cur.consentStatus,
        newValue: 'given',
      });
    await tx.talent.update({
      where: { id: cur.id },
      data: {
        ...scalarData(changed),
        consentStatus: 'given',
        provenance: this.provenance(cur.provenance, taken, 'merge', now, origin),
        version: { increment: 1 },
        updatedAt: now,
        updatedById: actorId,
      },
    });
    await this.writeHistory(tx, cur.id, actorId, now, history);
    await this.audit.record(
      {
        action: 'talent.merge',
        actorId,
        subjectType: 'talent',
        subjectId: cur.id,
        meta: { fields: taken, applications: appIds.length, version: cur.version + 1 },
      },
      tx,
    );
    return this.reload(tx, cur.id);
  }

  // ------------------------------------------------------------------ references

  /**
   * Codes and ids that must exist: province, channel and status values (a hidden value cannot be
   * chosen anew, BR-015; one that is already set may stay), positions, the owner (not
   * deactivated), and child ids of updateTalent (they must belong to the talent).
   */
  private async checkRefs(
    tx: Tx,
    prefix: string,
    f: TalentFieldsIn,
    appPath: (i: number) => string,
    apps: readonly ApplicationIn[],
    cur: TalentRow | null,
  ): Promise<void> {
    const errors: FieldError[] = [];
    const [provinces, items, positions] = await Promise.all([
      f.provinceCode
        ? tx.province.findMany({ where: { code: f.provinceCode } })
        : Promise.resolve([]),
      tx.valueListItem.findMany(),
      apps.some((a) => a.positionId)
        ? tx.position.findMany({
            where: { id: { in: apps.flatMap((a) => (a.positionId ? [a.positionId] : [])) } },
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);
    const value = (kind: 'status' | 'channel', code: string) =>
      items.find((i) => i.kind === kind && i.code === code);
    const checkValue = (
      path: string,
      kind: 'status' | 'channel',
      code: string,
      before?: string | null,
    ) => {
      const v = value(kind, code);
      if (v === undefined) errors.push({ path, rule: 'unknown_code' });
      else if (v.hidden && code !== before) errors.push({ path, rule: 'value_hidden' });
    };
    if (f.provinceCode && provinces.length === 0)
      errors.push({ path: `${prefix}provinceCode`, rule: 'unknown_code' });
    if (f.sourceChannelCode)
      checkValue(
        `${prefix}sourceChannelCode`,
        'channel',
        f.sourceChannelCode,
        cur?.sourceChannelCode,
      );
    if (f.ownerId !== undefined && f.ownerId !== cur?.ownerId) {
      const owner = await tx.user.findUnique({
        where: { id: f.ownerId },
        select: { status: true },
      });
      if (owner === null) errors.push({ path: `${prefix}ownerId`, rule: 'unknown_user' });
      else if (owner.status === 'deactivated')
        errors.push({ path: `${prefix}ownerId`, rule: 'user_deactivated' });
    }
    apps.forEach((a, i) => {
      const p = appPath(i);
      const before = a.id ? cur?.applications.find((x) => x.id === a.id) : undefined;
      if (a.id && cur !== null && before === undefined)
        errors.push({ path: `${p}.id`, rule: 'unknown_id' });
      if (a.positionId && !positions.some((x) => x.id === a.positionId))
        errors.push({ path: `${p}.positionId`, rule: 'unknown_id' });
      checkValue(
        `${p}.statusCode`,
        'status',
        a.statusCode ?? DEFAULT_STATUS_CODE,
        before?.statusCode,
      );
      if (a.channelCode)
        checkValue(`${p}.channelCode`, 'channel', a.channelCode, before?.channelCode);
    });
    if (cur !== null)
      for (const g of GROUP_FIELDS)
        (f[g] ?? []).forEach((x, i) => {
          if (x.id && !(cur[g] as { id: string }[]).some((y) => y.id === x.id))
            errors.push({ path: `${prefix}${g}[${i}].id`, rule: 'unknown_id' });
        });
    if (errors.length > 0) throw new AppError('VALIDATION_FAILED', { fields: errors });
  }

  // ------------------------------------------------------------------ groups

  /** History rows for a replaced group; null when nothing changed. */
  private groupDiff(
    g: GroupName,
    cur: TalentRow,
    next: Record<string, unknown>[],
    history: HistoryRow[],
  ): true | null {
    const before = cur[g] as unknown as Record<string, unknown>[];
    const rows: HistoryRow[] = [];
    next.forEach((n, i) => {
      const o = n.id ? before.find((b) => b.id === n.id) : undefined;
      const np = plainGroupItem(g, n);
      if (o === undefined) {
        rows.push({ action: 'update', field: `${g}[${i}]`, oldValue: null, newValue: np as Json });
        return;
      }
      const op = plainGroupItem(g, o);
      for (const k of Object.keys(np))
        if (!same(np[k], op[k]))
          rows.push({
            action: 'update',
            field: `${g}[${i}].${k}`,
            oldValue: op[k] as Json,
            newValue: np[k] as Json,
          });
    });
    before.forEach((b, i) => {
      if (!next.some((n) => n.id === b.id))
        rows.push({
          action: 'update',
          field: `${g}[${i}]`,
          oldValue: plainGroupItem(g, b) as Json,
          newValue: null,
        });
    });
    const reordered = !same(
      next.map((n) => n.id ?? null),
      before.filter((b) => next.some((n) => n.id === b.id)).map((b) => b.id),
    );
    if (rows.length === 0 && !reordered) return null;
    history.push(...rows);
    return true;
  }

  private async replaceGroup(
    tx: Tx,
    talentId: string,
    g: GroupName,
    list: TalentGroups[GroupName],
    clear = true,
  ): Promise<void> {
    const delegate = this.groupDelegate(tx, g);
    if (clear) await delegate.deleteMany({ where: { talentId } });
    if (list.length === 0) return;
    await delegate.createMany({
      data: (list as unknown as Record<string, unknown>[]).map((x, i) => ({
        ...(x.id ? { id: x.id } : {}),
        talentId,
        ...this.groupColumns(g, x),
        sortOrder: i,
      })),
    });
  }

  private async appendGroup(
    tx: Tx,
    talentId: string,
    g: GroupName,
    list: Record<string, unknown>[],
    start: number,
  ): Promise<void> {
    if (list.length === 0) return;
    await this.groupDelegate(tx, g).createMany({
      data: list.map((x, i) => ({ talentId, ...this.groupColumns(g, x), sortOrder: start + i })),
    });
  }

  private groupColumns(g: GroupName, x: Record<string, unknown>): Record<string, unknown> {
    const p = plainGroupItem(g, x);
    if (g === 'contacts')
      return {
        type: p.type,
        value: p.value,
        normalizedValue:
          (x.normalizedValue as string | null | undefined) ??
          (p.type === 'email' ? p.value : (x.normalizedValue ?? this.phoneKey(p.value as string))),
        isPrimary: p.isPrimary,
      };
    return p;
  }

  /** Merge appends plain items, which have lost their key: recompute it. */
  private phoneKey(value: string): string | null {
    return /^\+84\d{9}$/.test(value) ? value : null;
  }

  private groupDelegate(
    tx: Tx,
    g: GroupName,
  ): {
    deleteMany(a: { where: { talentId: string } }): Promise<unknown>;
    createMany(a: { data: Record<string, unknown>[] }): Promise<unknown>;
  } {
    const map = {
      contacts: tx.talentContact,
      experiences: tx.talentExperience,
      educations: tx.talentEducation,
      skills: tx.talentSkill,
      items: tx.talentItem,
    };
    return map[g] as never;
  }

  // ------------------------------------------------------------------ applications, consent

  private applicationsDiff(
    cur: TalentRow,
    next: ApplicationIn[],
    history: HistoryRow[],
    now: Date,
  ): boolean {
    const today = todayInVietnam(now);
    const plain = (a: {
      positionId: string | null;
      appliedDate: string;
      channelCode: string | null;
      statusCode: string;
    }) => ({
      positionId: a.positionId,
      appliedDate: a.appliedDate,
      channelCode: a.channelCode,
      statusCode: a.statusCode,
    });
    const before = cur.applications.map((a) => ({
      id: a.id,
      ...plain({ ...a, appliedDate: isoDate(a.appliedDate) }),
    }));
    let changed = false;
    next.forEach((n, i) => {
      const o = n.id ? before.find((b) => b.id === n.id) : undefined;
      const np = plain({
        positionId: n.positionId,
        appliedDate: n.appliedDate ?? o?.appliedDate ?? today,
        channelCode: n.channelCode,
        statusCode: n.statusCode ?? o?.statusCode ?? DEFAULT_STATUS_CODE,
      });
      if (o === undefined) {
        history.push({
          action: 'update',
          field: `applications[${i}]`,
          oldValue: null,
          newValue: np,
        });
        changed = true;
        return;
      }
      const op = plain(o);
      for (const k of Object.keys(np) as (keyof typeof np)[])
        if (np[k] !== op[k]) {
          history.push({
            action: 'update',
            field: `applications[${i}].${k}`,
            oldValue: op[k],
            newValue: np[k],
          });
          changed = true;
        }
    });
    before.forEach((b, i) => {
      if (!next.some((n) => n.id === b.id)) {
        history.push({
          action: 'update',
          field: `applications[${i}]`,
          oldValue: plain(b),
          newValue: null,
        });
        changed = true;
      }
    });
    return changed;
  }

  private async replaceApplications(
    tx: Tx,
    cur: TalentRow,
    next: ApplicationIn[],
    now: Date,
  ): Promise<void> {
    const today = todayInVietnam(now);
    await tx.application.deleteMany({ where: { talentId: cur.id } });
    if (next.length === 0) return;
    await tx.application.createMany({
      data: next.map((n) => {
        const o = n.id ? cur.applications.find((a) => a.id === n.id) : undefined;
        return {
          ...(n.id ? { id: n.id } : {}),
          talentId: cur.id,
          positionId: n.positionId,
          appliedDate: dateCol(n.appliedDate ?? (o ? isoDate(o.appliedDate) : today)) as Date,
          statusCode: n.statusCode ?? o?.statusCode ?? DEFAULT_STATUS_CODE,
          channelCode: n.channelCode,
          cvFileId: o?.cvFileId ?? null,
          createdAt: o?.createdAt ?? now,
          updatedAt: now,
        };
      }),
    });
  }

  private async addApplications(
    tx: Tx,
    talentId: string,
    apps: ApplicationIn[],
    now: Date,
    origin?: ParseOrigin,
  ): Promise<string[]> {
    const today = origin?.uploadDate ?? todayInVietnam(now);
    const ids: string[] = [];
    for (const a of apps) {
      const row = await tx.application.create({
        data: {
          talentId,
          positionId: a.positionId,
          appliedDate: dateCol(a.appliedDate ?? today) as Date,
          statusCode: a.statusCode ?? DEFAULT_STATUS_CODE,
          channelCode: a.channelCode,
          cvFileId: origin?.cvFileId ?? null,
          createdAt: now,
          updatedAt: now,
        },
        select: { id: true },
      });
      ids.push(row.id);
    }
    return ids;
  }

  /** BE-010 consent rules: purpose recruitment, chosen source, granted today unless given. */
  private async addConsent(tx: Tx, talentId: string, actorId: string, c: ConsentIn, now: Date) {
    await tx.consent.create({
      data: {
        talentId,
        source: c.source,
        grantedDate: dateCol(c.grantedDate ?? todayInVietnam(now)) as Date,
        evidenceNote: c.evidenceNote,
        createdAt: now,
        createdById: actorId,
      },
    });
  }

  // ------------------------------------------------------------------ helpers

  private async lockedTalent(tx: Tx, id: string): Promise<TalentRow> {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM talents WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new AppError('NOT_FOUND');
    return tx.talent.findUniqueOrThrow({ where: { id }, include: TALENT_INCLUDE });
  }

  private async reload(tx: Tx, id: string): Promise<TalentDto> {
    return toTalentDto(
      await tx.talent.findUniqueOrThrow({ where: { id }, include: TALENT_INCLUDE }),
    );
  }

  private versionConflict(cur: TalentRow): AppError {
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

  private async userRef(tx: Tx, id: string): Promise<Json> {
    const u = await tx.user.findUnique({ where: { id }, select: { id: true, displayName: true } });
    return u === null ? { id, displayName: '' } : { id: u.id, displayName: u.displayName };
  }

  /**
   * Field → where its value came from (contract Provenance). With an approval, a field whose
   * submitted value equals the draft is `cv_parse` with `approvedBy`; an edited one is `manual`
   * (BE-033 AC2: edited fields marked as edited).
   */
  private provenance(
    prev: unknown,
    fields: readonly string[],
    source: 'manual' | 'merge',
    now: Date,
    origin?: ParseOrigin,
    submitted?: TalentFieldsIn,
  ): Prisma.InputJsonObject {
    const out: Record<string, Prisma.InputJsonValue> = {
      ...((prev ?? {}) as Record<string, Prisma.InputJsonValue>),
    };
    const at = now.toISOString();
    const cvFileId = origin?.cvFileId ?? null;
    const approval = origin?.approval;
    for (const f of fields) {
      if (source === 'manual' && approval && submitted && sameAsDraft(f, submitted, approval.draft))
        out[f] = { source: 'cv_parse', at, cvFileId, approvedBy: approval.by };
      else
        out[f] = {
          source,
          at,
          cvFileId,
          ...(approval && source === 'merge' ? { approvedBy: approval.by } : {}),
        };
    }
    return out;
  }

  private async writeHistory(
    tx: Tx,
    talentId: string,
    actorId: string,
    at: Date,
    rows: HistoryRow[],
  ) {
    if (rows.length === 0) return;
    await tx.talentHistory.createMany({
      data: rows.map((r) => ({
        talentId,
        actorId,
        at,
        action: r.action,
        field: r.field,
        oldValue: r.oldValue === null ? undefined : r.oldValue,
        newValue: r.newValue === null ? undefined : r.newValue,
      })),
    });
  }
}
