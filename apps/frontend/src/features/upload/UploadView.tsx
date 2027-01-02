'use client';
// T-040 / FE-020 AC1-AC7, INT-006 (1, 2, 2x, 3, 4, 4r, 4s, 6): upload one CV file (choose or drag)
// or take photos of a paper CV, then follow the parse item to its result without a reload.
// - AC1: the 10 MB size check runs here too (nothing is sent, the message names the file); the TYPE
//   check is the backend's (G2-19): any chosen file goes to createCvUpload.
// - AC3: consent source pre-set to "Job portal".
// - AC4: getParseItem every 3 s, "Still processing…" after 2 minutes; a 503 on a poll is ignored.
// - AC5: a duplicate file shows the existing item or talent.
// - AC7: a 503 on create/complete shows the banner, one retry after Retry-After, then "Try again".
import { useCallback, useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { useLocale, useTerms, useTranslations } from '@/i18n';
import type { Sleep } from '@/shell/api/useApiQuery';
import { AppLink } from '@/shell/AppLink';
import { FAILED_ITEM_PATH, REVIEW_ITEM_PATH, TALENT_VIEW_PATH, buildHref } from '@/shell/routes';
import { ServiceUnavailableBanner, useFailureMessage } from '@/states';
import { CONSENT_SOURCES } from '@/features/talents/consent';
import { PhotoCapture, usePhotoCapture } from './PhotoCapture';
import {
  MAX_FILE_BYTES,
  failedPhotoIndex,
  runUpload,
  startPolling,
  type CompleteUploadResponse,
  type ConsentSource,
  type ParseItem,
  type Resume,
  type UploadFailure,
  type UploadKind,
} from './upload-flow';

/** What the page shows as upload-error: a check of the page, or an answer of the backend. */
export type UploadError =
  | { kind: 'tooLarge'; fileName: string }
  | { kind: 'tooManyPhotos' }
  | { kind: 'photo'; code: 'IMAGE_TOO_LARGE' | 'UPLOAD_UNREADABLE'; page: number; text?: string }
  | { kind: 'failure'; failure: UploadFailure };

type Phase =
  | { s: 'idle' }
  | { s: 'uploading'; unavailable: boolean }
  | { s: 'PROCESSING' }
  | { s: 'PARSED' | 'FAILED'; item: ParseItem }
  | { s: 'DUPLICATE'; result: CompleteUploadResponse }
  | { s: 'STILL_PROCESSING' }
  | { s: 'ERROR'; retry?: Resume };

type Sent = { kind: UploadKind; files: File[]; consentSource: ConsentSource };

/** Types offered by the picker (FE-020 AC1); the backend decides what is allowed. */
const ACCEPT = [
  '.pdf',
  '.doc',
  '.docx',
  '.jpg',
  '.jpeg',
  '.png',
  '.heic',
  '.heif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
].join(',');

const failureCode = (f: UploadFailure): string => {
  if (f.kind === 'storage') return 'STORAGE_UNREACHABLE';
  if (f.kind === 'network') return 'NETWORK';
  return f.body?.code ?? (f.status === 503 ? 'SERVICE_UNAVAILABLE' : `HTTP_${f.status}`);
};

/** A failure "Try again" can fix without another file: an outage, no answer, or the storage PUT. */
const isRetryable = (f: UploadFailure) => f.kind !== 'http' || f.status === 503 || f.status >= 500;

function ErrorMessage({ error }: { error: UploadError }) {
  const t = useTranslations('upload');
  const failure =
    error.kind === 'failure' && error.failure.kind !== 'storage' ? error.failure : undefined;
  const backendText = useFailureMessage(failure);
  const code =
    error.kind === 'tooLarge'
      ? 'UPLOAD_TOO_LARGE'
      : error.kind === 'tooManyPhotos'
        ? 'TOO_MANY_PAGES'
        : error.kind === 'photo'
          ? error.code
          : failureCode(error.failure);
  let text: string;
  switch (error.kind) {
    case 'tooLarge':
      text = t('errors.tooLarge', { name: error.fileName });
      break;
    case 'tooManyPhotos':
      text = t('errors.tooManyPhotos');
      break;
    case 'photo':
      text = t('errors.photoPage', {
        page: error.page,
        message:
          error.text ??
          (error.code === 'IMAGE_TOO_LARGE' ? t('errors.imageTooLarge') : t('errors.unreadable')),
      });
      break;
    case 'failure':
      text = error.failure.kind === 'storage' ? t('errors.storage') : backendText;
  }
  return (
    <div
      role="alert"
      className="state state-error upload-error"
      data-testid="upload-error"
      data-code={code}
    >
      <p>{text}</p>
    </div>
  );
}

function existingHref(result: CompleteUploadResponse): string | undefined {
  if (result.existingTalentId) return buildHref(TALENT_VIEW_PATH, { id: result.existingTalentId });
  if (!result.parseItemId) return undefined;
  const path = result.existingStatus === 'FAILED' ? FAILED_ITEM_PATH : REVIEW_ITEM_PATH;
  return buildHref(path, { id: result.parseItemId });
}

/** FE-021 AC4 wording on the result: OCR read only the first N pages of a longer scan. */
export function PartialScanNotice({ item }: { item: Pick<ParseItem, 'pagesRead' | 'totalPages'> }) {
  const t = useTranslations('upload');
  const { pagesRead, totalPages } = item;
  if (pagesRead === null || totalPages === null || pagesRead < 1 || pagesRead >= totalPages) {
    return null;
  }
  return (
    <p className="upload-partial" data-testid="upload-partial-notice">
      {pagesRead === 1 ? t('partialOne') : t('partialMany', { pages: pagesRead })}
    </p>
  );
}

function StatusView({ phase }: { phase: Exclude<Phase, { s: 'idle' }> }) {
  const t = useTranslations('upload');
  const terms = useTerms();
  const locale = useLocale();
  const busy = phase.s === 'uploading' || phase.s === 'PROCESSING';
  return (
    <div
      className={`upload-status upload-status-${phase.s.toLowerCase()}`}
      data-testid="upload-status"
      data-status={phase.s}
    >
      {busy && <span className="spinner" data-testid="upload-spinner" aria-hidden="true" />}
      <p className="upload-status-text">{t(`status.${phase.s}`)}</p>
      {(phase.s === 'PARSED' || phase.s === 'FAILED') && (
        <>
          {phase.s === 'PARSED' && <PartialScanNotice item={phase.item} />}
          {phase.s === 'FAILED' && phase.item.reasons.length > 0 && (
            <ul className="upload-reasons" data-testid="upload-reasons">
              {phase.item.reasons.map((r) => (
                <li key={r.code} data-code={r.code}>
                  {locale === 'en' ? r.message_en : r.message_vi}
                </li>
              ))}
            </ul>
          )}
          <AppLink
            data-testid="upload-result-link"
            href={buildHref(phase.s === 'PARSED' ? REVIEW_ITEM_PATH : FAILED_ITEM_PATH, {
              id: phase.item.id,
            })}
          >
            {phase.s === 'PARSED' ? t('openDraft') : t('openFailed')}
          </AppLink>
        </>
      )}
      {phase.s === 'DUPLICATE' &&
        (() => {
          const href = existingHref(phase.result);
          return href ? (
            <AppLink data-testid="upload-existing-link" href={href}>
              {phase.result.existingTalentId
                ? t('openExistingTalent', terms)
                : t('openExistingItem')}
            </AppLink>
          ) : null;
        })()}
    </div>
  );
}

export function UploadView({
  sleep,
  pollIntervalMs,
  pollLimitMs,
}: {
  /** The wait before the automatic retry after a 503 (tests). */
  sleep?: Sleep;
  pollIntervalMs?: number;
  pollLimitMs?: number;
} = {}) {
  const t = useTranslations('upload');
  const tp = useTranslations('talentProfile');
  const inputId = useId();
  const sourceId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<ConsentSource>('job_portal');
  const [phase, setPhase] = useState<Phase>({ s: 'idle' });
  const [error, setError] = useState<UploadError | null>(null);
  const [dragging, setDragging] = useState(false);
  const generation = useRef(0);
  const stopPolling = useRef<(() => void) | null>(null);
  const lastSent = useRef<Sent | null>(null);

  const reset = useCallback(() => {
    generation.current += 1;
    stopPolling.current?.();
    stopPolling.current = null;
    setPhase({ s: 'idle' });
    setError(null);
  }, []);

  useEffect(
    () => () => {
      generation.current += 1;
      stopPolling.current?.();
    },
    [],
  );

  const capture = usePhotoCapture({ onChange: reset, onError: setError });
  const busy = phase.s === 'uploading';

  function choose(chosen: File | undefined) {
    if (!chosen) return;
    reset();
    setFile(chosen);
    if (chosen.size > MAX_FILE_BYTES) setError({ kind: 'tooLarge', fileName: chosen.name });
  }

  async function send(sent: Sent, resume?: Resume) {
    const gen = ++generation.current;
    stopPolling.current?.();
    lastSent.current = sent;
    setError(null);
    setPhase({ s: 'uploading', unavailable: false });
    const outcome = await runUpload({
      ...sent,
      resume,
      sleep,
      onUnavailable: () => {
        if (generation.current === gen) setPhase({ s: 'uploading', unavailable: true });
      },
    });
    if (generation.current !== gen) return;
    if (!outcome.ok) {
      const index = sent.kind === 'photos' ? failedPhotoIndex(outcome.failure) : undefined;
      if (index !== undefined && outcome.failure.kind === 'http' && outcome.failure.body) {
        // FE-020 AC6: mark that photo; the other thumbnails stay for the next Done.
        capture.markProblem(index, outcome.failure.body);
      } else {
        setError({ kind: 'failure', failure: outcome.failure });
      }
      setPhase({
        s: 'ERROR',
        retry: isRetryable(outcome.failure) ? outcome.resume : undefined,
      });
      return;
    }
    const { result } = outcome;
    if (sent.kind === 'photos') capture.clear();
    if (result.outcome === 'DUPLICATE_FILE') {
      setPhase({ s: 'DUPLICATE', result });
      return;
    }
    setPhase({ s: 'PROCESSING' });
    if (!result.parseItemId) return;
    stopPolling.current = startPolling({
      parseItemId: result.parseItemId,
      intervalMs: pollIntervalMs,
      limitMs: pollLimitMs,
      onResult: (item) => {
        if (generation.current !== gen) return;
        setPhase({
          s: item.status === 'FAILED' || item.status === 'RESOLVED_MANUALLY' ? 'FAILED' : 'PARSED',
          item,
        });
      },
      onStillProcessing: () => {
        if (generation.current === gen) setPhase({ s: 'STILL_PROCESSING' });
      },
    });
  }

  function submitDocument() {
    if (!file || file.size > MAX_FILE_BYTES || busy) return;
    void send({ kind: 'document', files: [file], consentSource: source });
  }

  function submitPhotos() {
    if (busy || !capture.ready) return;
    void send({ kind: 'photos', files: capture.files(), consentSource: source });
  }

  function retry() {
    const sent = lastSent.current;
    if (phase.s !== 'ERROR' || !phase.retry || !sent) return;
    void send(sent, phase.retry);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    choose(e.dataTransfer?.files?.[0]);
  }

  const shownError = error ?? capture.problemError;
  const tooLarge = !!file && file.size > MAX_FILE_BYTES;

  return (
    <section aria-labelledby="upload-title" className="upload-page">
      <h1 id="upload-title">{t('title')}</h1>
      <p className="upload-intro">{t('intro')}</p>

      <div className="field upload-consent">
        <label htmlFor={sourceId}>{t('consentSource')}</label>
        <select
          id={sourceId}
          data-testid="consent-source"
          value={source}
          disabled={busy}
          onChange={(e) => setSource(e.target.value as ConsentSource)}
        >
          {CONSENT_SOURCES.map((s) => (
            <option key={s} value={s}>
              {tp(`consentSources.${s}`)}
            </option>
          ))}
        </select>
      </div>

      <form
        className="upload-document"
        onSubmit={(e) => {
          e.preventDefault();
          submitDocument();
        }}
      >
        <div
          className={`upload-drop-zone${dragging ? ' upload-drop-zone-active' : ''}`}
          data-testid="upload-drop-zone"
          onDragEnter={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          {/* The input comes first: its focus ring is drawn on the label after it. */}
          <input
            id={inputId}
            className="visually-hidden"
            type="file"
            accept={ACCEPT}
            data-testid="upload-file-input"
            disabled={busy}
            onChange={(e) => {
              choose(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <label htmlFor={inputId} className="button-like upload-choose">
            {t('chooseFile')}
          </label>
          <p className="upload-hint">{t('dropHint')}</p>
          <p className="upload-hint">{t('allowed')}</p>
          {file && (
            <p className="upload-file-name" data-testid="upload-file-name">
              {file.name}
            </p>
          )}
        </div>
        <button
          type="submit"
          className="button-primary"
          data-testid="upload-submit"
          disabled={!file || tooLarge || busy || phase.s === 'PROCESSING'}
        >
          {t('submit')}
        </button>
      </form>

      <PhotoCapture capture={capture} busy={busy} onDone={submitPhotos} />

      {/* Always on the page, so that each new status inside it is announced (TC-117). */}
      <div className="upload-result" aria-live="polite">
        {phase.s === 'uploading' && phase.unavailable && <ServiceUnavailableBanner />}
        {phase.s !== 'idle' && <StatusView phase={phase} />}
        {shownError && <ErrorMessage error={shownError} />}
        {phase.s === 'ERROR' && phase.retry && (
          <button type="button" data-testid="upload-retry" onClick={retry}>
            {t('retry')}
          </button>
        )}
      </div>
    </section>
  );
}
