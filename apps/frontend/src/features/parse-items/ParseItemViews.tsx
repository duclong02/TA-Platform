'use client';
// T-046 / FE-021 AC2-AC4, INT-007.2-.4 (2b, 4d, 4v): one parsed draft. getParseItem, then
// getCvFileLink for the preview next to the editable fields and the consent; Approve and Back.
// T-047 / FE-022 AC2-AC5, INT-008.2-.3 (3d, 3v): one FAILED item. getParseItem (reasons, file id),
// then getCvFileLink ("file cannot be previewed" when not previewable) next to an EMPTY talent
// form (Q-020); Save resolves it. No discard, retry or replace (Q-038).
// Both: the duplicate panel of T-029 (Merge into one chosen talent or Keep separate, Q-054)
// before anything is saved; a 409 VERSION_CONFLICT names who was first. The queue / list is
// never reloaded by the page itself: Back opens it (one list call).
import { ActionButton } from '@/shell/ActionButton';
import { AppLink } from '@/shell/AppLink';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTerms, useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, useApiQuery, type Sleep } from '@/shell/api/useApiQuery';
import { FAILED_PATH, REVIEW_PATH, TALENT_VIEW_PATH, buildHref } from '@/shell/routes';
import { ErrorState, Loading, QueryStateView, ServiceUnavailableBanner } from '@/states';
import { useFormCatalogues } from '@/features/pickers/catalogues';
import { CONSENT_SOURCES, type ConsentSource } from '@/features/talents/consent';
import {
  DuplicatePanel,
  isMergeTargetError,
  type DuplicateDecision,
  type DuplicateMatch,
} from '@/features/talents/duplicates/DuplicatePanel';
import { conflictBy, matchesOf, takeFieldChoices } from '@/features/talents/duplicates/choices';
import { TextArea } from '@/features/talents/profile/Fields';
import { TalentForm } from '@/features/talents/profile/TalentForm';
import { draftToInput, emptyDraft, type TalentDraft } from '@/features/talents/profile/model';
import { FailedReasons } from './ParseItemLists';
import {
  draftFromParse,
  partialPages,
  submitBody,
  type ParseItem,
  type ParseItemOutcome,
} from './model';

type Kind = 'review' | 'failed';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** INT-007.3 / INT-008.2: the signed link, asked for once the item is loaded. */
export function CvPreview({ cvFileId, sleep }: { cvFileId: string; sleep?: Sleep }) {
  const t = useTranslations('parseItems');
  const { state } = useApiQuery(
    () => apiClient().GET('/cv-files/{cvFileId}/link', { params: { path: { cvFileId } } }),
    { sleep },
  );
  // The preview's height is held while the link is fetched: on a phone it is above the form, which
  // would otherwise be pushed off the screen as it appears (CLS, P-06).
  if (state.status === 'loading' || state.status === 'unavailable') {
    return (
      <div className="cv-preview cv-preview-loading">
        {state.status === 'loading' ? <Loading /> : <ServiceUnavailableBanner />}
      </div>
    );
  }
  if (state.status === 'success' && state.data.previewable && state.data.url) {
    return (
      <iframe
        className="cv-preview"
        data-testid="cv-preview"
        src={state.data.url}
        title={t('previewTitle')}
      />
    );
  }
  return (
    <p className="state state-empty cv-preview-unavailable" data-testid="cv-preview-unavailable">
      {t('previewUnavailable')}
    </p>
  );
}

type Duplicates = { matches: DuplicateMatch[]; failure?: ApiFailure };

