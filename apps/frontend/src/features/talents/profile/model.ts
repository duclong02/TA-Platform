// T-028: the talent form's draft and the `updateTalent` patch built from it (BE-010, FE-011).
// Repeating groups get a local key for React; items keep their server `id` when edited, new items
// have none (contract: "Present on existing records; omit to add"). A group that changed is sent
// whole (arrays replace the group); unchanged fields are not sent.
import type { components } from '@tahub/contracts';

type S = components['schemas'];
export type Talent = S['Talent'];
export type TalentPatch = S['TalentPatch'];
export type Contact = S['Contact'];
export type Experience = S['Experience'];
export type Education = S['Education'];
export type Skill = S['Skill'];
export type TalentItem = S['TalentItem'];
export type ApplicationInput = S['ApplicationInput'];
export type Gender = S['Gender'];
export type DatePrecision = S['DatePrecision'];
export type EducationLevel = S['EducationLevel'];
export type SkillCategory = S['SkillCategory'];
export type ItemKind = S['ItemKind'];

export const GENDERS: readonly Gender[] = ['male', 'female', 'unspecified'];
export const DATE_PRECISIONS: readonly DatePrecision[] = ['day', 'month', 'year', 'unknown'];
export const EDUCATION_LEVELS: readonly EducationLevel[] = [
  'THCS',
  'THPT',
  'TRUNG_CAP',
  'CAO_DANG',
  'DAI_HOC',
  'SAU_DAI_HOC',
  'SHORT_COURSE',
  'OTHER',
];
export const SKILL_CATEGORIES: readonly SkillCategory[] = ['hard', 'soft', 'tool', 'language'];
export const ITEM_KINDS: readonly ItemKind[] = ['certificate', 'award'];

/** A repeating-group entry in the form: the record plus a local key. */
export type Keyed<T> = T & { _key: string };

/** Application entry of the form: what `ApplicationInput` takes, plus the read-only CV file. */
export type ApplicationDraft = ApplicationInput & { cvFileId?: string | null };

export type TalentDraft = {
  fullName: string;
  headline: string;
  summary: string;
  birthDate: string;
  birthDatePrecision: DatePrecision | null;
  gender: Gender | null;
  provinceCode: string | null;
  wardDistrictText: string;
  locationText: string;
  selfIntroduction: string;
  sourceChannelCode: string | null;
  ownerId: string | null;
  contacts: Keyed<Contact>[];
  experiences: Keyed<Experience>[];
  educations: Keyed<Education>[];
  skills: Keyed<Skill>[];
  items: Keyed<TalentItem>[];
  applications: Keyed<ApplicationDraft>[];
};

let counter = 0;
export const newKey = () => `k${++counter}`;
const keyed = <T extends object>(list: readonly T[] | undefined): Keyed<T>[] =>
  (list ?? []).map((x) => ({ ...x, _key: newKey() }));

const text = (v: string | null | undefined) => v ?? '';

export function toApplicationDraft(a: Talent['applications'][number]): ApplicationDraft {
  return {
    id: a.id,
    positionId: a.position?.id ?? null,
    appliedDate: a.appliedDate,
    channelCode: a.channelCode ?? null,
    statusCode: a.statusCode,
    cvFileId: a.cvFileId ?? null,
  };
}

export function emptyDraft(): TalentDraft {
  return {
    fullName: '',
    headline: '',
    summary: '',
    birthDate: '',
    birthDatePrecision: null,
    gender: null,
    provinceCode: null,
    wardDistrictText: '',
    locationText: '',
    selfIntroduction: '',
    sourceChannelCode: null,
    ownerId: null,
    contacts: [],
    experiences: [],
    educations: [],
    skills: [],
    items: [],
    applications: [],
  };
}

export function toDraft(t: Talent): TalentDraft {
  return {
    fullName: t.fullName,
    headline: text(t.headline),
    summary: text(t.summary),
    birthDate: text(t.birthDate),
    birthDatePrecision: t.birthDatePrecision ?? null,
    gender: t.gender ?? null,
    provinceCode: t.provinceCode ?? null,
    wardDistrictText: text(t.wardDistrictText),
    locationText: text(t.locationText),
    selfIntroduction: text(t.selfIntroduction),
    sourceChannelCode: t.sourceChannelCode ?? null,
    ownerId: t.owner.id,
    contacts: keyed(t.contacts),
    experiences: keyed(t.experiences),
    educations: keyed(t.educations),
    skills: keyed(t.skills),
    items: keyed(t.items),
    applications: keyed(t.applications.map(toApplicationDraft)),
  };
}

const strip = <T extends object>(list: readonly Keyed<T>[]): T[] =>
  list.map(({ _key, ...rest }) => {
    void _key;
    return rest as unknown as T;
  });

/** Blank text → null (nullable text fields), trimmed. */
const nullable = (v: string) => (v.trim() === '' ? null : v.trim());

function cleanContacts(list: readonly Keyed<Contact>[]): Contact[] {
  return strip(list).map((c) => ({ ...c, value: c.value.trim() }));
}

function cleanExperiences(list: readonly Keyed<Experience>[]): Experience[] {
  return strip(list).map((e) => ({
    ...e,
    company: e.company.trim(),
    title: e.title == null ? e.title : nullable(e.title),
    startMonth: e.startMonth || null,
    endMonth: e.endMonth || null,
    bullets: (e.bullets ?? []).map((b) => b.trim()).filter(Boolean),
  }));
}

function cleanApplications(list: readonly Keyed<ApplicationDraft>[]): ApplicationInput[] {
  return strip(list).map((a) => {
    const { cvFileId, ...input } = a;
    void cvFileId;
    return input;
  });
}

/** Every editable property of the draft in `TalentPatch` shape (without `version`). */
export function draftToInput(d: TalentDraft) {
  return {
    fullName: d.fullName.trim(),
    headline: nullable(d.headline),
    summary: nullable(d.summary),
    birthDate: d.birthDate || null,
    ...(d.birthDatePrecision ? { birthDatePrecision: d.birthDatePrecision } : {}),
    ...(d.gender ? { gender: d.gender } : {}),
    provinceCode: d.provinceCode,
    wardDistrictText: nullable(d.wardDistrictText),
    locationText: nullable(d.locationText),
    selfIntroduction: nullable(d.selfIntroduction),
    sourceChannelCode: d.sourceChannelCode,
    ...(d.ownerId ? { ownerId: d.ownerId } : {}),
    contacts: cleanContacts(d.contacts),
    experiences: cleanExperiences(d.experiences),
    educations: strip(d.educations),
    skills: strip(d.skills),
    items: strip(d.items),
    applications: cleanApplications(d.applications),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The `updateTalent` body: only the properties that differ from the loaded talent. */
export function buildPatch(original: Talent, draft: TalentDraft): TalentPatch | null {
  const before = draftToInput(toDraft(original)) as Record<string, unknown>;
  const after = draftToInput(draft) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (!same(before[key], after[key])) patch[key] = after[key];
  }
  if (Object.keys(patch).length === 0) return null;
  return { version: original.version, ...patch } as TalentPatch;
}
