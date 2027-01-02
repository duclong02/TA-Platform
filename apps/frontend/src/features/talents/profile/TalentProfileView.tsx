'use client';
// T-028 / FE-011 AC1-AC3, AC5, AC6; INT-004.2-.5. `/talents/view?id=<uuid>` (ADR-0003): the id is
// the only URL parameter (no personal data). Calls: `getTalent` (INT-004.2) on open,
// `updateTalent` with the version (INT-004.3; 409 → INT-004.3x), `listTalentHistory` each time the
// History tab opens (INT-004.4), `listUsers` only when the owner picker opens (INT-004.5, TC-133).
// The form's value lists and provinces (INT-010.0) and positions (INT-010.1) come from the
// app-session caches (ambient). Any signed-in user may edit (BR-003).
import { ActionButton } from '@/shell/ActionButton';
import { AppLink } from '@/shell/AppLink';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { components } from '@tahub/contracts';
import { useTerms, useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, useApiQuery, type Sleep } from '@/shell/api/useApiQuery';
import { TALENTS_PATH } from '@/shell/routes';
import { ErrorState, QueryStateView, ServiceUnavailableBanner } from '@/states';
import { useFormCatalogues } from '@/features/pickers/catalogues';
import { ConsentSection, ConsentWithdrawnBanner } from './ConsentSection';
import { CvLink } from './CvLink';
import { DeleteTalent } from './DeleteTalent';
import { HistoryTab } from './HistoryTab';
import { TalentForm } from './TalentForm';
import { buildPatch, toDraft, type Talent, type TalentDraft, type TalentPatch } from './model';