function Editor({ kind, item, sleep }: { kind: Kind; item: ParseItem; sleep?: Sleep }) {
  const t = useTranslations('parseItems');
  const tc = useTranslations('createTalent');
  const tp = useTranslations('talentProfile');
  const terms = useTerms();
  const sourceId = useId();
  // INT-010.0: the form opens, so its value lists and provinces load (once per app session).
  useFormCatalogues();
  const [draft, setDraft] = useState<TalentDraft>(() =>
    kind === 'review' ? draftFromParse(item.draft) : emptyDraft(),
  );
  const [source, setSource] = useState<ConsentSource>(item.consentDefault.source);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [failure, setFailure] = useState<ApiFailure>();
  // FE-021 AC3: matches known when the draft opens are listed at once; a decision is required.
  const [duplicates, setDuplicates] = useState<Duplicates | undefined>(() =>
    kind === 'review' && item.possibleDuplicates.length > 0
      ? { matches: item.possibleDuplicates }
      : undefined,
  );
  const [conflict, setConflict] = useState<{ by: string | null } | null>(null);
  const [done, setDone] = useState<ParseItemOutcome | null>(null);
  // Once the item is closed the button is gone: its focus goes to what was answered.
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if ((done || conflict) && document.activeElement === document.body) result.current?.focus();
  }, [done, conflict]);

  async function send(duplicateDecision?: DuplicateDecision) {
    if (busy || done || conflict) return;
    setBusy(true);
    setFailure(undefined);
    const body = submitBody(draft, item.version, source, note, duplicateDecision);
    const params = { path: { parseItemId: item.id } };
    const outcome = await loadWithOneRetry(
      () =>
        kind === 'review'
          ? apiClient().POST('/parse-items/{parseItemId}/approve', { params, body })
          : apiClient().POST('/parse-items/{parseItemId}/resolve-manually', { params, body }),
      { sleep, onUnavailable: () => setUnavailable(true) },
    );
    setUnavailable(false);
    setBusy(false);
    if (outcome.ok) {
      setDuplicates(undefined);
      setDone(outcome.data);
      return;
    }
    const matches = matchesOf(outcome.failure);
    const versionConflict = conflictBy(outcome.failure);
    if (matches) setDuplicates({ matches });
    else if (versionConflict.conflict) {
      setDuplicates(undefined);
      setConflict({ by: versionConflict.by });
    } else if (duplicates && isMergeTargetError(outcome.failure)) {
      setDuplicates({ ...duplicates, failure: outcome.failure });
    } else setFailure(outcome.failure);
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void send();
  }

  const closed = Boolean(done || conflict);
  const choices = takeFieldChoices(draftToInput(draft) as Record<string, unknown>, (key) =>
    key === 'province' ? tc('province') : tp(key),
  );
  const pages = kind === 'review' ? partialPages(item) : null;
  const backPath = kind === 'review' ? REVIEW_PATH : FAILED_PATH;

  return (
    <form className="profile-form" data-testid="talent-form" onSubmit={submit}>
      {pages !== null && (
        <p className="notice upload-partial" data-testid="review-partial-notice">
          {pages === 1 ? t('partialOne') : t('partialMany', { pages })}
        </p>
      )}
      <TalentForm
        draft={draft}
        onChange={setDraft}
        disabled={busy || closed}
        maxApplications={1}
        sleep={sleep}
        beforeApplications={
          <section
            aria-labelledby={`${sourceId}-consent`}
            className="profile-group"
            data-testid="section-consent"
          >
            <h2 id={`${sourceId}-consent`}>{tp('consent')}</h2>
            <div className="field-grid">
              <div className="field">
                <label htmlFor={sourceId}>{tc('consentSource')}</label>
                <select
                  id={sourceId}
                  data-testid="consent-source"
                  value={source}
                  disabled={busy || closed}
                  onChange={(e) => setSource(e.target.value as ConsentSource)}
                >
                  {CONSENT_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {tp(`consentSources.${s}`)}
                    </option>
                  ))}
                </select>
              </div>
              <TextArea
                label={tc('evidenceNote')}
                testId="consent-evidence-note"
                value={note}
                maxLength={1000}
                rows={2}
                onChange={setNote}
              />
            </div>
          </section>
        }
      />
      {duplicates && !closed && (
        <DuplicatePanel
          matches={duplicates.matches}
          takeFieldChoices={choices}
          busy={busy}
          failure={duplicates.failure}
          onDecide={(d) => void send(d)}
        />
      )}
      <div className="save-bar" aria-live="polite">
        {unavailable && <ServiceUnavailableBanner />}
        {failure && <ErrorState failure={failure} />}
        {conflict && (
          <div
            ref={result}
            tabIndex={-1}
            role="alert"
            className="state state-error"
            data-testid={kind === 'review' ? 'review-conflict' : 'resolve-conflict'}
          >
            <p>
              {conflict.by
                ? t(kind === 'review' ? 'approvedBy' : 'resolvedBy', { user: conflict.by })
                : t(kind === 'review' ? 'approvedByOther' : 'resolvedByOther')}
            </p>
          </div>
        )}
        {done && (
          <div
            ref={result}
            tabIndex={-1}
            className="notice notice-success"
            data-testid={kind === 'review' ? 'review-approved' : 'resolve-done'}
          >
            <p>
              {done.merged
                ? t('merged', terms)
                : kind === 'review'
                  ? t('approved', terms)
                  : t('resolved', terms)}
            </p>
            <AppLink
              href={buildHref(TALENT_VIEW_PATH, { id: done.talentId })}
              data-testid={kind === 'review' ? 'review-talent-link' : 'resolve-talent-link'}
            >
              {t('openTalent', terms)}
            </AppLink>
          </div>
        )}
        {duplicates && !closed && <p className="hint">{tc('decideFirst')}</p>}
        <div className="form-actions">
          <AppLink
            href={backPath}
            className="button-link"
            data-testid={kind === 'review' ? 'review-back' : 'failed-back'}
          >
            {kind === 'review' ? t('backToQueue') : t('backToFailed')}
          </AppLink>
          {!closed && (
            <ActionButton
              type="submit"
              className="button-primary"
              data-testid={kind === 'review' ? 'review-approve' : 'resolve-save'}
              unavailable={busy || Boolean(duplicates)}
            >
              {busy ? tp('saving') : kind === 'review' ? t('approve') : t('save', terms)}
            </ActionButton>
          )}
        </div>
      </div>
    </form>
  );
}

