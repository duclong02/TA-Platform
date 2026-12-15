'use client';
// T-029 / FE-012 AC1-AC2, INT-005: create a talent by hand. The same form as the profile
// (FE-011), starting empty, plus the consent of BE-010 (source pre-set to "Job portal", Q-036).
// `createTalent` (INT-005.1); a phone/email match → 409 DUPLICATE_DECISION_REQUIRED (INT-005.1d):
// the duplicate panel lists every match before anything is saved, and the decision is sent with
// the same data (INT-005.2). After 201 the new (or merged) talent opens. The owner is the caller
// (Q-034), so no owner picker and no `listUsers` here (TC-134).
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import type { components } from '@tahub/contracts';
import { useTerms, useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, type Sleep } from '@/shell/api/useApiQuery';
import { TALENT_VIEW_PATH, buildHref } from '@/shell/routes';
import { ErrorState, ServiceUnavailableBanner } from '@/states';
import { useFormCatalogues } from '@/features/pickers/catalogues';
import {
  DuplicatePanel,
  isMergeTargetError,
  type DuplicateDecision,
  type DuplicateMatch,
  type TakeFieldChoice,
} from '../duplicates/DuplicatePanel';
import { TextArea } from '../profile/Fields';
import { TalentForm } from '../profile/TalentForm';
import { draftToInput, emptyDraft, type TalentDraft } from '../profile/model';

type ConsentSource = components['schemas']['ConsentSource'];

export const CONSENT_SOURCES: readonly ConsentSource[] = ['job_portal', 'email', 'form', 'other'];

/** Top-level scalar fields a merge may take (repeating groups are appended by the backend). */
const TAKEABLE = [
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

/** The `createTalent` body from the form (owner = caller, so no `ownerId`). */
export function createBody(draft: TalentDraft, source: ConsentSource, evidenceNote: string) {
  const { applications, ownerId, ...talent } = draftToInput(draft);
  void ownerId;
  return {
    talent,
    consent: { source, ...(evidenceNote.trim() ? { evidenceNote: evidenceNote.trim() } : {}) },
    ...(applications.length > 0 ? { applications } : {}),
  };
}

type Duplicates = { matches: DuplicateMatch[]; failure?: ApiFailure };

function matchesOf(failure: ApiFailure): DuplicateMatch[] | null {
  if (failure.kind !== 'http' || failure.body?.code !== 'DUPLICATE_DECISION_REQUIRED') return null;
  const details = failure.body.details as { matches?: DuplicateMatch[] } | undefined;
  return details?.matches?.length ? details.matches : null;
}

export function CreateTalentView({
  sleep,
  onCreated,
}: {
  sleep?: Sleep;
  /** After 201; defaults to opening the talent's page. */
  onCreated?: (talentId: string) => void;
} = {}) {
  const t = useTranslations('createTalent');
  const tp = useTranslations('talentProfile');
  const terms = useTerms();
  const router = useRouter();
  const sourceId = useId();
  // INT-010.0: the form opens, so its value lists and provinces load (once per app session).
  useFormCatalogues();
  const [draft, setDraft] = useState<TalentDraft>(emptyDraft);
  const [source, setSource] = useState<ConsentSource>('job_portal');
  const [evidenceNote, setEvidenceNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [failure, setFailure] = useState<ApiFailure>();
  const [duplicates, setDuplicates] = useState<Duplicates>();

  async function send(duplicateDecision?: DuplicateDecision) {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    const body = {
      ...createBody(draft, source, evidenceNote),
      ...(duplicateDecision ? { duplicateDecision } : {}),
    };
    const outcome = await loadWithOneRetry(() => apiClient().POST('/talents', { body }), {
      sleep,
      onUnavailable: () => setUnavailable(true),
    });
    setUnavailable(false);
    setBusy(false);
    if (outcome.ok) {
      const id = outcome.data.id;
      if (onCreated) onCreated(id);
      else router.replace(buildHref(TALENT_VIEW_PATH, { id }));
      return;
    }
    const matches = matchesOf(outcome.failure);
    if (matches) {
      // INT-005.1d (or the match set changed since the panel was shown): list every match.
      setDuplicates({ matches });
    } else if (duplicates && isMergeTargetError(outcome.failure)) {
      setDuplicates({ ...duplicates, failure: outcome.failure });
    } else {
      setFailure(outcome.failure);
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void send();
  }

  // A decision is for the data that was checked: editing the form asks for a new check.
  function change(next: TalentDraft) {
    setDraft(next);
    setDuplicates(undefined);
  }

  const input = draftToInput(draft) as Record<string, unknown>;
  const takeFieldChoices: TakeFieldChoice[] = TAKEABLE.filter(
    ([name]) => input[name] !== null && input[name] !== undefined && input[name] !== '',
  ).map(([name, key]) => ({
    name,
    label: key === 'province' ? t('province') : tp(key),
  }));

  return (
    <section aria-labelledby="create-title" className="talent-profile">
      <h1 id="create-title">{t('title', terms)}</h1>
      <form className="profile-form" data-testid="talent-form" onSubmit={submit}>
        <TalentForm
          draft={draft}
          onChange={change}
          disabled={busy}
          sleep={sleep}
          beforeApplications={
            <section
              aria-labelledby="consent-title"
              className="profile-group"
              data-testid="section-consent"
            >
              <h2 id="consent-title">{tp('consent')}</h2>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor={sourceId}>{t('consentSource')}</label>
                  <select
                    id={sourceId}
                    data-testid="consent-source"
                    value={source}
                    onChange={(e) => {
                      setSource(e.target.value as ConsentSource);
                      setDuplicates(undefined);
                    }}
                  >
                    {CONSENT_SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {tp(`consentSources.${s}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <TextArea
                  label={t('evidenceNote')}
                  testId="consent-evidence-note"
                  value={evidenceNote}
                  maxLength={1000}
                  rows={2}
                  onChange={(v) => {
                    setEvidenceNote(v);
                    setDuplicates(undefined);
                  }}
                />
              </div>
            </section>
          }
        />
        {duplicates && (
          <DuplicatePanel
            matches={duplicates.matches}
            takeFieldChoices={takeFieldChoices}
            busy={busy}
            failure={duplicates.failure}
            onDecide={(d) => void send(d)}
          />
        )}
        <div className="save-bar" aria-live="polite">
          {unavailable && <ServiceUnavailableBanner />}
          {failure && <ErrorState failure={failure} />}
          {duplicates && <p className="hint">{t('decideFirst')}</p>}
          <div className="form-actions">
            <button
              type="submit"
              className="button-primary"
              data-testid="talent-save"
              disabled={busy || Boolean(duplicates)}
            >
              {busy ? tp('saving') : t('save', terms)}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
