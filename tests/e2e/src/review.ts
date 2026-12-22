// M1.4 harness (T-043): seeding parse items through the real upload chain (API set-up, not flow
// evidence), holding answers so each flow step gets its own window, and the selector contract of
// the review queue, the review screen, the failed list and manual entry for the frontend
// (T-046, T-047). All ids are `data-testid` unless said otherwise.
//
//   nav                      a[href="/review"] (review queue) and a[href="/failed"] (failed list)
//                            for every signed-in user
//   /review (FE-021 AC1)     review-table; review-row per PARSED draft, newest first, with
//                            data-item-id=<parse item id> and a link to /review/item?id=<id>;
//                            cells review-name (draft name), review-uploaded-at,
//                            review-uploaded-by, review-duplicates (shown when the draft has
//                            possible duplicates); review-empty (empty state)
//   /review/item?id= (FE-021 AC2..AC4)
//                            cv-preview (iframe/object/embed whose src is the signed link) or
//                            cv-preview-unavailable; the draft in the talent form of M1.2
//                            (field-fullName, field-headline, section-contacts with group-item /
//                            [data-field=type|value] / group-add ...), consent-source;
//                            review-approve; review-back (Back: back to the queue, nothing
//                            saved); review-partial-notice when pagesRead < totalPages;
//                            the duplicate panel of M1.2 (duplicate-panel, duplicate-match
//                            [data-talent-id], duplicate-merge-target (radio inside each match),
//                            duplicate-take-field, duplicate-merge (disabled until a target is
//                            picked), duplicate-keep-separate) when matches exist;
//                            review-conflict (role=alert) on 409 VERSION_CONFLICT;
//                            after approval: review-approved with review-talent-link
//                            (/talents/view?id=<talent id>); the page does NOT reload the queue
//                            by itself after an approval or a conflict (the user presses Back)
//   /failed (FE-022 AC1)     failed-table; failed-row per FAILED item, newest first, with
//                            data-item-id and a link to /failed/item?id=<id>; failed-reasons
//                            with one child per reason: [data-code=<FailedReasonCode>] showing
//                            message_vi / message_en for the UI language (follows the language
//                            switch); failed-uploaded-at; failed-empty
//   /failed/item?id= (FE-022 AC2..AC5)
//                            cv-preview or cv-preview-unavailable (+ failed-reasons); an EMPTY
//                            talent form (same ids as above), consent-source; resolve-save;
//                            the duplicate panel on 409 DUPLICATE_DECISION_REQUIRED (AC4);
//                            resolve-conflict (role=alert, "Already resolved by <user>") on 409
//                            VERSION_CONFLICT; failed-back (Back to the list, which is fetched
//                            again without the item, AC5; nothing saved);
//                            resolve-done with resolve-talent-link after saving.
//                            No discard, retry or replace control (AC3, Q-038).
// Approve with matches and no decision may either send the call (409 -> panel) or be blocked with
// the panel shown; both are accepted. Approve / resolve bodies carry `version` and, after a
// choice, `duplicateDecision` {decision, acknowledgedMatchIds, mergeIntoTalentId}.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, Locator, Page, Request, Route } from '@playwright/test';
import { API } from './api.ts';
import { APP_ORIGIN, STORAGE_DIR } from './env.ts';
import type { UploadFile } from './uploads.ts';

export const REVIEW_PATH = '/review';
export const FAILED_PATH = '/failed';

export const PARSE_ITEM_RE = /^\/api\/v1\/parse-items\/[^/]+$/;
export const LIST_ITEMS_RE = /^\/api\/v1\/parse-items$/;
export const CV_LINK_RE = /^\/api\/v1\/cv-files\/[^/]+\/link$/;
export const APPROVE_RE = /^\/api\/v1\/parse-items\/[^/]+\/approve$/;
export const RESOLVE_RE = /^\/api\/v1\/parse-items\/[^/]+\/resolve-manually$/;

export function reviewUi(page: Page) {
  return {
    navReview: page.locator('nav a[href="/review"]'),
    navFailed: page.locator('nav a[href="/failed"]'),
    reviewTable: page.getByTestId('review-table'),
    reviewRows: page.getByTestId('review-row'),
    reviewRow: (id: string): Locator =>
      page.locator(`[data-testid="review-row"][data-item-id="${id}"]`),
    preview: page.getByTestId('cv-preview'),
    previewUnavailable: page.getByTestId('cv-preview-unavailable'),
    approve: page.getByTestId('review-approve'),
    back: page.getByTestId('review-back'),
    partialNotice: page.getByTestId('review-partial-notice'),
    reviewConflict: page.getByTestId('review-conflict'),
    approved: page.getByTestId('review-approved'),
    talentLink: page.getByTestId('review-talent-link'),
    failedTable: page.getByTestId('failed-table'),
    failedRows: page.getByTestId('failed-row'),
    failedRow: (id: string): Locator =>
      page.locator(`[data-testid="failed-row"][data-item-id="${id}"]`),
    failedReasons: page.getByTestId('failed-reasons'),
    resolveSave: page.getByTestId('resolve-save'),
    failedBack: page.getByTestId('failed-back'),
    resolveConflict: page.getByTestId('resolve-conflict'),
    resolveDone: page.getByTestId('resolve-done'),
    resolveTalentLink: page.getByTestId('resolve-talent-link'),
    fullName: page.getByTestId('field-fullName'),
    consentSource: page.getByTestId('consent-source'),
    duplicatePanel: page.getByTestId('duplicate-panel'),
    duplicateMatch: (id: string): Locator =>
      page.locator(`[data-testid="duplicate-match"][data-talent-id="${id}"]`),
    mergeTarget: (id: string): Locator =>
      page
        .locator(`[data-testid="duplicate-match"][data-talent-id="${id}"]`)
        .getByTestId('duplicate-merge-target'),
    merge: page.getByTestId('duplicate-merge'),
    keepSeparate: page.getByTestId('duplicate-keep-separate'),
  };
}

