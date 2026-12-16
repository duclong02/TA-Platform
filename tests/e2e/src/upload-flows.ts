// INT-006 steps for the M1.3 specs (T-032). One press of "upload" (or Done) makes the frontend
// call createCvUpload, PUT the bytes to the signed URL(s) and call completeCvUpload in a chain; each
// helper closes its flow-step window when the awaited answer arrives, so the next call of the
// chain lands in the next step's window (as in INT-001.5 -> INT-003.1, M1.1).
import type { Page, Response } from '@playwright/test';
import { PATH, isResponse } from './api.ts';
import { expect, type FlowStepFn } from './fixtures.ts';
import type { UploadUi } from './uploads.ts';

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
 */
export async function uploadChain(
  page: Page,
  flowStep: FlowStepFn,
  start: () => Promise<void>,
): Promise<ChainResult> {
  const create = await flowStep('INT-006.2', async () => {
    const res = page.waitForResponse(isResponse('POST', PATH.cvUploads));
    await start();
    return res;
  });
  if (create.status() >= 400) return { create, puts: [] };
  expect(create.status(), 'createCvUpload').toBe(201);
  const targets = ((await create.json()) as { targets: { url: string }[] }).targets;
  const puts = await flowStep('INT-006.3', async () => {
    // All waits are registered at once: the browser may send the PUTs in parallel.
    const out = await Promise.all(
      targets.map((t) =>
        page.waitForResponse((x) => x.request().method() === 'PUT' && x.url() === t.url),
      ),
    );
    for (const r of out) expect(r.status(), 'storage PUT').toBeLessThan(300);
    return out;
  });
  const complete = await flowStep('INT-006.4', () => page.waitForResponse(isComplete));
  return { create, puts, complete };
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
