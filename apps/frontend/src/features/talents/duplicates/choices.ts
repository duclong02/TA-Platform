// Shared by every screen that shows the duplicate panel (create talent, review, manual entry):
// which fields a merge may take, the matches of a 409 DUPLICATE_DECISION_REQUIRED, and who won a
// 409 VERSION_CONFLICT.
import type { ApiFailure } from '@/shell/api/failure';
import type { DuplicateMatch, TakeFieldChoice } from './DuplicatePanel';

/** Top-level scalar fields a merge may take (repeating groups are appended by the backend). */
export const TAKEABLE = [
  ['fullName', 'fullName'],
  ['headline', 'headline'],
  ['summary', 'summary'],
  ['birthDate', 'birthDate'],
  ['gender', 'gender'],
  ['provinceCode', 'province'],
  ['wardDistrictText', 'wardDistrict'],
  ['locationText', 'location'],
  ['selfIntroduction', 'selfIntroduction'],
  ['sourceChannelCode', 'sourceChannel'],
] as const;

export type TakeableLabelKey = (typeof TAKEABLE)[number][1];

/** The fields of `input` that have a value, labelled for the panel. */
export function takeFieldChoices(
  input: Record<string, unknown>,
  label: (key: TakeableLabelKey) => string,
): TakeFieldChoice[] {
  return TAKEABLE.filter(
    ([name]) => input[name] !== null && input[name] !== undefined && input[name] !== '',
  ).map(([name, key]) => ({ name, label: label(key) }));
}

/** The matches listed by a 409 DUPLICATE_DECISION_REQUIRED, or null for any other failure. */
export function matchesOf(failure: ApiFailure): DuplicateMatch[] | null {
  if (failure.kind !== 'http' || failure.body?.code !== 'DUPLICATE_DECISION_REQUIRED') return null;
  const details = failure.body.details as { matches?: DuplicateMatch[] } | undefined;
  return details?.matches?.length ? details.matches : null;
}

/** Who changed the record first, from a 409 VERSION_CONFLICT (`details.current.updatedBy`). */
export function conflictBy(failure: ApiFailure): { conflict: boolean; by: string | null } {
  if (failure.kind !== 'http' || failure.body?.code !== 'VERSION_CONFLICT') {
    return { conflict: false, by: null };
  }
  const details = failure.body.details as
    { current?: { updatedBy?: { displayName?: string } } } | undefined;
  return { conflict: true, by: details?.current?.updatedBy?.displayName ?? null };
}
