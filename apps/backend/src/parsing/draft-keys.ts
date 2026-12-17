// BE-035 pre-check for a draft (T-038): the draft's contacts as DuplicateService match keys, so the
// possible duplicates of a draft are found exactly like those of a manual create (same BE-011 keys;
// landline and foreign numbers never match). getParseItem (T-039) and approval (T-044) use it.
import { normalizeEmail, phoneMatchKey } from '../common/normalize/normalize.js';
import { contactKeys, type ContactKey } from '../talents/duplicates.service.js';
import type { TalentDraft } from './cv-parser.js';

export function draftContactKeys(draft: TalentDraft | null | undefined): ContactKey[] {
  return contactKeys(
    (draft?.contacts ?? []).map((c) => ({
      type: c.type,
      normalizedValue: c.type === 'phone' ? phoneMatchKey(c.value) : normalizeEmail(c.value),
    })),
  );
}
