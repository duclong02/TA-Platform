// T-032 (written before T-034/T-069/T-040): TC-083, phone capture (FE-020 AC2, BE-030 AC4, BR-014).
// Runs in the mobile profiles only. Four synthetic page photos ("TRANG n/4", @tahub/synthdata
// pageJpegs) go through the file input of "Take photos" (capture=environment); page 3 is moved to
// the front and page 4 removed; Done sends ONE capture of 3 photos in the new order: the
// createCvUpload `files[]`, and the bytes PUT to target i, follow the thumbnails. Thumbnail
// controls and Done are at least 44 x 44 px (P-07). Cancel discards the photos without a call.
// TC-085 (photo part): an 11th photo is refused (TOO_MANY_PAGES, on the page or at createCvUpload).
import { createHash } from 'node:crypto';
import { pageJpegs } from '@tahub/synthdata';
import type { Locator } from '@playwright/test';
import { API, PATH, countCalls } from '../../src/api.ts';
import { expect, test } from '../../src/fixtures.ts';
import { attemptId } from '../../src/attempt.ts';
import { PATHS } from '../../src/ui.ts';
import { uploadChain, waitForResult } from '../../src/upload-flows.ts';
import { uploadUi, type UploadFile } from '../../src/uploads.ts';

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

async function expectTouchTarget(l: Locator, what: string): Promise<void> {
  const box = await l.boundingBox();
  expect(box, `${what} is laid out`).not.toBeNull();
  expect(box?.width ?? 0, `${what} width >= 44 px`).toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0, `${what} height >= 44 px`).toBeGreaterThanOrEqual(44);
}

async function photos(n: number, tag: string): Promise<UploadFile[]> {
  return (await pageJpegs(n, tag)).map((buffer, i) => ({
    name: `trang-${i + 1}.jpg`,
    mimeType: 'image/jpeg',
    buffer,
  }));
}

test.describe('INT-006 take photos on a phone', { tag: ['@M1.3', '@INT-006'] }, () => {
  test.describe.configure({ timeout: 150_000 });
  // eslint-disable-next-line no-empty-pattern -- Playwright needs the destructuring form
  test.beforeEach(({}, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile-'), 'phone capture: mobile profiles only');
  });

  test('TC-083 take 4 photos, move page 3 first, remove page 4, Done: one CV of 3 pages in that order', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('photos');
    await signIn(user.email);
    const u = uploadUi(page);
    const shots = await photos(4, `photos-${testInfo.project.name}-${attemptId()}`);
    await openApp(PATHS.home);

    await flowStep('INT-006.1', async () => {
      await expect(u.navUpload, 'upload menu item (T-040)').toBeVisible({ timeout: 10_000 });
      await u.navUpload.click();
      await u.takePhotos.click();
      await expect(u.photoInput).toHaveAttribute('capture', 'environment');
      await expect(u.photoInput).toHaveAttribute('accept', /image\//);
      for (const s of shots) await u.photoInput.setInputFiles(s);
      await expect(u.thumbs).toHaveCount(4);
      // Page 3 to the front: [3, 1, 2, 4]; then remove page 4: [3, 1, 2].
      await u.thumb(2).getByTestId('photo-move-up').click();
      await u.thumb(1).getByTestId('photo-move-up').click();
      await u.thumb(3).getByTestId('photo-remove').click();
      await expect(u.thumbs).toHaveCount(3);
      const names = await u.thumbs.evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-file-name')),
      );
      expect(names).toEqual(['trang-3.jpg', 'trang-1.jpg', 'trang-2.jpg']);
      const first = u.thumb(0);
      await expectTouchTarget(first.getByTestId('photo-move-up'), 'move up');
      await expectTouchTarget(first.getByTestId('photo-move-down'), 'move down');
      await expectTouchTarget(first.getByTestId('photo-remove'), 'remove');
      await expectTouchTarget(u.done, 'Done');
    });

    const order = [shots[2], shots[0], shots[1]] as UploadFile[];
    const chain = await uploadChain(page, flowStep, () => u.done.click());
    expect(chain.create.request().postDataJSON()).toMatchObject({
      kind: 'photos',
      files: order.map((s) => ({
        fileName: s.name,
        mimeType: 'image/jpeg',
        sizeBytes: s.buffer.length,
      })),
    });
    const targets = ((await chain.create.json()) as { targets: { index: number; url: string }[] })
      .targets;
    expect(targets.map((t) => t.index)).toEqual([0, 1, 2]);
    for (const t of targets) {
      const put = chain.puts.find((p) => p.url() === t.url);
      const body = put?.request().postDataBuffer();
      expect(body && sha(body), `target ${t.index} carries photo ${t.index} of the new order`).toBe(
        sha((order[t.index] as UploadFile).buffer),
      );
    }
    expect(chain.complete?.status()).toBe(202);
    const id = ((await chain.complete?.json()) as { parseItemId: string }).parseItemId;
    // BE-030 AC4: one CV file with 3 pages. The pages hold too few words to be a CV: FAILED.
    expect(await waitForResult(page, flowStep, u)).toMatch(/^(PARSED|FAILED)$/);
    const item = (await (await page.request.get(`${API}/parse-items/${id}`)).json()) as {
      cvFile: { pages?: number };
    };
    expect(item.cvFile.pages).toBe(3);
  });

  test('TC-083 Cancel before Done discards the photos without any call', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('photos-cancel');
    await signIn(user.email);
    const u = uploadUi(page);
    const creates = countCalls(page, 'POST', PATH.cvUploads);
    await openApp(PATHS.home);
    await flowStep('INT-006.1', async () => {
      await expect(u.navUpload, 'upload menu item (T-040)').toBeVisible({ timeout: 10_000 });
      await u.navUpload.click();
      await u.takePhotos.click();
      for (const s of await photos(2, `cancel-${testInfo.project.name}-${attemptId()}`))
        await u.photoInput.setInputFiles(s);
      await expect(u.thumbs).toHaveCount(2);
      await u.cancel.click();
      await expect(u.thumbs).toHaveCount(0);
    });
    expect(creates.count()).toBe(0);
  });

  test('TC-085 an 11th photo in one capture is refused with TOO_MANY_PAGES', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('photos-11');
    await signIn(user.email);
    const u = uploadUi(page);
    const shots = await photos(11, `eleven-${testInfo.project.name}-${attemptId()}`);
    await openApp(PATHS.home);
    await flowStep('INT-006.1', async () => {
      await expect(u.navUpload, 'upload menu item (T-040)').toBeVisible({ timeout: 10_000 });
      await u.navUpload.click();
      await u.takePhotos.click();
      for (const s of shots.slice(0, 10)) await u.photoInput.setInputFiles(s);
      await expect(u.thumbs).toHaveCount(10);
    });
    // Either the page refuses the 11th photo, or the backend refuses the capture at create.
    const refusedOnPage = await (async () => {
      if (await u.photoInput.isDisabled()) return true;
      await u.photoInput.setInputFiles(shots[10] as UploadFile);
      return (await u.thumbs.count()) === 10;
    })();
    if (refusedOnPage) {
      await expect(u.error).toHaveAttribute('data-code', 'TOO_MANY_PAGES');
      return;
    }
    const chain = await uploadChain(page, flowStep, () => u.done.click());
    expect(chain.create.status()).toBe(400);
    await flowStep('INT-006.2x', async () => {
      await expect(u.error).toHaveAttribute('data-code', 'TOO_MANY_PAGES');
    });
  });
});
