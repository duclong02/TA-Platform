'use client';
// T-040 / FE-020 AC2, AC6, BE-030 AC4, BR-014: "Take photos" of a paper CV on a phone. Each press
// of "Take a page" opens the rear camera (`capture="environment"`); the photos show as thumbnails
// that TA can move up/down or remove (touch targets >= 44 px, P-07); Done sends them in that order
// as ONE capture; Cancel drops them without any call. At most 10 photos (TOO_MANY_PAGES). A photo
// over 10 MB is not added (named in the message, AC1); a photo over 40 MP, where its header can be
// read, is marked on its thumbnail and Done waits until it is removed (AC6, Default (CTO)); a
// backend refusal that names a photo (`details.photoIndex`) marks that thumbnail the same way.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { components } from '@tahub/contracts';
import { useLocale, useTranslations } from '@/i18n';
import { MAX_FILE_BYTES, MAX_PHOTOS } from './upload-flow';
import { isTooLarge, readPixelSize } from './photo-size';
import type { UploadError } from './UploadView';

type ErrorBody = components['schemas']['Error'];
type ProblemCode = 'IMAGE_TOO_LARGE' | 'UPLOAD_UNREADABLE';

export type Photo = {
  id: number;
  file: File;
  url?: string;
  /** The header size check is still running (Done waits for it). */
  checking: boolean;
  problem?: { code: ProblemCode; body?: ErrorBody };
};

const backendText = (body: ErrorBody | undefined, locale: string) =>
  body ? (locale === 'en' ? body.message_en : body.message_vi) : undefined;

function previewUrl(file: File): string | undefined {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined;
}
function revoke(photo: Photo) {
  if (photo.url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(photo.url);
}

export function usePhotoCapture({
  onChange,
  onError,
}: {
  /** The capture changed (the page's earlier status and errors no longer apply). */
  onChange: () => void;
  onError: (error: UploadError) => void;
}) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [photos, setPhotosState] = useState<Photo[]>([]);
  // The controls that appear and disappear: the focus moves to what took the pressed one's place.
  const addInput = useRef<HTMLInputElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const ref = useRef<Photo[]>([]);
  const nextId = useRef(1);

  const setPhotos = useCallback((update: (prev: Photo[]) => Photo[]) => {
    ref.current = update(ref.current);
    setPhotosState(ref.current);
  }, []);

  useEffect(() => () => ref.current.forEach(revoke), []);

  function add(list: FileList | null) {
    const chosen = Array.from(list ?? []);
    if (chosen.length === 0) return;
    onChange();
    let refusal: UploadError | null = null;
    const added: Photo[] = [];
    for (const file of chosen) {
      if (ref.current.length + added.length >= MAX_PHOTOS) {
        refusal = { kind: 'tooManyPhotos' };
        break;
      }
      if (file.size > MAX_FILE_BYTES) {
        refusal = { kind: 'tooLarge', fileName: file.name };
        continue;
      }
      added.push({ id: nextId.current++, file, url: previewUrl(file), checking: true });
    }
    setPhotos((prev) => [...prev, ...added]);
    if (refusal) onError(refusal);
    for (const photo of added) {
      void readPixelSize(photo.file).then((size) => {
        setPhotos((prev) =>
          prev.map((p) =>
            p.id === photo.id
              ? {
                  ...p,
                  checking: false,
                  ...(isTooLarge(size) ? { problem: { code: 'IMAGE_TOO_LARGE' as const } } : {}),
                }
              : p,
          ),
        );
      });
    }
  }

  function move(index: number, by: -1 | 1) {
    const to = index + by;
    if (to < 0 || to >= ref.current.length) return;
    onChange();
    setPhotos((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(to, 0, moved);
      return next;
    });
  }

  function remove(index: number) {
    onChange();
    setPhotos((prev) => {
      const gone = prev[index];
      if (gone) revoke(gone);
      return prev.filter((_, i) => i !== index);
    });
    addInput.current?.focus();
  }

  function clear() {
    ref.current.forEach(revoke);
    setPhotos(() => []);
    setOpen(false);
  }

  function start() {
    flushSync(() => setOpen(true));
    addInput.current?.focus();
  }

  function cancel() {
    onChange();
    flushSync(clear);
    startButton.current?.focus();
  }

  /** A refusal of the backend that names one photo of the capture just sent. */
  function markProblem(index: number, body: ErrorBody) {
    const code = body.code === 'IMAGE_TOO_LARGE' ? 'IMAGE_TOO_LARGE' : 'UPLOAD_UNREADABLE';
    setPhotos((prev) => prev.map((p, i) => (i === index ? { ...p, problem: { code, body } } : p)));
  }

  const firstProblem = photos.findIndex((p) => p.problem);
  const problem = photos[firstProblem]?.problem;
  const problemError: UploadError | null = problem
    ? {
        kind: 'photo',
        code: problem.code,
        page: firstProblem + 1,
        text: backendText(problem.body, locale),
      }
    : null;

  return {
    open,
    photos,
    addInput,
    startButton,
    start,
    add,
    moveUp: (i: number) => move(i, -1),
    moveDown: (i: number) => move(i, 1),
    remove,
    cancel,
    clear,
    markProblem,
    files: () => ref.current.map((p) => p.file),
    ready: photos.length > 0 && photos.every((p) => !p.checking && !p.problem),
    problemError,
  };
}