/** The item is no longer open for this screen (approved, resolved, or another state). */
function ItemClosed({ kind, item }: { kind: Kind; item: ParseItem }) {
  const t = useTranslations('parseItems');
  const terms = useTerms();
  return (
    <div className="state state-empty" data-testid="parse-item-closed">
      <p>{t(`closed.${item.status}`)}</p>
      {item.talentId && (
        <AppLink href={buildHref(TALENT_VIEW_PATH, { id: item.talentId })}>
          {t('openTalent', terms)}
        </AppLink>
      )}{' '}
      <AppLink href={kind === 'review' ? REVIEW_PATH : FAILED_PATH}>
        {kind === 'review' ? t('backToQueue') : t('backToFailed')}
      </AppLink>
    </div>
  );
}

function ItemLayout({ kind, item, sleep }: { kind: Kind; item: ParseItem; sleep?: Sleep }) {
  const t = useTranslations('parseItems');
  const open = kind === 'review' ? item.status === 'PARSED' : item.status === 'FAILED';
  if (!open) return <ItemClosed kind={kind} item={item} />;
  return (
    <div className="parse-item-layout">
      <aside className="parse-item-file" aria-label={t('fileLabel')}>
        {kind === 'failed' && <FailedReasons reasons={item.reasons} />}
        <CvPreview cvFileId={item.cvFile.id} sleep={sleep} />
      </aside>
      <div className="parse-item-form">
        <Editor kind={kind} item={item} sleep={sleep} />
      </div>
    </div>
  );
}

function ItemLoader({ kind, id, sleep }: { kind: Kind; id: string; sleep?: Sleep }) {
  const { state, retry } = useApiQuery(
    () => apiClient().GET('/parse-items/{parseItemId}', { params: { path: { parseItemId: id } } }),
    { sleep },
  );
  return (
    <QueryStateView state={state} onRetry={retry}>
      {(item) => <ItemLayout kind={kind} item={item} sleep={sleep} />}
    </QueryStateView>
  );
}

function ItemPage({ kind, id, sleep }: { kind: Kind; id: string | null; sleep?: Sleep }) {
  const t = useTranslations('parseItems');
  let body: ReactNode;
  if (!id || !UUID.test(id)) {
    body = (
      <div className="state state-empty" data-testid="parse-item-not-found">
        <p>{t('notFound')}</p>
        <AppLink href={kind === 'review' ? REVIEW_PATH : FAILED_PATH}>
          {kind === 'review' ? t('backToQueue') : t('backToFailed')}
        </AppLink>
      </div>
    );
  } else {
    body = <ItemLoader key={id} kind={kind} id={id} sleep={sleep} />;
  }
  return (
    <section aria-labelledby={`${kind}-item-title`} className="parse-item">
      <h1 id={`${kind}-item-title`}>
        {kind === 'review' ? t('reviewItemTitle') : t('failedItemTitle')}
      </h1>
      {body}
    </section>
  );
}

export function ReviewItemView({ id, sleep }: { id: string | null; sleep?: Sleep }) {
  return <ItemPage kind="review" id={id} sleep={sleep} />;
}

export function FailedItemView({ id, sleep }: { id: string | null; sleep?: Sleep }) {
  return <ItemPage kind="failed" id={id} sleep={sleep} />;
}

/** Reads `?id=` (needs a Suspense boundary in the page, static export). */
export function ReviewItemRoute() {
  return <ReviewItemView id={useSearchParams().get('id')} />;
}

export function FailedItemRoute() {
  return <FailedItemView id={useSearchParams().get('id')} />;
}
