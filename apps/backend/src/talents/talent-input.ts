// T-025 request parsing for createTalent / updateTalent (contract TalentInput, TalentPatch,
// ConsentInput, ApplicationInput, DuplicateDecision). Shapes and formats only; codes that must
// exist in the database (province, channel, status, position, owner) are checked by the service.
// Every failure is a field error (`VALIDATION_FAILED`), never an echo of the input.
import { normalizeEmail, normalizePhoneVN } from '../common/normalize/normalize.js';
import { Checker, integer, isObject, oneOf } from '../common/validation.js';

export const GENDERS = ['male', 'female', 'unspecified'] as const;
export const DATE_PRECISIONS = ['day', 'month', 'year', 'unknown'] as const;
export const EDUCATION_LEVELS = [
  'THCS',
  'THPT',
  'TRUNG_CAP',
  'CAO_DANG',
  'DAI_HOC',
  'SAU_DAI_HOC',
  'SHORT_COURSE',
  'OTHER',
] as const;
export const SKILL_CATEGORIES = ['hard', 'soft', 'tool', 'language'] as const;
export const ITEM_KINDS = ['certificate', 'award'] as const;
export const CONSENT_SOURCES = ['job_portal', 'email', 'form', 'other'] as const;

export type DatePrecision = (typeof DATE_PRECISIONS)[number];

export interface ContactIn {
  id?: string;
  type: 'phone' | 'email';
  value: string;
  normalizedValue: string | null;
  isPrimary: boolean;
}
export interface ExperienceIn {
  id?: string;
  company: string;
  title: string | null;
  startMonth: string | null;
  endMonth: string | null;
  datePrecision: DatePrecision | null;
  isCurrent: boolean;
  bullets: string[];
}
export interface EducationIn {
  id?: string;
  level: (typeof EDUCATION_LEVELS)[number] | null;
  school: string | null;
  major: string | null;
  startMonth: string | null;
  endMonth: string | null;
}
export interface SkillIn {
  id?: string;
  rawText: string;
  canonicalName: string | null;
  category: (typeof SKILL_CATEGORIES)[number] | null;
  level: string | null;
}
export interface ItemIn {
  id?: string;
  kind: (typeof ITEM_KINDS)[number];
  name: string;
  issuer: string | null;
  year: number | null;
}
export interface ApplicationIn {
  id?: string;
  positionId: string | null;
  /** Undefined = the default (today, Asia/Ho_Chi_Minh). */
  appliedDate?: string;
  channelCode: string | null;
  /** Undefined = the default status NEW. */
  statusCode?: string;
}

/** Scalar talent fields (TalentInput minus the repeating groups). */
export interface TalentScalars {
  fullName: string;
  headline: string | null;
  summary: string | null;
  birthDate: string | null;
  birthDatePrecision: DatePrecision | null;
  gender: (typeof GENDERS)[number] | null;
  provinceCode: string | null;
  wardDistrictText: string | null;
  locationText: string | null;
  selfIntroduction: string | null;
  sourceChannelCode: string | null;
  ownerId: string;
}
export interface TalentGroups {
  contacts: ContactIn[];
  experiences: ExperienceIn[];
  educations: EducationIn[];
  skills: SkillIn[];
  items: ItemIn[];
}
/** Only the properties present in the request. */
export type TalentFieldsIn = Partial<TalentScalars> & Partial<TalentGroups>;

export const SCALAR_FIELDS = [
  'fullName',
  'headline',
  'summary',
  'birthDate',
  'birthDatePrecision',
  'gender',
  'provinceCode',
  'wardDistrictText',
  'locationText',
  'selfIntroduction',
  'sourceChannelCode',
  'ownerId',
] as const satisfies readonly (keyof TalentScalars)[];
export const GROUP_FIELDS = [
  'contacts',
  'experiences',
  'educations',
  'skills',
  'items',
] as const satisfies readonly (keyof TalentGroups)[];
/** Top-level TalentInput property names (DuplicateDecision.takeFields). */
export const TALENT_INPUT_FIELDS: readonly string[] = [...SCALAR_FIELDS, ...GROUP_FIELDS];

