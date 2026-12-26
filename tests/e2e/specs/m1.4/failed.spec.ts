// T-043 (written before T-044/T-047): INT-008 resolve a FAILED item by hand.
// TC-089: the failed list shows each item with its reasons, newest first, in the user's language
//         (FE-022 AC1, Q-015); opening an item shows the file (or "not available") and an EMPTY
//         form (Q-020: manual entry only); save -> RESOLVED_MANUALLY, talent `checked`; there is
//         no discard / retry / replace (Q-038).
// TC-090: the file is gone from storage: "not available" + reason, the form still saves (FE-022
//         AC4, BE-034 AC2); the entered phone matches a talent (3d) -> TA confirms (Q-019), keep
//         separate; the item was resolved by another user first (second browser): "Already
//         resolved by <user>", nothing is created, Back to the list without the item (3v -> 8.1,
//         FE-022 AC5, BE-034 AC4).
// FAILED items are seeded through the real upload chain (API set-up) from unique synthetic files.
import type { APIRequestContext, Request } from '@playwright/test';
import { uniquePdf, uniquePhone } from '@tahub/synthdata';
import { PATH, isResponse, signInWithLink, write } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { APP_ORIGIN } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import {
  FAILED_PATH,
  LIST_ITEMS_RE,
  RESOLVE_RE,
  getParseItem,
  removeStoredCv,
  reviewUi,
  seedParseItem,
} from '../../src/review.ts';
import {
  fillTalent,
  openFailedItem,
  openFailedList,
  talentWith,
  uniqueCv,
} from '../../src/review-flows.ts';
import { getTalent } from '../../src/talents.ts';
import { PATHS, ui } from '../../src/ui.ts';
import { generatedCv, generatedEdge } from '../../src/uploads.ts';

const PDF = 'application/pdf';
type R = { request(): Request; url(): string };
const isResolve = (r: R): boolean =>
  r.request().method() === 'POST' && RESOLVE_RE.test(new URL(r.url()).pathname);
const isFailedList = (r: R): boolean =>
  r.request().method() === 'GET' && LIST_ITEMS_RE.test(new URL(r.url()).pathname);

/** A FAILED / CONTACT_MISSING item from a unique CV without phone and e-mail. */
async function noContactItem(req: APIRequestContext, key: string, project: string) {
  const item = await seedParseItem(req, [
    uniqueCv(key, project, { phone: null, email: null }).file,
  ]);
  expect(item.status, 'seeded item is FAILED').toBe('FAILED');
  expect(item.reasons.map((r) => r.code)).toContain('CONTACT_MISSING');
  return item;
}

