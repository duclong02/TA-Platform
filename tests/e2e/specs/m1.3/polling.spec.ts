// T-032 (written before T-039/T-040): TC-084, FE-020 AC4 polling on a fake browser clock.
// getParseItem is answered by the real backend, but the test rewrites the status to PROCESSING
// (route.fetch + fulfil), so the item looks "held" for as long as the test wants; the backend and
// its queue are untouched. Polls come every 3 s; after 2 minutes the page shows "Still
// processing..." (upload-status data-status=STILL_PROCESSING) and stops polling. With 503
// SERVICE_UNAVAILABLE (Retry-After: 60) at the polls of 9 s and 12 s, polling keeps going and the
// 2-minute limit is neither paused nor restarted. Afterwards the real item is in the right list.
import type { Page, Route } from '@playwright/test';
import { uniquePdf } from '@tahub/synthdata';
import { API, PATH } from '../../src/api.ts';
import { expect, test } from '../../src/fixtures.ts';
import { attemptId } from '../../src/attempt.ts';
import { PATHS } from '../../src/ui.ts';
import { uploadChain } from '../../src/upload-flows.ts';
import { committed, uploadUi } from '../../src/uploads.ts';

const POLL = `**${PATH.parseItems}/*`;

interface Held {
  calls: () => number;
}

/** Answers every getParseItem as PROCESSING; `fail(n)` makes the n-th call (1-based) a 503. */
async function holdProcessing(
  page: Page,
  fail: (n: number) => boolean = () => false,
): Promise<Held> {
  let n = 0;
  await page.route(POLL, async (route: Route) => {
    if (route.request().method() !== 'GET') return route.continue();
    n++;
    if (fail(n)) {
      return route
        .fulfill({
          status: 503,
          headers: { 'Retry-After': '60', 'content-type': 'application/json' },
          json: {
            code: 'SERVICE_UNAVAILABLE',
            message_vi: 'Dịch vụ tạm thời không khả dụng (mẫu).',
            message_en: 'Service temporarily unavailable (sample).',
            details: { retryable: true },
          },
        })
        .catch(() => undefined);
    }
    let res;
    let body: Record<string, unknown>;
    try {
      res = await route.fetch();
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      return undefined; // the page or the route went away while this poll was in flight
    }
    return route
      .fulfill({
        response: res,
        json: {
          ...body,
          status: 'PROCESSING',
          reasons: [],
          draft: null,
          finishedAt: null,
          pagesRead: null,
          totalPages: null,
        },
      })
      .catch(() => undefined);
  });
  return { calls: () => n };
}

/** Upload a unique PDF; returns the parse item id. The page clock is paused right after completion. */
async function uploadAndPause(
  page: Page,
  flowStep: Parameters<typeof uploadChain>[1],
  tag: string,
): Promise<string> {
  const u = uploadUi(page);
  await flowStep('INT-006.1', async () => {
    await expect(u.navUpload, 'upload menu item (T-040)').toBeVisible({ timeout: 10_000 });
    await u.navUpload.click();
    await u.fileInput.setInputFiles({
      name: 'cv-cho.pdf',
      mimeType: 'application/pdf',
      buffer: uniquePdf(committed('cv-0003.pdf'), tag),
    });
  });
  const chain = await uploadChain(page, flowStep, () => u.submit.click());
  expect(chain.complete?.status()).toBe(202);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 100);
  return ((await chain.complete?.json()) as { parseItemId: string }).parseItemId;
}

test.describe('INT-006 polling on a fake clock', { tag: ['@M1.3', '@INT-006'] }, () => {
  test.describe.configure({ timeout: 150_000 });
  // CR-3: polls still in flight when a test ends must not fail it ("Route is already handled").
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('TC-084 polls every 3 s, shows "Still processing" after 2 minutes and stops', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('poll');
    await signIn(user.email);
    await page.clock.install();
    const held = await holdProcessing(page);
    const u = uploadUi(page);
    await openApp(PATHS.home);
    const id = await uploadAndPause(page, flowStep, `poll-${testInfo.project.name}-${attemptId()}`);

    await flowStep('INT-006.6', async () => {
      // First poll at 3 s (+/- 0.5 s), then one every 3 s.
      await page.clock.runFor(2_400);
      expect(held.calls(), 'no poll before 2.5 s').toBe(0);
      await page.clock.runFor(1_100);
      await expect.poll(held.calls).toBe(1);
      for (let k = 2; k <= 5; k++) {
        await page.clock.runFor(3_000);
        await expect.poll(held.calls).toBe(k);
      }
      // 2 minutes after the upload: "Still processing", no more polls.
      await page.clock.runFor(118_000 - 15_000);
      await expect(u.status).not.toHaveAttribute('data-status', 'STILL_PROCESSING');
      await page.clock.runFor(4_000);
      await expect(u.status).toHaveAttribute('data-status', 'STILL_PROCESSING');
      await expect(u.spinner).toHaveCount(0);
      const atLimit = held.calls();
      expect(atLimit).toBeGreaterThanOrEqual(38);
      await page.clock.runFor(60_000);
      expect(held.calls(), 'polling stopped').toBe(atLimit);
    });

    // The real item ends in the review queue or the failed list.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await expect
      .poll(
        async () =>
          (
            (await (await page.request.get(`${API}/parse-items/${id}`)).json()) as {
              status: string;
            }
          ).status,
        { timeout: 75_000 },
      )
      .toMatch(/^(PARSED|FAILED)$/);
  });

  test('TC-084 a 503 while polling neither stops polling nor pauses the 2-minute limit', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('poll-503');
    await signIn(user.email);
    await page.clock.install();
    // Polls 3 and 4 (at 9 s and 12 s) answer 503.
    const held = await holdProcessing(page, (n) => n === 3 || n === 4);
    const u = uploadUi(page);
    await openApp(PATHS.home);
    await uploadAndPause(page, flowStep, `poll503-${testInfo.project.name}-${attemptId()}`);

    await flowStep('INT-006.6', async () => {
      await page.clock.runFor(15_500);
      await expect.poll(held.calls, { message: 'a poll after each 503' }).toBe(5);
      await page.clock.runFor(102_500); // 118 s after the upload
      await expect(u.status).not.toHaveAttribute('data-status', 'STILL_PROCESSING');
      await page.clock.runFor(4_000); // 122 s: Retry-After (60 s) did not extend the limit
      await expect(u.status).toHaveAttribute('data-status', 'STILL_PROCESSING');
      const atLimit = held.calls();
      await page.clock.runFor(60_000);
      expect(held.calls(), 'polling stopped').toBe(atLimit);
    });
  });
});
