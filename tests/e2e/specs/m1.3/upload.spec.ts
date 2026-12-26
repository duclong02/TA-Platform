// T-032 (written before T-033...T-040): INT-006 upload a CV and follow it to the result.
// TC-082: choose (and drag) a synthetic PDF: Processing, then Parsed without a reload (FE-020 AC4;
// calls createCvUpload, a storage PUT, completeCvUpload, getParseItem repeated); the same file
// again shows the existing item (AC5); a file over 10 MB is blocked in the browser with its name
// (AC1). The storage PUT goes straight to the signed URL, without a cookie (originGuard, TC-018:
// this test runs in the mobile profiles too, which is the upload part of TC-018).
// TC-085: rejected uploads and duplicates: a ZIP (400 UPLOAD_TYPE_NOT_ALLOWED at createCvUpload,
// 2x), a fake PDF (passes create, 400 UPLOAD_TYPE_NOT_ALLOWED at completeCvUpload, 4r), a file
// uploaded before (200 DUPLICATE_FILE, 4s); each message is the code's own text; no new parse item.
// A CV without any contact ends FAILED / CONTACT_MISSING (INT-006.5f, BE-032 AC2).
import { exeAsPdf, uniquePdf, zipFile } from '@tahub/synthdata';
import { PATH, countCalls, type ApiErrorBody } from '../../src/api.ts';
import { expect, test, type FlowStepFn } from '../../src/fixtures.ts';
import { attemptId } from '../../src/attempt.ts';
import { PATHS } from '../../src/ui.ts';
import { uploadChain, waitForResult } from '../../src/upload-flows.ts';
import {
  MB10,
  committed,
  apiUpload,
  dropFile,
  generatedCv,
  uploadUi,
  type UploadFile,
  type UploadUi,
} from '../../src/uploads.ts';
import type { Page } from '@playwright/test';

const PDF = 'application/pdf';

function tagOf(project: string, what: string): string {
  return `${what}-${project}-${attemptId()}`;
}

/** INT-006.1 by the menu: the upload page opens and the file is chosen. */
async function chooseFile(
  page: Page,
  flowStep: FlowStepFn,
  u: UploadUi,
  file: UploadFile,
  viaMenu = true,
): Promise<void> {
  await flowStep('INT-006.1', async () => {
    if (viaMenu)
      await expect(u.navUpload, 'upload menu item (T-040)').toBeVisible({ timeout: 10_000 });
    await u.navUpload.click();
    await expect(u.fileInput).toBeAttached();
    await expect(u.consentSource).toHaveValue('job_portal');
    await u.fileInput.setInputFiles(file);
    await expect(u.fileName).toContainText(file.name);
  });
}

