// INT-006 steps for the M1.3 specs (T-032). One press of "upload" (or Done) makes the frontend
// call createCvUpload, PUT the bytes to the signed URL(s) and call completeCvUpload in a chain; each
// helper closes its flow-step window when the awaited answer arrives, so the next call of the
// chain lands in the next step's window (as in INT-001.5 -> INT-003.1, M1.1).
import type { Page, Response } from '@playwright/test';
import { PATH, isResponse } from './api.ts';
import { expect, type FlowStepFn } from './fixtures.ts';
import { isStoragePut, type UploadUi } from './uploads.ts';

export interface ChainResult {
  create: Response;
  puts: Response[];
  complete?: Response;
}

const isComplete = (r: Response): boolean =>
  r.request().method() === 'POST' &&
  /^\/api\/v1\/cv-uploads\/[^/]+\/complete$/.test(new URL(r.url()).pathname);

/**
 * INT-006.2 (createCvUpload), INT-006.3 (PUT to the signed URLs) and INT-006.4 (completeCvUpload)
 * after `start` (a click on upload-submit or photos-done). Stops after INT-006.2 when the create
 * call is refused (status >= 400: the 2x branch follows in the caller).
 * Every listener is registered BEFORE `start`: a local storage PUT can finish before the test has
 * read the create answer (CR-2). Each window closes on the event of the awaited answer, and the
 * next one opens in the same turn, so the next call of the chain lands in the next window.
 */
export async function uploadChain(
  page: Page,
  flowStep: FlowStepFn,
  start: () => Promise<void>,
): Promise<ChainResult> {
  const putResponses: Response[] = [];
  let expectedPuts = -1;
  let putsDone: () => void = () => undefined;
  const allPuts = new Promise<void>((resolve) => (putsDone = resolve));
  const onResponse = (r: Response): void => {
    if (!isStoragePut(r.request().method(), r.url())) return;
    putResponses.push(r);
    if (expectedPuts >= 0 && putResponses.length >= expectedPuts) putsDone();
  };
  page.on('response', onResponse);
  const createP = page.waitForResponse(isResponse('POST', PATH.cvUploads));
  const completeP = page.waitForResponse(isComplete, { timeout: 60_000 });
  completeP.catch(() => undefined); // not awaited when create is refused
  try {
    const create = await flowStep('INT-006.2', async () => {
      await start();
      return createP;
    });
    if (create.status() >= 400) return { create, puts: [] };
    expect(create.status(), 'createCvUpload').toBe(201);
    const puts = await flowStep('INT-006.3', async () => {
      const targets = ((await create.json()) as { targets: { url: string }[] }).targets;
      expectedPuts = targets.length;
      if (putResponses.length >= expectedPuts) putsDone();
      await allPuts;
      const out = targets.map((t) => putResponses.find((x) => x.url() === t.url));
      for (const r of out) expect(r?.status() ?? 0, 'storage PUT').toBeLessThan(300);
      return out as Response[];
    });
    const complete = await flowStep('INT-006.4', () => completeP);
    return { create, puts, complete };
  } finally {
    page.off('response', onResponse);
  }
}

/** INT-006.6: the page polls getParseItem until the item is no longer PROCESSING. */
export async function waitForResult(
  page: Page,
  flowStep: FlowStepFn,
  u: UploadUi,
  timeoutMs = 75_000,
): Promise<string> {
  return flowStep('INT-006.6', async () => {
    await expect(u.status).toHaveAttribute('data-status', /^(PARSED|FAILED)$/, {
      timeout: timeoutMs,
    });
    await page.waitForLoadState('networkidle');
    return (await u.status.getAttribute('data-status')) as string;
  });
}

export { isComplete };