export type PhotoCaptureState = ReturnType<typeof usePhotoCapture>;

export function PhotoCapture({
  capture,
  busy,
  onDone,
}: {
  capture: PhotoCaptureState;
  busy: boolean;
  onDone: () => void;
}) {
  const t = useTranslations('upload.photos');
  const tu = useTranslations('upload');
  const locale = useLocale();
  const inputId = useId();
  const { photos } = capture;

  if (!capture.open) {
    return (
      <div className="photo-start">
        <button
          ref={capture.startButton}
          type="button"
          className="touch-target"
          data-testid="take-photos"
          disabled={busy}
          onClick={capture.start}
        >
          {t('takePhotos')}
        </button>
      </div>
    );
  }

  return (
    <section className="photo-capture" aria-labelledby={`${inputId}-title`}>
      <h2 id={`${inputId}-title`}>{t('title')}</h2>
      <p className="upload-hint">{t('hint')}</p>
      {/* The input comes first: its focus ring is drawn on the label after it (globals.css). */}
      <input
        ref={capture.addInput}
        id={inputId}
        className="visually-hidden"
        type="file"
        accept="image/*"
        capture="environment"
        data-testid="photo-input"
        disabled={busy}
        onChange={(e) => {
          capture.add(e.target.files);
          e.target.value = '';
        }}
      />
      <label htmlFor={inputId} className="button-like touch-target photo-add">
        {t('addPage')}
      </label>
      <p className="photo-count">{t('count', { count: photos.length, max: MAX_PHOTOS })}</p>
      {photos.length > 0 && (
        <ol className="photo-thumbs">
          {photos.map((p, i) => (
            <li
              key={p.id}
              className={`photo-thumb${p.problem ? ' photo-thumb-problem' : ''}`}
              data-testid="photo-thumb"
              data-index={i}
              data-file-name={p.file.name}
              data-problem={p.problem?.code}
            >
              {p.url && p.problem?.code !== 'IMAGE_TOO_LARGE' ? (
                // eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimisable asset
                <img src={p.url} alt={t('pageAlt', { page: i + 1 })} />
              ) : (
                <span className="photo-placeholder" aria-hidden="true" />
              )}
              <span className="photo-page">{t('page', { page: i + 1 })}</span>
              {p.problem && (
                <p className="photo-problem" data-testid="photo-problem" data-code={p.problem.code}>
                  {backendText(p.problem.body, locale) ??
                    (p.problem.code === 'IMAGE_TOO_LARGE'
                      ? tu('errors.imageTooLarge')
                      : tu('errors.unreadable'))}
                </p>
              )}
              <div className="photo-actions">
                <button
                  type="button"
                  className="touch-target"
                  data-testid="photo-move-up"
                  aria-label={t('moveUp', { page: i + 1 })}
                  disabled={busy || i === 0}
                  onClick={() => capture.moveUp(i)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="touch-target"
                  data-testid="photo-move-down"
                  aria-label={t('moveDown', { page: i + 1 })}
                  disabled={busy || i === photos.length - 1}
                  onClick={() => capture.moveDown(i)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="touch-target"
                  data-testid="photo-remove"
                  aria-label={t('remove', { page: i + 1 })}
                  disabled={busy}
                  onClick={() => capture.remove(i)}
                >
                  ✕
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="photo-bar">
        <button
          type="button"
          className="button-primary touch-target"
          data-testid="photos-done"
          disabled={busy || !capture.ready}
          onClick={onDone}
        >
          {t('done')}
        </button>
        <button
          type="button"
          className="touch-target"
          data-testid="photos-cancel"
          disabled={busy}
          onClick={capture.cancel}
        >
          {t('cancel')}
        </button>
      </div>
    </section>
  );
}