export interface ConsentIn {
  source: (typeof CONSENT_SOURCES)[number];
  grantedDate?: string;
  evidenceNote: string | null;
}
export interface WithdrawalIn {
  withdrawnDate: string;
  note: string | null;
}
export interface DuplicateDecisionIn {
  decision: 'MERGE' | 'KEEP_SEPARATE';
  acknowledgedMatchIds: string[];
  mergeIntoTalentId?: string;
  mergeIntoVersion?: number;
  takeFields: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// eslint-disable-next-line no-control-regex
const CONTROL_ONE_LINE = /[\u0000-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const CONTROL_MULTI_LINE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** A `YYYY-MM-DD` that is a real calendar date. */
export function isCalendarDate(s: string): boolean {
  const m = DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === s;
}

/**
 * Optional text: undefined (absent), null (null or blank) or NFC, trimmed text of at most `max`
 * characters. `multiLine` allows line breaks and tabs (summary, self-introduction, bullets).
 */
function optText(
  c: Checker,
  path: string,
  v: unknown,
  max: number,
  multiLine = false,
): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string') return void c.fail(path, 'string');
  let t = v.normalize('NFC').trim();
  if (multiLine) t = t.replace(/\r\n?/g, '\n');
  if ((multiLine ? CONTROL_MULTI_LINE : CONTROL_ONE_LINE).test(t))
    return void c.fail(path, 'control_characters');
  if (t === '') return null;
  if ([...t].length > max) return void c.fail(path, 'too_long');
  return t;
}

function reqText(c: Checker, path: string, v: unknown, max: number): string | undefined {
  const t = optText(c, path, v, max);
  if (t === null || (t === undefined && !c.errors.some((e) => e.path === path)))
    return void c.fail(path, 'required');
  return t ?? undefined;
}

function optEnum<T extends string>(
  c: Checker,
  path: string,
  v: unknown,
  allowed: readonly T[],
): T | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  return oneOf(c, path, v, allowed);
}

function optMonth(c: Checker, path: string, v: unknown): string | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'string' || !MONTH.test(v)) return void c.fail(path, 'month');
  return v;
}

export function optDate(c: Checker, path: string, v: unknown): string | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'string' || !isCalendarDate(v)) return void c.fail(path, 'date');
  return v;
}

function optUuid(c: Checker, path: string, v: unknown): string | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'string' || !UUID.test(v)) return void c.fail(path, 'uuid');
  return v.toLowerCase();
}

function optBool(c: Checker, path: string, v: unknown): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') return void c.fail(path, 'boolean');
  return v;
}

/** Code fields (province, channel, status): undefined, null or a short string. */
function optCode(c: Checker, path: string, v: unknown): string | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'string' || v.length === 0 || v.length > 40) return void c.fail(path, 'code');
  return v;
}

function only(c: Checker, path: string, o: Record<string, unknown>, keys: readonly string[]): void {
  for (const k of Object.keys(o)) if (!keys.includes(k)) c.fail(`${path}.${k}`, 'unknown_field');
}

function list<T>(
  c: Checker,
  path: string,
  v: unknown,
  max: number,
  each: (o: Record<string, unknown>, p: string) => T | undefined,
): T[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) return void c.fail(path, 'array');
  if (v.length > max) return void c.fail(path, 'max_items');
  const out: T[] = [];
  v.forEach((x: unknown, i: number) => {
    const p = `${path}[${i}]`;
    if (!isObject(x)) return c.fail(p, 'object');
    const r = each(x, p);
    if (r !== undefined) out.push(r);
  });
  return out;
}

function withId<T extends object>(c: Checker, p: string, o: Record<string, unknown>, r: T) {
  const id = optUuid(c, `${p}.id`, o.id);
  return id ? { id, ...r } : r;
}