type ConsentWithdrawal = components['schemas']['ConsentWithdrawalInput'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads `?id=` (needs a Suspense boundary in the page, static export). */
export function TalentProfileRoute({ sleep }: { sleep?: Sleep } = {}) {
  const id = useSearchParams().get('id');
  return <TalentProfileView talentId={id} sleep={sleep} />;
}

export function TalentProfileView({ talentId, sleep }: { talentId: string | null; sleep?: Sleep }) {
  const t = useTranslations('talentProfile');
  const terms = useTerms();
  if (!talentId || !UUID.test(talentId)) {
    return (
      <section className="state state-empty" data-testid="talent-not-found">
        <h1>{t('notFoundTitle', terms)}</h1>
        <p>{t('notFound', terms)}</p>
        <AppLink href={TALENTS_PATH}>{t('backToList', terms)}</AppLink>
      </section>
    );
  }
  return <TalentLoader key={talentId} talentId={talentId} sleep={sleep} />;
}

function TalentLoader({ talentId, sleep }: { talentId: string; sleep?: Sleep }) {
  const { state, retry } = useApiQuery(
    () => apiClient().GET('/talents/{talentId}', { params: { path: { talentId } } }),
    { sleep },
  );
  // INT-010.0: the form opens, so its value lists and provinces load (once per app session).
  useFormCatalogues();
  const [loads, setLoads] = useState(0);
  return (
    <QueryStateView state={state} onRetry={retry}>
      {(talent) => (
        <TalentProfile
          key={`${talent.version}-${loads}`}
          initial={talent}
          sleep={sleep}
          onReload={() => {
            setLoads((n) => n + 1);
            retry();
          }}
        />
      )}
    </QueryStateView>
  );
}

type SaveError = { kind: 'conflict'; by: string | null } | { kind: 'failure'; failure: ApiFailure };

function FailureMessage({ failure }: { failure: ApiFailure }) {
  return <ErrorState failure={failure} />;
}

function ConflictMessage({ by, onReload }: { by: string | null; onReload: () => void }) {
  const t = useTranslations('talentProfile');
  const terms = useTerms();
  return (
    <div role="alert" className="state state-error" data-testid="talent-conflict">
      <p>{by ? t('conflict', { ...terms, user: by }) : t('conflictUnknown', terms)}</p>
      <button type="button" data-testid="talent-reload" onClick={onReload}>
        {t('reload')}
      </button>
    </div>
  );
}

function SaveErrorView({ error, onReload }: { error: SaveError; onReload: () => void }) {
  return error.kind === 'conflict' ? (
    <ConflictMessage by={error.by} onReload={onReload} />
  ) : (
    <FailureMessage failure={error.failure} />
  );
}

function asSaveError(failure: ApiFailure): SaveError {
  if (failure.kind === 'http' && failure.body?.code === 'VERSION_CONFLICT') {
    const details = failure.body.details as
      { current?: { updatedBy?: { displayName?: string } } } | undefined;
    return { kind: 'conflict', by: details?.current?.updatedBy?.displayName ?? null };
  }
  return { kind: 'failure', failure };
}

/** The saved name, headline, review status and owner, at the top of the basics group. */
function ProfileHeader({ talent }: { talent: Talent }) {
  const t = useTranslations('talentProfile');
  return (
    <header className="profile-header">
      <h1 id="talent-title" data-testid="talent-title">
        {talent.fullName}
      </h1>
      {talent.headline && (
        <p className="profile-headline" data-testid="talent-headline">
          {talent.headline}
        </p>
      )}
      <p className="profile-meta">
        <span
          className={`badge badge-review-${talent.reviewStatus}`}
          data-testid="profile-review-status"
          data-review-status={talent.reviewStatus}
        >
          {t(`reviewStatuses.${talent.reviewStatus}`)}
        </span>{' '}
        <span>{t('ownedBy', { owner: talent.owner.displayName })}</span>
      </p>
    </header>
  );
}

function TalentProfile({
  initial,
  onReload,
  sleep,
}: {
  initial: Talent;
  onReload: () => void;
  sleep?: Sleep;
}) {
  const t = useTranslations('talentProfile');
  const terms = useTerms();
  const [talent, setTalent] = useState(initial);
  const [draft, setDraft] = useState<TalentDraft>(() => toDraft(initial));
  const [tab, setTab] = useState<'profile' | 'history'>('profile');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<SaveError>();
  const [notice, setNotice] = useState<'saved' | 'withdrawn'>();
  const patch = useMemo(() => buildPatch(talent, draft), [talent, draft]);
  const dirty = patch !== null;

  // Unsaved edits: the browser asks before the page is left or reloaded.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function send(body: TalentPatch): Promise<Talent | undefined> {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    const outcome = await loadWithOneRetry(
      () =>
        apiClient().PATCH('/talents/{talentId}', {
          params: { path: { talentId: talent.id } },
          body,
        }),
      { sleep, onUnavailable: () => setUnavailable(true) },
    );
    setUnavailable(false);
    setBusy(false);
    if (outcome.ok) return outcome.data;
    setError(asSaveError(outcome.failure));
    return undefined;
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!patch || busy) return;
    const saved = await send(patch);
    if (!saved) return;
    setTalent(saved);
    setDraft(toDraft(saved));
    setNotice('saved');
  }

  async function withdraw(w: ConsentWithdrawal): Promise<boolean> {
    const saved = await send({ version: talent.version, consentWithdrawal: w });
    if (!saved) return false;
    // Unsaved edits stay; they are compared with the new saved state.
    setTalent(saved);
    setNotice('withdrawn');
    return true;
  }

  return (
    <article aria-labelledby="talent-title" className="talent-profile">
      <p>
        <AppLink href={TALENTS_PATH}>{t('backToList', terms)}</AppLink>
      </p>
      <ConsentWithdrawnBanner talent={talent} />

      <div role="tablist" aria-label={t('tabs', terms)} className="tabs">
        <button
          type="button"
          role="tab"
          id="tab-profile"
          aria-controls="panel-profile"
          aria-selected={tab === 'profile'}
          data-testid="tab-details"
          onClick={() => setTab('profile')}
        >
          {t('profileTab')}
        </button>
        <button
          type="button"
          role="tab"
          id="tab-history"
          aria-controls="panel-history"
          aria-selected={tab === 'history'}
          data-testid="tab-history"
          onClick={() => setTab('history')}
        >
          {t('history')}
        </button>
      </div>

      {tab === 'history' ? (
        <div role="tabpanel" id="panel-history" aria-labelledby="tab-history">
          <ProfileHeader talent={talent} />
          <HistoryTab talentId={talent.id} sleep={sleep} />
        </div>
      ) : (
        <div role="tabpanel" id="panel-profile" aria-labelledby="tab-profile">
          <form className="profile-form" data-testid="talent-form" onSubmit={(e) => void save(e)}>
            <TalentForm
              draft={draft}
              onChange={(next) => {
                setDraft(next);
                setNotice(undefined);
              }}
              owner={talent.owner}
              basicsHeader={<ProfileHeader talent={talent} />}
              disabled={busy}
              sleep={sleep}
              applicationExtra={(a) => (a.cvFileId ? <CvLink cvFileId={a.cvFileId} /> : null)}
              beforeApplications={
                <ConsentSection talent={talent} busy={busy} onWithdraw={withdraw} />
              }
            />
            <div className="save-bar" aria-live="polite">
              {unavailable && <ServiceUnavailableBanner />}
              {error && <SaveErrorView error={error} onReload={onReload} />}
              {notice && (
                <p role="status" className="notice" data-testid="save-notice">
                  {t(notice === 'saved' ? 'saved' : 'withdrawalSaved')}
                </p>
              )}
              {dirty && <span className="hint">{t('unsaved')}</span>}
              <div className="form-actions">
                <ActionButton
                  data-testid="talent-discard"
                  unavailable={!dirty || busy}
                  onClick={() => {
                    setDraft(toDraft(talent));
                    setError(undefined);
                  }}
                >
                  {t('discard')}
                </ActionButton>
                <ActionButton
                  type="submit"
                  className="button-primary"
                  data-testid="talent-save"
                  unavailable={!dirty || busy}
                >
                  {busy ? t('saving') : t('save')}
                </ActionButton>
              </div>
            </div>
          </form>
        </div>
      )}
      <DeleteTalent talent={talent} sleep={sleep} />
    </article>
  );
}