test.describe('INT-008 resolve a FAILED item by hand', { tag: ['@M1.4', '@INT-008'] }, () => {
  test.describe.configure({ timeout: 180_000 });

  test('TC-089 failed list newest first with reasons in the user language; manual entry saves', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('failed');
    await signIn(user.email);
    const u = reviewUi(page);
    const p = testInfo.project.name;
    const tag = `${p}-${attemptId()}`;
    const unreadable = await seedParseItem(page.request, [
      {
        name: 'encrypted.pdf',
        mimeType: PDF,
        buffer: uniquePdf(await generatedEdge('encrypted-password.pdf'), tag),
      },
    ]);
    const noName = await seedParseItem(page.request, [
      {
        name: 'no-name.pdf',
        mimeType: PDF,
        buffer: uniquePdf(await generatedCv('cv-defect-no-name.pdf'), tag),
      },
    ]);
    const neither = await seedParseItem(page.request, [
      uniqueCv('failed-neither', p, { fullName: '', phone: null, email: null }).file,
    ]);
    const noContact = await noContactItem(page.request, 'failed-no-contact', p);
    const seeded = [unreadable, noName, neither, noContact];
    for (const s of seeded) expect(s.status, 'seeded item is FAILED').toBe('FAILED');
    expect(unreadable.reasons.map((r) => r.code)).toContain('FILE_UNREADABLE');
    expect(noName.reasons.map((r) => r.code)).toContain('NAME_MISSING');
    expect(neither.reasons.map((r) => r.code).sort(), 'one item with two reasons').toEqual([
      'CONTACT_MISSING',
      'NAME_MISSING',
    ]);

    await openApp(PATHS.home);
    await openFailedList(page, flowStep, u);
    const ids = await u.failedRows.evaluateAll((rows) =>
      rows.map((r) => r.getAttribute('data-item-id')),
    );
    const order = seeded.map((s) => ids.indexOf(s.id));
    expect(
      order.every((i) => i >= 0),
      'all four FAILED items listed',
    ).toBe(true);
    for (let i = 1; i < order.length; i++) {
      expect(order[i], 'newest first').toBeLessThan(order[i - 1] as number);
    }
    for (const s of seeded) {
      const reasons = u.failedRow(s.id).getByTestId('failed-reasons');
      for (const r of s.reasons) {
        await expect(reasons.locator(`[data-code="${r.code}"]`)).toHaveText(r.message_vi);
      }
    }
    // The same reasons in English after the language switch (INT-011.1, Q-015).
    await flowStep('INT-011.1', async () => {
      const res = page.waitForResponse(isResponse('PATCH', PATH.preferences));
      await ui(page).language.selectOption('en');
      expect((await res).status()).toBe(200);
    });
    for (const r of neither.reasons) {
      await expect(
        u.failedRow(neither.id).getByTestId('failed-reasons').locator(`[data-code="${r.code}"]`),
      ).toHaveText(r.message_en);
    }
    // Back to the list by the menu (a fresh INT-008.1), then open the newest item.
    await openFailedList(page, flowStep, u);
    await openFailedItem(page, flowStep, u, noContact.id);
    await expect(u.failedReasons.locator('[data-code="CONTACT_MISSING"]')).toBeVisible();
    await expect(u.fullName, 'manual entry starts empty (Q-020)').toHaveValue('');
    for (const name of [/discard|bỏ qua|hủy bỏ/i, /retry|thử lại/i, /replace|thay (thế|file)/i]) {
      await expect(
        page.getByRole('button', { name }),
        'no discard / retry / replace (Q-038)',
      ).toHaveCount(0);
    }
    const entered = { fullName: 'Lê Văn Nhập', phone: uniquePhone(`failed-${tag}`), email: null };
    const outcome = await flowStep('INT-008.3', async () => {
      await fillTalent(page, u, entered);
      const res = page.waitForResponse(isResolve);
      await u.resolveSave.click();
      const r = await res;
      expect(r.status()).toBe(200);
      expect(r.request().postDataJSON()).toMatchObject({ version: noContact.version });
      await expect(u.resolveDone).toBeVisible();
      await expect(u.resolveTalentLink).toBeVisible();
      return (await r.json()) as { talentId: string; status: string; merged: boolean };
    });
    expect(outcome).toMatchObject({ status: 'RESOLVED_MANUALLY', merged: false });
    expect(await getTalent(page.request, outcome.talentId)).toMatchObject({
      fullName: entered.fullName,
      reviewStatus: 'checked',
    });
    expect((await getParseItem(page.request, noContact.id)).status).toBe('RESOLVED_MANUALLY');
  });

  test('TC-090 file gone from storage: not available + reason; the form still saves', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('failed-gone');
    await signIn(user.email);
    const u = reviewUi(page);
    const p = testInfo.project.name;
    const item = await noContactItem(page.request, 'failed-gone', p);
    expect(removeStoredCv(item.sha256), 'the stored CV was removed').toBeGreaterThanOrEqual(1);
    await openApp(PATHS.home);
    await openFailedList(page, flowStep, u);
    await openFailedItem(page, flowStep, u, item.id);
    await expect(u.previewUnavailable).toBeVisible();
    await expect(u.preview).toHaveCount(0);
    await expect(u.failedReasons.locator('[data-code="CONTACT_MISSING"]')).toBeVisible();
    await flowStep('INT-008.3', async () => {
      await fillTalent(page, u, {
        fullName: 'Phạm Thị Mất Tệp',
        email: `failed-gone-${p}-${attemptId()}@example.test`.toLowerCase(),
      });
      const res = page.waitForResponse(isResolve);
      await u.resolveSave.click();
      expect((await res).status()).toBe(200);
      await expect(u.resolveDone).toBeVisible();
    });
  });

  test('TC-090 the entered phone matches a talent: TA confirms, keep separate', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('failed-dup');
    await signIn(user.email);
    const u = reviewUi(page);
    const p = testInfo.project.name;
    const phone = uniquePhone(`failed-dup-${p}-${attemptId()}`);
    const t = await talentWith(page.request, 'Ứng Viên Trùng Mẫu', [
      { type: 'phone', value: phone },
    ]);
    const item = await noContactItem(page.request, 'failed-dup', p);
    await openApp(PATHS.home);
    await openFailedList(page, flowStep, u);
    await openFailedItem(page, flowStep, u, item.id);
    await flowStep('INT-008.3', async () => {
      await fillTalent(page, u, { fullName: 'Ứng Viên Trùng Mẫu', phone });
      const res = page.waitForResponse(isResolve);
      await u.resolveSave.click();
      const r = await res;
      expect(r.status()).toBe(409);
      expect(((await r.json()) as { code: string }).code).toBe('DUPLICATE_DECISION_REQUIRED');
    });
    await flowStep('INT-008.3d', async () => {
      await expect(u.duplicatePanel).toBeVisible();
      await expect(u.duplicateMatch(t.id)).toBeVisible();
      await expect(u.resolveDone, 'nothing saved without a decision (Q-019)').toHaveCount(0);
    });
    const outcome = await flowStep('INT-008.3', async () => {
      const res = page.waitForResponse(isResolve);
      await u.keepSeparate.click();
      const r = await res;
      expect(r.status()).toBe(200);
      expect(r.request().postDataJSON()).toMatchObject({
        duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: [t.id] },
      });
      await expect(u.resolveDone).toBeVisible();
      return (await r.json()) as { talentId: string; merged: boolean };
    });
    expect(outcome.merged).toBe(false);
    expect(outcome.talentId).not.toBe(t.id);
    expect((await getTalent(page.request, t.id)).version, 'the match is unchanged').toBe(t.version);
  });

  test('TC-090 another user resolves first (second browser): already resolved, nothing created', async ({
    page,
    browser,
    openApp,
    flowStep,
    signIn,
    newUser,
    mail,
  }, testInfo) => {
    const user = await newUser('failed-first');
    const other = await newUser('failed-second');
    await signIn(user.email);
    const u = reviewUi(page);
    const p = testInfo.project.name;
    const item = await noContactItem(page.request, 'failed-race', p);
    await openApp(PATHS.home);
    await openFailedList(page, flowStep, u);
    await openFailedItem(page, flowStep, u, item.id);
    const stalePhone = uniquePhone(`failed-race-a-${p}-${attemptId()}`);
    await fillTalent(page, u, { fullName: 'Ngô Văn Chậm', phone: stalePhone });

    // The other user resolves the same item first, through the UI in a second browser context.
    const ctx2 = await browser.newContext({ baseURL: APP_ORIGIN });
    try {
      await signInWithLink(ctx2.request, mail, other.email);
      const p2 = await ctx2.newPage();
      await p2.goto(`${FAILED_PATH}/item?id=${item.id}`);
      const u2 = reviewUi(p2);
      await fillTalent(p2, u2, {
        fullName: 'Ngô Văn Nhanh',
        phone: uniquePhone(`failed-race-b-${p}-${attemptId()}`),
      });
      const res2 = p2.waitForResponse(isResolve);
      await u2.resolveSave.click();
      expect((await res2).status()).toBe(200);
    } finally {
      await ctx2.close();
    }

    await flowStep('INT-008.3', async () => {
      const res = page.waitForResponse(isResolve);
      await u.resolveSave.click();
      const r = await res;
      expect(r.status()).toBe(409);
      const body = (await r.json()) as {
        code: string;
        details?: { current?: { updatedBy?: { displayName: string } } };
      };
      expect(body.code).toBe('VERSION_CONFLICT');
      expect(body.details?.current?.updatedBy?.displayName).toBeTruthy();
    });
    await flowStep('INT-008.3v', async () => {
      await expect(u.resolveConflict).toBeVisible();
      await expect(u.resolveConflict).toContainText(other.displayName);
      await expect(u.resolveDone).toHaveCount(0);
    });
    await flowStep('INT-008.1', async () => {
      const res = page.waitForResponse(isFailedList);
      await u.failedBack.click();
      expect((await res).status()).toBe(200);
      await expect(u.failedTable).toBeVisible();
      await expect(u.failedRow(item.id)).toHaveCount(0);
    });
    const found = (await (
      await write(page.request, 'post', '/talents/search', { q: stalePhone })
    ).json()) as { items: unknown[] };
    expect(found.items, 'nothing created by the stale save (BE-034 AC4)').toEqual([]);
    expect((await getParseItem(page.request, item.id)).status).toBe('RESOLVED_MANUALLY');
  });
});
