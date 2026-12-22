// T-046 / T-047: parse items for the review queue (INT-007) and the failed list (INT-008):
// the draft of the parser into the talent form, and the approve / resolve request body.
import type { components } from '@tahub/contracts';
import {
  draftToInput,
  emptyDraft,
  newKey,
  type TalentDraft,
} from '@/features/talents/profile/model';
import type { ConsentSource } from '@/features/talents/consent';
import type { DuplicateDecision } from '@/features/talents/duplicates/DuplicatePanel';

type S = components['schemas'];
export type ParseItem = S['ParseItem'];
export type ParseItemSummary = S['ParseItemSummary'];
export type ParseDraft = S['TalentDraft'];
export type ParseItemOutcome = S['ParseItemOutcome'];
export type ApproveBody = S['ApproveParseItemRequest'];

/** FE-021 AC1 / FE-022 AC1: one page of the queue or the failed list (newest first, BE-033). */
export const PARSE_LIST_PAGE_SIZE = 50;

const keyed = <T extends object>(list: readonly T[] | undefined) =>
  (list ?? []).map((x) => ({ ...x, _key: newKey() }));

/** The parser's draft in the talent form (FE-021 AC2); missing fields start empty. */
export function draftFromParse(d: ParseDraft | null | undefined): TalentDraft {
  const base = emptyDraft();
  if (!d) return base;
  return {
    ...base,
    fullName: d.fullName ?? '',
    headline: d.headline ?? '',
    summary: d.summary ?? '',
    birthDate: d.birthDate ?? '',
    birthDatePrecision: d.birthDatePrecision ?? null,
    gender: d.gender ?? null,
    provinceCode: d.provinceCode ?? null,
    wardDistrictText: d.wardDistrictText ?? '',
    locationText: d.locationText ?? '',
    contacts: keyed(d.contacts),
    experiences: keyed(d.experiences),
    educations: keyed(d.educations),
    skills: keyed(d.skills),
    items: keyed(d.items),
  };
}

/**
 * The `approveParseItem` / `resolveParseItemManually` body (same shape): the talent (owner = the
 * caller, so no `ownerId`), the consent, at most one application (the form allows one), the
 * version the TA opened, and the duplicate decision when one was made.
 */
export function submitBody(
  draft: TalentDraft,
  version: number,
  source: ConsentSource,
  evidenceNote: string,
  duplicateDecision?: DuplicateDecision,
): ApproveBody {
  const { applications, ownerId, ...talent } = draftToInput(draft);
  void ownerId;
  const note = evidenceNote.trim();
  return {
    version,
    talent,
    consent: { source, ...(note ? { evidenceNote: note } : {}) },
    ...(applications[0] ? { application: applications[0] } : {}),
    ...(duplicateDecision ? { duplicateDecision } : {}),
  };
}

/** FE-021 AC4: N when OCR read only pages 1..N of a longer scan, else null. */
export function partialPages(item: Pick<ParseItem, 'pagesRead' | 'totalPages'>): number | null {
  const { pagesRead, totalPages } = item;
  if (pagesRead === null || totalPages === null || pagesRead < 1 || pagesRead >= totalPages) {
    return null;
  }
  return pagesRead;
}