test.describe('INT-006 upload a CV', { tag: ['@M1.3', '@INT-006'] }, () => {
  test.describe.configure({ timeout: 150_000 });

  test('TC-082 TC-018 choose a PDF: Processing, then Parsed without a reload', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('upload');
    await signIn(user.email);
    const u = uploadUi(page);
    const polls = countCalls(page, 'GET', `${PATH.parseItems}/`);
    const file: UploadFile = {
      name: 'cv-mau.pdf',
      mimeType: PDF,
      buffer: uniquePdf(committed('cv-0000.pdf'), tagOf(testInfo.project.name, 'parsed')),
    };

    await openApp(PATHS.home);
    await chooseFile(page, flowStep, u, file);
    const chain = await uploadChain(page, flowStep, () => u.submit.click());
    const sent = chain.create.request().postDataJSON() as {
      kind: string;
      files: { fileName: string; mimeType: string; sizeBytes: number }[];
      consentSource: string;
    };
    expect(sent).toMatchObject({
      kind: 'document',
      consentSource: 'job_portal',
      files: [{ fileName: 'cv-mau.pdf', mimeType: PDF, sizeBytes: file.buffer.length }],
    });
    // The bytes go to the signed URL unchanged, not through the API origin.
    const put = chain.puts[0];
    expect(put).toBeDefined();
    expect(new URL(put?.url() ?? 'http://x/').pathname.startsWith('/api/')).toBe(false);
    expect(put?.request().postDataBuffer()?.equals(file.buffer)).toBe(true);
    expect(chain.complete?.status(), 'completeCvUpload: queued').toBe(202);
    const done = (await chain.complete?.json()) as { outcome: string; parseItemId: string };
    expect(done.outcome).toBe('PROCESSING');
    await expect(u.status).toHaveAttribute('data-status', /^(PROCESSING|PARSED)$/);

    expect(await waitForResult(page, flowStep, u)).toBe('PARSED');
    expect(polls.count(), 'getParseItem polled').toBeGreaterThanOrEqual(1);
    await flowStep('INT-006.5p', async () => {
      await expect(u.resultLink).toBeVisible();
      await expect(u.spinner).toHaveCount(0);
    });
    expect(page.url(), 'no reload: still the upload page').toContain(PATHS.upload);
  });

  test('TC-082 TC-085 the same file again shows the existing item (4s); no new parse item', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('upload-dup');
    await signIn(user.email);
    const u = uploadUi(page);
    const file: UploadFile = {
      name: 'cv-trung.pdf',
      mimeType: PDF,
      buffer: uniquePdf(committed('cv-0000.pdf'), tagOf(testInfo.project.name, 'dup')),
    };
    // Set-up through the API (not flow evidence): the file is uploaded once before.
    const first = await apiUpload(page.request, file);

    // FE-020 AC5 / BE-030 AC1: the same file again -> the existing item, no new parse.
    await openApp(PATHS.home);
    await chooseFile(page, flowStep, u, file);
    const again = await uploadChain(page, flowStep, () => u.submit.click());
    expect(again.complete?.status()).toBe(200);
    const dup = (await again.complete?.json()) as { outcome: string; parseItemId: string };
    expect(dup).toMatchObject({ outcome: 'DUPLICATE_FILE', parseItemId: first.parseItemId });
    await flowStep('INT-006.4s', async () => {
      await expect(u.status).toHaveAttribute('data-status', 'DUPLICATE');
      await expect(u.existingLink).toBeVisible();
    });
  });

  test('TC-082 drag a PDF onto the page; a file over 10 MB is blocked in the browser with its name', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('upload-drag');
    await signIn(user.email);
    const u = uploadUi(page);
    const creates = countCalls(page, 'POST', PATH.cvUploads);
    await openApp(PATHS.home);

    // FE-020 AC1: over 10 MB -> blocked before any call, the message names the file.
    const big: UploadFile = {
      name: 'cv-qua-lon.pdf',
      mimeType: PDF,
      buffer: Buffer.concat([
        uniquePdf(committed('cv-0000.pdf'), tagOf(testInfo.project.name, 'big')),
        Buffer.alloc(MB10 + 1024 * 100, 0x20),
      ]),
    };
    await flowStep('INT-006.1', async () => {
      await expect(u.navUpload, 'upload menu item (T-040)').toBeVisible({ timeout: 10_000 });
      await u.navUpload.click();
      await u.fileInput.setInputFiles(big);
      await expect(u.error).toHaveAttribute('data-code', 'UPLOAD_TOO_LARGE');
      await expect(u.error).toContainText(big.name);
    });
    await expect(u.submit).toBeDisabled();
    expect(creates.count(), 'nothing sent for a file over 10 MB').toBe(0);

    const file: UploadFile = {
      name: 'cv-keo-tha.pdf',
      mimeType: PDF,
      buffer: uniquePdf(committed('cv-0001.pdf'), tagOf(testInfo.project.name, 'drag')),
    };
    await flowStep('INT-006.1', async () => {
      await dropFile(page, u.dropZone, file);
      await expect(u.fileName).toContainText(file.name);
      await expect(u.error).toHaveCount(0);
    });
    const chain = await uploadChain(page, flowStep, () => u.submit.click());
    expect(chain.complete?.status()).toBe(202);
    expect(await waitForResult(page, flowStep, u)).toBe('PARSED');
  });

  test("TC-085 a ZIP is refused at create (2x) with the code's own message", async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('upload-reject');
    await signIn(user.email);
    const u = uploadUi(page);
    const completes = countCalls(page, 'POST', `${PATH.cvUploads}/`);

    // 2x: a type outside the list -> 400 UPLOAD_TYPE_NOT_ALLOWED at createCvUpload.
    await openApp(PATHS.home);
    await chooseFile(page, flowStep, u, {
      name: 'ho-so.zip',
      mimeType: 'application/zip',
      buffer: zipFile(tagOf(testInfo.project.name, 'zip')),
    });
    const zip = await uploadChain(page, flowStep, () => u.submit.click());
    expect(zip.create.status()).toBe(400);
    const zipErr = (await zip.create.json()) as ApiErrorBody;
    expect(zipErr.code).toBe('UPLOAD_TYPE_NOT_ALLOWED');
    await flowStep('INT-006.2x', async () => {
      await expect(u.error).toHaveAttribute('data-code', 'UPLOAD_TYPE_NOT_ALLOWED');
      await expect(u.error).toContainText(zipErr.message_vi);
      await expect(u.spinner).toHaveCount(0);
    });
    expect(completes.count(), 'no completion after a refused create').toBe(0);
  });

  test('TC-085 a fake PDF passes create and is refused at completion (4r)', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('upload-fake');
    await signIn(user.email);
    const u = uploadUi(page);
    const completes = countCalls(page, 'POST', `${PATH.cvUploads}/`);
    // 4r: claims PDF, bytes are an executable -> passes create, refused at completion.
    await openApp(PATHS.home);
    await chooseFile(page, flowStep, u, {
      name: 'cv.pdf',
      mimeType: PDF,
      buffer: exeAsPdf(tagOf(testInfo.project.name, 'exe')),
    });
    const fake = await uploadChain(page, flowStep, () => u.submit.click());
    expect(fake.create.status()).toBe(201);
    expect(fake.complete?.status()).toBe(400);
    expect(completes.count(), 'exactly one completion: the fake PDF').toBe(1);
    const fakeErr = (await fake.complete?.json()) as ApiErrorBody;
    expect(fakeErr.code).toBe('UPLOAD_TYPE_NOT_ALLOWED');
    await flowStep('INT-006.4r', async () => {
      await expect(u.error).toHaveAttribute('data-code', 'UPLOAD_TYPE_NOT_ALLOWED');
      await expect(u.error).toContainText(fakeErr.message_vi);
      await expect(u.spinner).toHaveCount(0);
    });
  });

  test('TC-082 BE-032 a CV without any contact ends FAILED with CONTACT_MISSING, shown with its reason', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('upload-failed');
    await signIn(user.email);
    const u = uploadUi(page);
    await openApp(PATHS.home);
    await chooseFile(page, flowStep, u, {
      name: 'cv-khong-lien-he.pdf',
      mimeType: PDF,
      buffer: uniquePdf(
        await generatedCv('cv-defect-no-contact.pdf'),
        tagOf(testInfo.project.name, 'no-contact'),
      ),
    });
    const chain = await uploadChain(page, flowStep, () => u.submit.click());
    expect(chain.complete?.status()).toBe(202);
    expect(await waitForResult(page, flowStep, u)).toBe('FAILED');
    await flowStep('INT-006.5f', async () => {
      const reason = u.reasons.locator('[data-code="CONTACT_MISSING"]');
      await expect(reason).toBeVisible();
      await expect(reason).not.toBeEmpty();
      await expect(u.resultLink).toBeVisible();
    });
  });
});