export interface ParseItem {
  id: string;
  status: string;
  version: number;
  reasons: { code: string; message_vi: string; message_en: string }[];
  cvFile: { id: string; pages: number | null };
  draft: { fullName?: string | null } | null;
  possibleDuplicates: { talentId: string }[];
  talentId?: string | null;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Set-up: upload through the API (create, PUT to the signed URL(s), complete) and wait until the
 * item is PARSED or FAILED. `files` > 1 = one photo capture (kind `photos`). The files must be
 * new (unique per run): a repeated file answers 200 DUPLICATE_FILE, which this refuses.
 */
export async function seedParseItem(
  req: APIRequestContext,
  files: UploadFile[],
  timeoutMs = 90_000,
): Promise<ParseItem & { sha256: string }> {
  const origin = { Origin: APP_ORIGIN };
  const created = await req.post(`${API}/cv-uploads`, {
    headers: origin,
    data: {
      kind: files.length > 1 ? 'photos' : 'document',
      files: files.map((f) => ({
        fileName: f.name,
        mimeType: f.mimeType,
        sizeBytes: f.buffer.length,
      })),
      consentSource: 'job_portal',
    },
  });
  if (created.status() !== 201)
    throw new Error(`set-up createCvUpload: ${created.status()} ${await created.text()}`);
  const up = (await created.json()) as {
    uploadId: string;
    targets: { index: number; url: string; headers: Record<string, string> }[];
  };
  for (const t of up.targets) {
    const file = files[t.index] as UploadFile;
    const headers = Object.fromEntries(
      Object.entries(t.headers).filter(([k]) => k.toLowerCase() !== 'content-length'),
    );
    const put = await req.put(t.url, { headers, data: file.buffer });
    if (put.status() >= 300) throw new Error(`set-up storage PUT: ${put.status()}`);
  }
  const done = await req.post(`${API}/cv-uploads/${up.uploadId}/complete`, { headers: origin });
  if (done.status() !== 202)
    throw new Error(`set-up completeCvUpload: ${done.status()} (202 expected)`);
  const { parseItemId } = (await done.json()) as { parseItemId: string };
  const until = Date.now() + timeoutMs;
  for (;;) {
    const item = await getParseItem(req, parseItemId);
    if (item.status !== 'PROCESSING') {
      const sha256 = createHash('sha256')
        .update((files[0] as UploadFile).buffer)
        .digest('hex');
      return { ...item, sha256 };
    }
    if (Date.now() > until) throw new Error(`set-up: item ${parseItemId} still PROCESSING`);
    await sleep(500);
  }
}

export async function getParseItem(req: APIRequestContext, id: string): Promise<ParseItem> {
  const r = await req.get(`${API}/parse-items/${id}`);
  if (r.status() !== 200) throw new Error(`set-up getParseItem: ${r.status()}`);
  return (await r.json()) as ParseItem;
}

/**
 * TC-090 (a): remove the stored CV file (and any rendition, and its metadata) from the local
 * storage stand-in (STORAGE_LOCAL_DIR/<bucket>/cv/<sha256>.*). Returns the number of files removed;
 * the caller expects at least one.
 */
export function removeStoredCv(sha256: string): number {
  let n = 0;
  if (!existsSync(STORAGE_DIR)) return 0;
  for (const bucket of readdirSync(STORAGE_DIR, { withFileTypes: true })) {
    if (!bucket.isDirectory()) continue;
    const dir = join(STORAGE_DIR, bucket.name, 'cv');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (f.startsWith(`${sha256}.`)) {
        rmSync(join(dir, f), { force: true });
        n++;
      }
    }
  }
  return n;
}

/** Predicate on a request: method and API path (no query) by regex. */
export function isCall(method: string, pathRe: RegExp): (r: Request) => boolean {
  return (r) => r.method() === method && pathRe.test(new URL(r.url()).pathname);
}

/**
 * Holds the answer to the first request matching `match` until `release()`. Use it when the
 * frontend sends the next call of a flow right after that answer: the answer arrives (`arrived`)
 * inside one step's window and is handed to the page only once the next window is open.
 */
export async function holdAnswer(
  page: Page,
  match: (r: Request) => boolean,
): Promise<{ arrived: Promise<void>; release: () => void; dispose: () => Promise<void> }> {
  let arrive: () => void = () => undefined;
  const arrived = new Promise<void>((r) => (arrive = r));
  let release: () => void = () => undefined;
  const released = new Promise<void>((r) => (release = r));
  let used = false;
  const handler = async (route: Route): Promise<void> => {
    if (used || !match(route.request())) return route.fallback();
    used = true;
    const res = await route.fetch();
    arrive();
    await released;
    await route.fulfill({ response: res }).catch(() => undefined);
  };
  await page.route(() => true, handler);
  return {
    arrived,
    release,
    dispose: async () => {
      release();
      await page.unroute(() => true, handler).catch(() => undefined);
    },
  };
}
