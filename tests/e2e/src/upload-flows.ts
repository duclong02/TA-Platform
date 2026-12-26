// INT-006 steps for the M1.3 specs (T-032). One press of "upload" (or Done) makes the frontend
// call createCvUpload, PUT the bytes to the signed URL(s) and call completeCvUpload in a chain; each
// helper closes its flow-step window when the awaited answer arrives, so the next call of the
// chain lands in the next step's window (as in INT-001.5 -> INT-003.1, M1.1).
import type { Page, Response, Route } from '@playwright/test';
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
 * Every listener is registered BEFORE `start` (CR-2). The storage PUTs are routed: the answer to
 * the last PUT is held until the INT-006.4 window is open, so the frontend's completeCvUpload,
 * which it sends only after that answer, can never land in the INT-006.3 window (Playwright may
 * deliver the PUT answer and the next request in one batch, before the test code runs).
 */
export async function uploadChain(
  page: Page,
  flowStep: FlowStepFn,
  start: () => Promise<void>,
): Promise<ChainResult> {
  const putResponses: Response[] = [];
  let expected: (n: number) => void = () => undefined;
  const expectedP = new Promise<number>((resolve) => (expected = resolve));
  let putsDone: () => void = () => undefined;
  const allPuts = new Promise<void>((resolve) => (putsDone = resolve));
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  let fetched = 0;
  const onResponse = (r: Response): void => {
    if (isStoragePut(r.request().method(), r.url())) putResponses.push(r);
  };
  const putRoute = async (route: Route): Promise<void> => {
    const req = route.request();
    if (!isStoragePut(req.method(), req.url())) return route.fallback();
    const res = await route.fetch();
    fetched++;
    if (fetched >= (await expectedP)) {
      putsDone();
      await released; // the INT-006.4 window is open now
    }
    await route.fulfill({ response: res }).catch(() => undefined);
  };
  page.on('response', onResponse);
  await page.route(() => true, putRoute);
  const createP = page.waitForResponse(isResponse('POST', PATH.cvUploads));
  const completeP = page.waitForResponse(isComplete, { timeout: 60_000 });
  completeP.catch(() => undefined); // not awaited when create is refused
  try {
    const create = await flowStep('INT-006.2', async () => {
      await start();
      return createP;
    });
    if (create.status() >= 400) {
      expected(Number.POSITIVE_INFINITY);
      return { create, puts: [] };
    }
    expect(create.status(), 'createCvUpload').toBe(201);
    const targets = await flowStep('INT-006.3', async () => {
      const t = ((await create.json()) as { targets: { url: string }[] }).targets;
      expected(t.length);
      await allPuts;
      return t;
    });
    const complete = await flowStep('INT-006.4', async () => {
      release();
      return completeP;
    });
    const puts = targets.map((t) => putResponses.find((x) => x.url() === t.url)) as Response[];
    for (const r of puts) expect(r?.status() ?? 0, 'storage PUT').toBeLessThan(300);
    return { create, puts, complete };
  } finally {
    release();
    page.off('response', onResponse);
    await page.unroute(() => true, putRoute).catch(() => undefined);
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
    await expect(u.spinner).toHaveCount(0);
    await expect(u.resultLink).toBeVisible();
    return (await u.status.getAttribute('data-status')) as string;
  });
}

export { isComplete };