function contacts(c: Checker, path: string, v: unknown): ContactIn[] | undefined {
  const out = list(c, path, v, 20, (o, p) => {
    only(c, p, o, ['id', 'type', 'value', 'isPrimary']);
    const type = oneOf(c, `${p}.type`, o.type, ['phone', 'email'] as const);
    const isPrimary = optBool(c, `${p}.isPrimary`, o.isPrimary) ?? false;
    if (typeof o.value !== 'string') {
      c.fail(`${p}.value`, o.value === undefined ? 'required' : 'string');
      return undefined;
    }
    if (o.value.length > 254) return void c.fail(`${p}.value`, 'too_long');
    if (type === undefined) return undefined;
    if (type === 'email') {
      const e = normalizeEmail(o.value);
      if (e === null) return void c.fail(`${p}.value`, 'email_invalid');
      return withId(c, p, o, { type, value: e, normalizedValue: e, isPrimary });
    }
    const r = normalizePhoneVN(o.value);
    if (!r.ok) return void c.fail(`${p}.value`, 'phone_invalid');
    return withId(c, p, o, { type, value: r.value, normalizedValue: r.matchKey, isPrimary });
  });
  if (out === undefined) return undefined;
  const seen = new Set<string>();
  out.forEach((x, i) => {
    const k = `${x.type}:${x.value}`;
    if (seen.has(k)) c.fail(`${path}[${i}].value`, 'duplicate');
    seen.add(k);
  });
  for (const type of ['phone', 'email'] as const)
    if (out.filter((x) => x.type === type && x.isPrimary).length > 1)
      c.fail(path, `primary_${type}_multiple`);
  return out;
}

function experiences(c: Checker, path: string, v: unknown): ExperienceIn[] | undefined {
  return list(c, path, v, 50, (o, p) => {
    only(c, p, o, [
      'id',
      'company',
      'title',
      'startMonth',
      'endMonth',
      'datePrecision',
      'isCurrent',
      'bullets',
    ]);
    const company = reqText(c, `${p}.company`, o.company, 200);
    const bullets: string[] = [];
    if (o.bullets !== undefined) {
      if (!Array.isArray(o.bullets)) c.fail(`${p}.bullets`, 'array');
      else if (o.bullets.length > 50) c.fail(`${p}.bullets`, 'max_items');
      else
        o.bullets.forEach((x: unknown, i: number) => {
          if (x === null) return c.fail(`${p}.bullets[${i}]`, 'string');
          const t = optText(c, `${p}.bullets[${i}]`, x, 1000, true);
          if (t) bullets.push(t);
        });
    }
    const r = {
      company: company as string,
      title: optText(c, `${p}.title`, o.title, 200) ?? null,
      startMonth: optMonth(c, `${p}.startMonth`, o.startMonth) ?? null,
      endMonth: optMonth(c, `${p}.endMonth`, o.endMonth) ?? null,
      datePrecision: optEnum(c, `${p}.datePrecision`, o.datePrecision, DATE_PRECISIONS) ?? null,
      isCurrent: optBool(c, `${p}.isCurrent`, o.isCurrent) ?? false,
      bullets,
    };
    return company === undefined ? undefined : withId(c, p, o, r);
  });
}

function educations(c: Checker, path: string, v: unknown): EducationIn[] | undefined {
  return list(c, path, v, 20, (o, p) => {
    only(c, p, o, ['id', 'level', 'school', 'major', 'startMonth', 'endMonth']);
    return withId(c, p, o, {
      level: optEnum(c, `${p}.level`, o.level, EDUCATION_LEVELS) ?? null,
      school: optText(c, `${p}.school`, o.school, 200) ?? null,
      major: optText(c, `${p}.major`, o.major, 200) ?? null,
      startMonth: optMonth(c, `${p}.startMonth`, o.startMonth) ?? null,
      endMonth: optMonth(c, `${p}.endMonth`, o.endMonth) ?? null,
    });
  });
}

function skills(c: Checker, path: string, v: unknown): SkillIn[] | undefined {
  return list(c, path, v, 200, (o, p) => {
    only(c, p, o, ['id', 'rawText', 'canonicalName', 'category', 'level']);
    const rawText = reqText(c, `${p}.rawText`, o.rawText, 200);
    const r = {
      rawText: rawText as string,
      canonicalName: optText(c, `${p}.canonicalName`, o.canonicalName, 200) ?? null,
      category: optEnum(c, `${p}.category`, o.category, SKILL_CATEGORIES) ?? null,
      level: optText(c, `${p}.level`, o.level, 100) ?? null,
    };
    return rawText === undefined ? undefined : withId(c, p, o, r);
  });
}

