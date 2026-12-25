// T-043 (written before T-044..T-047): TC-091 the whole path from upload to talent.
// A CV uploaded in the UI ends PARSED (INT-006.5p) and the TA continues in the review queue
// (INT-006.5p -> INT-007.1, in the M1.4 gate per decision #29), opens it and approves it; an
// encrypted PDF ends FAILED (INT-006.5f) and the TA continues in the failed list
// (INT-006.5f -> INT-008.1) and enters it by hand; a 3-photo capture (seeded through the real
// upload chain) is reviewed as one draft with a 3-page CV file and approved.
import type { Page, Request } from '@playwright/test';
import { simpleCvPhotos, uniquePdf, uniquePhone } from '@tahub/synthdata';
import { attemptId } from '../../src/attempt.ts';
import { expect, test, type FlowStepFn } from '../../src/fixtures.ts';
import { APPROVE_RE, RESOLVE_RE, getParseItem, reviewUi, seedParseItem } from '../../src/review.ts';
import {
  fillTalent,
  openDraft,
  openFailedItem,
  openFailedList,
  openQueue,
  uniqueCv,
} from '../../src/review-flows.ts';
import { getTalent } from '../../src/talents.ts';
import { PATHS } from '../../src/ui.ts';
import { uploadChain, waitForResult } from '../../src/upload-flows.ts';
import { generatedEdge, uploadUi, type UploadFile, type UploadUi } from '../../src/uploads.ts';

const post =
  (re: RegExp) =>
  (r: { request(): Request; url(): string }): boolean =>
    r.request().method() === 'POST' && re.test(new URL(r.url()).pathname);

/** INT-006.1..INT-006.6 in the UI; returns the new parse item's id. */
async function uploadInUi(
  page: Page,
  flowStep: FlowStepFn,
  u: UploadUi,
  file: UploadFile,
): Promise<string> {
  await flowStep('INT-006.1', async () => {
    await expect(u.navUpload).toBeVisible({ timeout: 10_000 });
    await u.navUpload.click();
    await expect(u.fileInput).toBeAttached();
    await u.fileInput.setInputFiles(file);
    await expect(u.fileName).toContainText(file.name);
  });
  const chain = await uploadChain(page, flowStep, () => u.submit.click());
  expect(chain.complete?.status()).toBe(202);
  await waitForResult(page, flowStep, u);
  return ((await chain.complete?.json()) as { parseItemId: string }).parseItemId;
}

test.describe('TC-091 from upload to talent', { tag: ['@M1.4', '@INT-007', '@INT-008'] }, () => {
  test.describe.configure({ timeout: 240_000 });

  test('TC-091 an uploaded CV is approved from the queue', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('journey');
    await signIn(user.email);
    const up = uploadUi(page);
    const u = reviewUi(page);
    const p = testInfo.project.name;

    // PARSED: upload, see the result, continue in the review queue, open, approve.
    await openApp(PATHS.home);
    const parsedId = await uploadInUi(page, flowStep, up, uniqueCv('journey', p).file);
    await flowStep('INT-006.5p', async () => {
      await expect(up.status).toHaveAttribute('data-status', 'PARSED');
      await expect(up.resultLink).toBeVisible();
    });
    await openQueue(page, flowStep, u);
    // Newest first is TC-086; other workers may add drafts meanwhile, so only "listed" here.
    await expect(u.reviewRow(parsedId)).toBeVisible();
    await openDraft(page, flowStep, u, parsedId);
    const approved = await flowStep('INT-007.4', async () => {
      const res = page.waitForResponse(post(APPROVE_RE));
      await u.approve.click();
      const r = await res;
      expect(r.status()).toBe(200);
      await expect(u.approved).toBeVisible();
      return (await r.json()) as { talentId: string };
    });
    expect((await getTalent(page.request, approved.talentId)).reviewStatus).toBe('checked');
  });

  // One upload flow per test (as in M1.3), so the graph sees each INT-006 run in order.
  test('TC-091 an unreadable uploaded CV is entered by hand from the failed list', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('journey-failed');
    await signIn(user.email);
    const up = uploadUi(page);
    const u = reviewUi(page);
    const p = testInfo.project.name;
    const tag = `${p}-${attemptId()}`;

    // FAILED: an encrypted PDF; continue in the failed list, enter by hand.
    await openApp(PATHS.home);
    const failedId = await uploadInUi(page, flowStep, up, {
      name: 'encrypted.pdf',
      mimeType: 'application/pdf',
      buffer: uniquePdf(await generatedEdge('encrypted-password.pdf'), `journey-${tag}`),
    });
    await flowStep('INT-006.5f', async () => {
      await expect(up.status).toHaveAttribute('data-status', 'FAILED');
      await expect(up.reasons.locator('[data-code="FILE_UNREADABLE"]')).toBeVisible();
    });
    await openFailedList(page, flowStep, u);
    await openFailedItem(page, flowStep, u, failedId);
    const resolved = await flowStep('INT-008.3', async () => {
      await fillTalent(page, u, {
        fullName: 'Đỗ Thị Nhập Tay',
        phone: uniquePhone(`journey-${tag}`),
      });
      const res = page.waitForResponse(post(RESOLVE_RE));
      await u.resolveSave.click();
      const r = await res;
      expect(r.status()).toBe(200);
      await expect(u.resolveDone).toBeVisible();
      return (await r.json()) as { talentId: string; status: string };
    });
    expect(resolved.status).toBe('RESOLVED_MANUALLY');
    expect((await getParseItem(page.request, failedId)).talentId).toBe(resolved.talentId);
  });

  test('TC-091 a 3-photo capture is one draft with a 3-page CV file and is approved', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    test.slow(); // OCR of three photo pages
    const user = await newUser('journey-photos');
    await signIn(user.email);
    const u = reviewUi(page);
    const p = testInfo.project.name;
    const { cv } = uniqueCv('journey-photos', p);
    const photos = await simpleCvPhotos({ ...cv, pages: 3 }, `photos-${p}-${attemptId()}`);
    const item = await seedParseItem(
      page.request,
      photos.map((buffer, i) => ({ name: `page-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer })),
      150_000,
    );
    expect(item.status, 'the capture is PARSED').toBe('PARSED');
    expect(item.cvFile.pages).toBe(3);
    await openApp(PATHS.home);
    await openQueue(page, flowStep, u);
    await openDraft(page, flowStep, u, item.id);
    await expect(u.fullName).toHaveValue(cv.fullName);
    await flowStep('INT-007.4', async () => {
      const res = page.waitForResponse(post(APPROVE_RE));
      await u.approve.click();
      expect((await res).status()).toBe(200);
      await expect(u.approved).toBeVisible();
    });
  });
});
