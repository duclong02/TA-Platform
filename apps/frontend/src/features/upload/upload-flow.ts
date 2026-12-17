// INT-006 steps 2-4 and 6 without React: createCvUpload -> PUT the bytes to each signed target ->
// completeCvUpload, then getParseItem every 3 s for at most 2 minutes. The storage PUT goes straight
// to the presigned URL (never through /api), without cookies, with exactly the returned headers and
// the file's bytes unchanged as the body (the browser sets Content-Length from it, G2-19).
import type { components } from '@tahub/contracts';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, runOnce, type Outcome, type Sleep } from '@/shell/api/useApiQuery';

import type { ConsentSource } from '@/features/talents/consent';

export type { ConsentSource };
export type UploadTarget = components['schemas']['UploadTarget'];
export type CompleteUploadResponse = components['schemas']['CompleteUploadResponse'];
export type ParseItem = components['schemas']['ParseItem'];
export type UploadKind = 'document' | 'photos';

/** FE-020 AC1: 10 MB per file; each photo counts as one file. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** BE-030 AC4: one capture holds at most 10 photos. */
export const MAX_PHOTOS = 10;
/** FE-020 AC4: poll every 3 s, give up waiting after 2 minutes. */
export const POLL_INTERVAL_MS = 3_000;
export const POLL_LIMIT_MS = 120_000;

/** Where "Try again" picks up: a new upload, or the same upload's completion (idempotent). */
export type Resume = { step: 'create' } | { step: 'complete'; uploadId: string };

/** The bytes could not be stored at the signed URL (no API answer to show). */
export type StorageFailure = { kind: 'storage' };
export type UploadFailure = ApiFailure | StorageFailure;

export type UploadOutcome =
  | { ok: true; result: CompleteUploadResponse }
  | { ok: false; failure: UploadFailure; resume: Resume };

/** Headers the browser sets itself (and refuses from scripts). */
const BROWSER_SET_HEADERS = new Set(['content-length', 'host']);

export function putHeaders(target: UploadTarget): Record<string, string> {
  return Object.fromEntries(
    Object.entries(target.headers).filter(([k]) => !BROWSER_SET_HEADERS.has(k.toLowerCase())),
  );
}

async function fileBytes(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Response(file).arrayBuffer();
}

async function putFile(target: UploadTarget, file: File): Promise<boolean> {
  try {
    const res = await globalThis.fetch(target.url, {
      method: 'PUT',
      headers: putHeaders(target),
      // The file's own bytes, unchanged (same length as the signed `sizeBytes`). Sent as bytes
      // rather than as the Blob so the request body is inspectable in browser tooling (TC-082/083).
      body: await fileBytes(file),
      credentials: 'omit',
      mode: 'cors',
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The `files[]` of createCvUpload, in TA's order. An empty `File.type` is sent as "" (G2-19). */
export function describeFiles(files: readonly File[]) {
  return files.map((f) => ({ fileName: f.name, mimeType: f.type || '', sizeBytes: f.size }));
}

export async function runUpload({
  kind,
  files,
  consentSource,
  resume = { step: 'create' },
  sleep,
  onUnavailable,
}: {
  kind: UploadKind;
  files: readonly File[];
  consentSource: ConsentSource;
  resume?: Resume;
  sleep?: Sleep;
  /** A 503: the banner shows while the one automatic retry waits (FE-020 AC7). */
  onUnavailable?: () => void;
}): Promise<UploadOutcome> {
  let uploadId: string;
  if (resume.step === 'create') {
    const created = await loadWithOneRetry(
      () =>
        apiClient().POST('/cv-uploads', {
          body: { kind, files: describeFiles(files), consentSource },
        }),
      { sleep, onUnavailable },
    );
    if (!created.ok) return { ok: false, failure: created.failure, resume };
    uploadId = created.data.uploadId;
    const stored = await Promise.all(
      created.data.targets.map((t) => {
        const file = files[t.index];
        return file ? putFile(t, file) : Promise.resolve(false);
      }),
    );
    if (stored.length !== files.length || stored.some((ok) => !ok)) {
      return { ok: false, failure: { kind: 'storage' }, resume: { step: 'create' } };
    }
  } else {
    uploadId = resume.uploadId;
  }
  const completed = await loadWithOneRetry(
    () =>
      apiClient().POST('/cv-uploads/{uploadId}/complete', {
        params: { path: { uploadId } },
      }),
    { sleep, onUnavailable },
  );
  if (!completed.ok) {
    return { ok: false, failure: completed.failure, resume: { step: 'complete', uploadId } };
  }
  return { ok: true, result: completed.data };
}

export const fetchParseItem = (id: string): Promise<Outcome<ParseItem>> =>
  runOnce(() =>
    apiClient().GET('/parse-items/{parseItemId}', { params: { path: { parseItemId: id } } }),
  );

/**
 * INT-006.6: getParseItem every `intervalMs` until the item is no longer PROCESSING; after
 * `limitMs` from the start `onStillProcessing` and no more polls. A failed poll (503 included) is
 * ignored: polling goes on and the limit keeps counting from the start (FE-020 AC4, Default (CTO)).
 * Returns `stop`.
 */
export function startPolling({
  parseItemId,
  onResult,
  onStillProcessing,
  intervalMs = POLL_INTERVAL_MS,
  limitMs = POLL_LIMIT_MS,
  fetchItem = fetchParseItem,
}: {
  parseItemId: string;
  onResult: (item: ParseItem) => void;
  onStillProcessing: () => void;
  intervalMs?: number;
  limitMs?: number;
  fetchItem?: (id: string) => Promise<Outcome<ParseItem>>;
}): () => void {
  let stopped = false;
  const started = Date.now();
  const stop = () => {
    stopped = true;
    clearTimeout(limit);
    clearInterval(interval);
  };
  // The limit is set first: when it falls on the same instant as a poll, it wins and no request is
  // sent at (or after) the limit.
  const limit = setTimeout(() => {
    if (stopped) return;
    stop();
    onStillProcessing();
  }, limitMs);
  // A fixed interval (not a chain of timeouts), so a slow or failed answer never shifts the polls.
  const interval = setInterval(() => {
    if (stopped || Date.now() - started >= limitMs) return;
    void fetchItem(parseItemId).then((outcome) => {
      if (stopped || !outcome.ok || outcome.data.status === 'PROCESSING') return;
      stop();
      onResult(outcome.data);
    });
  }, intervalMs);
  return stop;
}

/** The photo a 400 IMAGE_TOO_LARGE / UPLOAD_UNREADABLE names (`details.photoIndex`), if any. */
export function failedPhotoIndex(failure: UploadFailure): number | undefined {
  if (failure.kind !== 'http' || !failure.body) return undefined;
  const { code, details } = failure.body;
  if (code !== 'IMAGE_TOO_LARGE' && code !== 'UPLOAD_UNREADABLE') return undefined;
  const index = (details as { photoIndex?: unknown } | undefined)?.photoIndex;
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : undefined;
}
