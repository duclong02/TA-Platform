'use client';
// FE-011 AC1: the CV link of an application. The short-lived link (`getCvFileLink`, ~5 min) is
// asked for only when TA wants the CV, then offered as a link that opens in a new tab (a tab
// opened after an await is blocked by phone browsers). `previewable=false` → "cannot be opened".
import { useState } from 'react';
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { runOnce } from '@/shell/api/useApiQuery';
import { useFailureMessage } from '@/states';

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; url: string }
  | { kind: 'unavailable' }
  | { kind: 'error'; failure: ApiFailure };

function Failure({ failure }: { failure: ApiFailure }) {
  return <span role="alert">{useFailureMessage(failure)}</span>;
}

export function CvLink({ cvFileId }: { cvFileId: string }) {
  const t = useTranslations('talentProfile');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });

  async function load() {
    setPhase({ kind: 'loading' });
    const outcome = await runOnce(() =>
      apiClient().GET('/cv-files/{cvFileId}/link', { params: { path: { cvFileId } } }),
    );
    if (!outcome.ok) setPhase({ kind: 'error', failure: outcome.failure });
    else if (outcome.data.previewable && outcome.data.url)
      setPhase({ kind: 'ready', url: outcome.data.url });
    else setPhase({ kind: 'unavailable' });
  }

  return (
    <div className="field cv-link" data-testid="application-cv">
      <span className="field-label">{t('cv')}</span>
      {phase.kind === 'ready' ? (
        <a href={phase.url} target="_blank" rel="noopener noreferrer" data-testid="cv-open">
          {t('openCv')}
        </a>
      ) : (
        <button
          type="button"
          data-testid="cv-get-link"
          disabled={phase.kind === 'loading'}
          onClick={() => void load()}
        >
          {phase.kind === 'loading' ? t('gettingCv') : t('getCv')}
        </button>
      )}
      {phase.kind === 'unavailable' && <span role="status">{t('cvNotPreviewable')}</span>}
      {phase.kind === 'error' && <Failure failure={phase.failure} />}
    </div>
  );
}
