// Talent read model (T-024): database rows -> contract `Talent`, `TalentSummary`, `HistoryEntry`.
// Optional enum fields the contract does not allow as null (birthDatePrecision, gender, ...) are
// left out when unset.
import type { components } from '@tahub/contracts';
import type { Prisma } from '../generated/prisma/client.js';

export type TalentDto = components['schemas']['Talent'];
export type TalentSummaryDto = components['schemas']['TalentSummary'];
export type HistoryEntryDto = components['schemas']['HistoryEntry'];
export type UserRefDto = components['schemas']['UserRef'];

/** Everything getTalent returns, in one query. */
export const TALENT_INCLUDE = {
  owner: { select: { id: true, displayName: true } },
  updatedBy: { select: { id: true, displayName: true } },
  contacts: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] },
  experiences: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  educations: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  skills: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  items: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  consents: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  applications: {
    orderBy: [{ appliedDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    include: { position: true },
  },
} satisfies Prisma.TalentInclude;

export type TalentRow = Prisma.TalentGetPayload<{ include: typeof TALENT_INCLUDE }>;

/** `YYYY-MM-DD` of a DATE column (Prisma gives midnight UTC). */
export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
const isoDateOrNull = (d: Date | null): string | null => (d === null ? null : isoDate(d));

function defined<T extends Record<string, unknown>>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}

export function toTalentDto(t: TalentRow): TalentDto {
  return defined({
    id: t.id,
    version: t.version,
    fullName: t.fullName,
    headline: t.headline,
    summary: t.summary,
    birthDate: isoDateOrNull(t.birthDate),
    birthDatePrecision: t.birthDatePrecision ?? undefined,
    gender: t.gender ?? undefined,
    provinceCode: t.provinceCode,
    wardDistrictText: t.wardDistrictText,
    locationText: t.locationText,
    selfIntroduction: t.selfIntroduction,
    sourceChannelCode: t.sourceChannelCode,
    ownerId: t.ownerId,
    owner: { id: t.owner.id, displayName: t.owner.displayName },
    reviewStatus: t.reviewStatus,
    consentStatus: t.consentStatus,
    contacts: t.contacts.map((c) => ({
      id: c.id,
      type: c.type,
      value: c.value,
      isPrimary: c.isPrimary,
    })),
    experiences: t.experiences.map((e) =>
      defined({
        id: e.id,
        company: e.company,
        title: e.title,
        startMonth: e.startMonth,
        endMonth: e.endMonth,
        datePrecision: e.datePrecision ?? undefined,
        isCurrent: e.isCurrent,
        bullets: e.bullets,
      }),
    ),
    educations: t.educations.map((e) =>
      defined({
        id: e.id,
        level: e.level ?? undefined,
        school: e.school,
        major: e.major,
        startMonth: e.startMonth,
        endMonth: e.endMonth,
      }),
    ),
    skills: t.skills.map((s) =>
      defined({
        id: s.id,
        rawText: s.rawText,
        canonicalName: s.canonicalName,
        category: s.category ?? undefined,
        level: s.level,
      }),
    ),
    items: t.items.map((i) => ({
      id: i.id,
      kind: i.kind,
      name: i.name,
      issuer: i.issuer,
      year: i.year,
    })),
    consents: t.consents.map((c) => ({
      id: c.id,
      purpose: 'recruitment' as const,
      source: c.source,
      grantedDate: isoDateOrNull(c.grantedDate),
      withdrawnDate: isoDateOrNull(c.withdrawnDate),
      evidenceNote: c.evidenceNote,
    })),
    applications: t.applications.map((a) => ({
      id: a.id,
      position:
        a.position === null
          ? null
          : {
              id: a.position.id,
              levelCode: a.position.levelCode,
              departmentCode: a.position.departmentCode,
              title: a.position.title,
              version: a.position.version,
            },
      appliedDate: isoDate(a.appliedDate),
      channelCode: a.channelCode,
      statusCode: a.statusCode,
      cvFileId: a.cvFileId,
    })),
    provenance: (t.provenance ?? {}) as TalentDto['provenance'],
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    updatedBy:
      t.updatedBy === null
        ? undefined
        : { id: t.updatedBy.id, displayName: t.updatedBy.displayName },
  }) as TalentDto;
}