function items(c: Checker, path: string, v: unknown): ItemIn[] | undefined {
  return list(c, path, v, 100, (o, p) => {
    only(c, p, o, ['id', 'kind', 'name', 'issuer', 'year']);
    const kind = oneOf(c, `${p}.kind`, o.kind, ITEM_KINDS);
    const name = reqText(c, `${p}.name`, o.name, 300);
    const year =
      o.year === undefined || o.year === null
        ? null
        : (integer(c, `${p}.year`, o.year, { min: 1950, max: 2100 }) ?? null);
    if (kind === undefined || name === undefined) return undefined;
    return withId(c, p, o, {
      kind,
      name,
      issuer: optText(c, `${p}.issuer`, o.issuer, 200) ?? null,
      year,
    });
  });
}

/**
 * TalentInput / TalentPatch fields at `prefix` (`talent.` for createTalent, `` for updateTalent).
 * Returns only the properties present; `fullName` is required when `requireName`.
 */
export function talentFields(
  c: Checker,
  prefix: string,
  o: Record<string, unknown>,
  requireName: boolean,
): TalentFieldsIn {
  const p = (k: string) => `${prefix}${k}`;
  const out: TalentFieldsIn = {};
  if (o.fullName !== undefined || requireName) {
    const n = reqText(c, p('fullName'), o.fullName, 200);
    if (n !== undefined) out.fullName = n.replace(/\s+/g, ' ');
  }
  const set = <K extends keyof TalentFieldsIn>(k: K, v: TalentFieldsIn[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set('headline', optText(c, p('headline'), o.headline, 300));
  set('summary', optText(c, p('summary'), o.summary, 5000, true));
  set('birthDate', optDate(c, p('birthDate'), o.birthDate));
  set(
    'birthDatePrecision',
    optEnum(c, p('birthDatePrecision'), o.birthDatePrecision, DATE_PRECISIONS),
  );
  set('gender', optEnum(c, p('gender'), o.gender, GENDERS));
  set('provinceCode', optCode(c, p('provinceCode'), o.provinceCode));
  set('wardDistrictText', optText(c, p('wardDistrictText'), o.wardDistrictText, 300));
  set('locationText', optText(c, p('locationText'), o.locationText, 500));
  set('selfIntroduction', optText(c, p('selfIntroduction'), o.selfIntroduction, 5000, true));
  set('sourceChannelCode', optCode(c, p('sourceChannelCode'), o.sourceChannelCode));
  if (o.ownerId !== undefined) {
    if (o.ownerId === null) c.fail(p('ownerId'), 'uuid');
    else set('ownerId', optUuid(c, p('ownerId'), o.ownerId) ?? undefined);
  }
  set('contacts', contacts(c, p('contacts'), o.contacts));
  set('experiences', experiences(c, p('experiences'), o.experiences));
  set('educations', educations(c, p('educations'), o.educations));
  set('skills', skills(c, p('skills'), o.skills));
  set('items', items(c, p('items'), o.items));
  // "With precision month/year, use the 1st day/month" (contract TalentInput.birthDate).
  if (typeof out.birthDate === 'string' && out.birthDatePrecision) {
    const [, mm, dd] = out.birthDate.split('-');
    if (
      (out.birthDatePrecision === 'month' && dd !== '01') ||
      (out.birthDatePrecision === 'year' && (mm !== '01' || dd !== '01'))
    )
      c.fail(p('birthDate'), 'precision_mismatch');
  }
  return out;
}

export function applications(
  c: Checker,
  path: string,
  v: unknown,
  max: number,
): ApplicationIn[] | undefined {
  return list(c, path, v, max, (o, p) => applicationFields(c, p, o));
}

function applicationFields(c: Checker, p: string, o: Record<string, unknown>): ApplicationIn {
  only(c, p, o, ['id', 'positionId', 'appliedDate', 'channelCode', 'statusCode']);
  const r: ApplicationIn = {
    positionId: optUuid(c, `${p}.positionId`, o.positionId) ?? null,
    channelCode: optCode(c, `${p}.channelCode`, o.channelCode) ?? null,
  };
  const applied = optDate(c, `${p}.appliedDate`, o.appliedDate);
  if (o.appliedDate === null) c.fail(`${p}.appliedDate`, 'date');
  if (applied) r.appliedDate = applied;
  if (o.statusCode !== undefined) {
    const s = optCode(c, `${p}.statusCode`, o.statusCode);
    if (o.statusCode === null) c.fail(`${p}.statusCode`, 'code');
    if (s) r.statusCode = s;
  }
  return withId(c, p, o, r);
}

/** One ApplicationInput (approval / manual resolution, T-044/T-045); absent → undefined. */
export function applicationInput(c: Checker, path: string, v: unknown): ApplicationIn | undefined {
  if (v === undefined) return undefined;
  if (!isObject(v)) return void c.fail(path, 'object');
  return applicationFields(c, path, v);
}

export function consentInput(c: Checker, path: string, v: unknown): ConsentIn | undefined {
  if (v === undefined) return void c.fail(path, 'required');
  if (!isObject(v)) return void c.fail(path, 'object');
  only(c, path, v, ['source', 'grantedDate', 'evidenceNote']);
  const source = oneOf(c, `${path}.source`, v.source, CONSENT_SOURCES);
  const grantedDate = optDate(c, `${path}.grantedDate`, v.grantedDate);
  if (v.grantedDate === null) c.fail(`${path}.grantedDate`, 'date');
  const evidenceNote = optText(c, `${path}.evidenceNote`, v.evidenceNote, 1000, true) ?? null;
  if (source === undefined) return undefined;
  return { source, ...(grantedDate ? { grantedDate } : {}), evidenceNote };
}

export function withdrawalInput(c: Checker, path: string, v: unknown): WithdrawalIn | undefined {
  if (v === undefined) return undefined;
  if (!isObject(v)) return void c.fail(path, 'object');
  only(c, path, v, ['withdrawnDate', 'note']);
  const withdrawnDate = optDate(c, `${path}.withdrawnDate`, v.withdrawnDate);
  if (v.withdrawnDate === undefined || v.withdrawnDate === null)
    c.fail(`${path}.withdrawnDate`, 'required');
  const note = optText(c, `${path}.note`, v.note, 1000, true) ?? null;
  return withdrawnDate ? { withdrawnDate, note } : undefined;
}

export function duplicateDecisionInput(
  c: Checker,
  path: string,
  v: unknown,
): DuplicateDecisionIn | undefined {
  if (v === undefined) return undefined;
  if (!isObject(v)) return void c.fail(path, 'object');
  only(c, path, v, [
    'decision',
    'acknowledgedMatchIds',
    'mergeIntoTalentId',
    'mergeIntoVersion',
    'takeFields',
  ]);
  const decision = oneOf(c, `${path}.decision`, v.decision, ['MERGE', 'KEEP_SEPARATE'] as const);
  const ack: string[] = [];
  if (!Array.isArray(v.acknowledgedMatchIds))
    c.fail(
      `${path}.acknowledgedMatchIds`,
      v.acknowledgedMatchIds === undefined ? 'required' : 'array',
    );
  else if (v.acknowledgedMatchIds.length === 0) c.fail(`${path}.acknowledgedMatchIds`, 'min_items');
  else
    v.acknowledgedMatchIds.forEach((x: unknown, i: number) => {
      const id = optUuid(c, `${path}.acknowledgedMatchIds[${i}]`, x);
      if (id) ack.push(id);
      else if (x === null) c.fail(`${path}.acknowledgedMatchIds[${i}]`, 'uuid');
    });
  const target = optUuid(c, `${path}.mergeIntoTalentId`, v.mergeIntoTalentId);
  if (v.mergeIntoTalentId === null) c.fail(`${path}.mergeIntoTalentId`, 'uuid');
  const version =
    v.mergeIntoVersion === undefined
      ? undefined
      : integer(c, `${path}.mergeIntoVersion`, v.mergeIntoVersion, { min: 1 });
  const takeFields: string[] = [];
  if (v.takeFields !== undefined) {
    if (!Array.isArray(v.takeFields)) c.fail(`${path}.takeFields`, 'array');
    else
      v.takeFields.forEach((f: unknown, i: number) => {
        if (typeof f !== 'string' || !TALENT_INPUT_FIELDS.includes(f))
          c.fail(`${path}.takeFields[${i}]`, 'unknown_field');
        else if (!takeFields.includes(f)) takeFields.push(f);
      });
  }
  if (decision === undefined) return undefined;
  return {
    decision,
    acknowledgedMatchIds: ack,
    ...(target ? { mergeIntoTalentId: target } : {}),
    ...(version === undefined ? {} : { mergeIntoVersion: version }),
    takeFields,
  };
}
