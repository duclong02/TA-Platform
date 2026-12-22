// T-043 (written before T-044/T-046): INT-007 review and approve a parsed draft.
// TC-086: queue newest first (FE-021 AC1), CV preview next to the fields (AC2), edit the name,
//         approve -> talent `checked` with the edited name; calls listParseItems, getParseItem,
//         getCvFileLink, approveParseItem in that order.
// TC-087: a draft matching 2 talents: no approval without a decision (4d); MERGE into the one TA
//         picks (Q-054), the other talent unchanged; KEEP_SEPARATE; another user approves first
//         in a second browser context (4v): conflict message, Back to the refreshed queue (7.1).
// TC-088: Back leaves the draft in the queue, nothing is written (7.3 -> 2b -> 7.1).
// Drafts are seeded through the real upload chain (API set-up) from unique synthetic CVs, so their
// contacts never collide with other tests; the matching talents are created through the API.
import type { Request } from '@playwright/test';
import { API, signInWithLink } from '../../src/api.ts';
import { APP_ORIGIN } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import {
  APPROVE_RE,
  CV_LINK_RE,
  LIST_ITEMS_RE,
  PARSE_ITEM_RE,
  REVIEW_PATH,
  getParseItem,
  reviewUi,
  seedParseItem,
} from '../../src/review.ts';
import { openDraft, openQueue, talentWith, uniqueCv } from '../../src/review-flows.ts';
import { getTalent } from '../../src/talents.ts';
import { PATHS } from '../../src/ui.ts';

type R = { request(): Request; url(): string };
const isApprove = (r: R): boolean =>
  r.request().method() === 'POST' && APPROVE_RE.test(new URL(r.url()).pathname);
const isQueue = (r: R): boolean =>
  r.request().method() === 'GET' && LIST_ITEMS_RE.test(new URL(r.url()).pathname);

test.describe('INT-007 review and approve a parsed draft', { tag: ['@M1.4', '@INT-007'] }, () => {
  test.describe.configure({ timeout: 180_000 });

  test('TC-086 queue newest first; open with preview; edit the name; approve -> checked talent', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('review');
    await signIn(user.email);
    const u = reviewUi(page);
    const p = testInfo.project.name;
    const seeded = [];
    for (const k of ['q1', 'q2', 'q3']) {
      const item = await seedParseItem(page.request, [uniqueCv(`review-${k}`, p).file]);
      expect(item.status, 'seeded draft is PARSED').toBe('PARSED');
      seeded.push(item);
    }
    const calls: string[] = [];
    page.on('request', (r) => {
      const path = new URL(r.url()).pathname;
      if (r.method() === 'GET' && LIST_ITEMS_RE.test(path)) calls.push('listParseItems');
      else if (r.method() === 'GET' && PARSE_ITEM_RE.test(path)) calls.push('getParseItem');
      else if (r.method() === 'GET' && CV_LINK_RE.test(path)) calls.push('getCvFileLink');
      else if (r.method() === 'POST' && APPROVE_RE.test(path)) calls.push('approveParseItem');
    });

    await openApp(PATHS.home);
    await openQueue(page, flowStep, u);
    // FE-021 AC1: newest first (our three, whatever else is in the queue).
    const ids = await u.reviewRows.evaluateAll((rows) =>
      rows.map((r) => r.getAttribute('data-item-id')),
    );
    const order = seeded.map((s) => ids.indexOf(s.id));
    expect(
      order.every((i) => i >= 0),
      'all three drafts listed',
    ).toBe(true);
    expect(order[2]).toBeLessThan(order[1] as number);
    expect(order[1]).toBeLessThan(order[0] as number);

    const newest = seeded[2] as (typeof seeded)[number];
    await openDraft(page, flowStep, u, newest.id);
    await expect(u.fullName).toHaveValue('Trần Thị Duyệt');
    await expect(u.consentSource).toHaveValue('job_portal');

    const edited = `Trần Thị Duyệt Sửa`;
    const outcome = await flowStep('INT-007.4', async () => {
      await u.fullName.fill(edited);
      const res = page.waitForResponse(isApprove);
      await u.approve.click();
      const r = await res;
      expect(r.status()).toBe(200);
      expect(r.request().postDataJSON()).toMatchObject({ version: newest.version });
      await expect(u.approved).toBeVisible();
      await expect(u.talentLink).toBeVisible();
      return (await r.json()) as { talentId: string; status: string; merged: boolean };
    });
    expect(outcome).toMatchObject({ status: 'APPROVED', merged: false });
    expect(calls).toEqual(['listParseItems', 'getParseItem', 'getCvFileLink', 'approveParseItem']);
    const talent = await getTalent(page.request, outcome.talentId);
    expect(talent).toMatchObject({ fullName: edited, reviewStatus: 'checked' });
    expect((await getParseItem(page.request, newest.id)).status).toBe('APPROVED');
    const queue = (await (
      await page.request.get(`${API}/parse-items?status=PARSED&pageSize=100`)
    ).json()) as { items: { id: string }[] };
    expect(
      queue.items.map((i) => i.id),
      'the draft left the queue',
    ).not.toContain(newest.id);
  });

  test('TC-087 a draft matching two talents needs a decision; merge into the chosen one, the other unchanged', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('review-merge');
    await signIn(user.email);
    const u = reviewUi(page);
    const { cv, file } = uniqueCv('review-merge', testInfo.project.name);
    const t1 = await talentWith(page.request, 'Ứng Viên Một Mẫu', [
      { type: 'phone', value: cv.phone as string },
    ]);
    const t2 = await talentWith(page.request, 'Ứng Viên Hai Mẫu', [
      { type: 'email', value: cv.email as string },
    ]);
    const draft = await seedParseItem(page.request, [file]);
    expect(draft.status).toBe('PARSED');
    expect(draft.possibleDuplicates.map((d) => d.talentId).sort()).toEqual([t1.id, t2.id].sort());

    await openApp(PATHS.home);
    await openQueue(page, flowStep, u);
    await expect(u.reviewRow(draft.id).getByTestId('review-duplicates')).toBeVisible();
    await openDraft(page, flowStep, u, draft.id);

    // No approval without a decision: either Approve is blocked, or the 409 lists both matches.
    if (await u.approve.isEnabled()) {
      await flowStep('INT-007.4', async () => {
        const res = page.waitForResponse(isApprove);
        await u.approve.click();
        const r = await res;
        expect(r.status()).toBe(409);
        expect(((await r.json()) as { code: string }).code).toBe('DUPLICATE_DECISION_REQUIRED');
      });
    }
    await flowStep('INT-007.4d', async () => {
      await expect(u.duplicatePanel).toBeVisible();
      await expect(u.duplicateMatch(t1.id)).toBeVisible();
      await expect(u.duplicateMatch(t2.id)).toBeVisible();
      await expect(u.merge, 'Merge needs a chosen target (Q-054)').toBeDisabled();
    });
    const outcome = await flowStep('INT-007.4', async () => {
      await u.mergeTarget(t1.id).check();
      const res = page.waitForResponse(isApprove);
      await u.merge.click();
      const r = await res;
      expect(r.status()).toBe(200);
      expect(r.request().postDataJSON()).toMatchObject({
        duplicateDecision: { decision: 'MERGE', mergeIntoTalentId: t1.id },
      });
      await expect(u.approved).toBeVisible();
      return (await r.json()) as { talentId: string; merged: boolean };
    });
    expect(outcome).toMatchObject({ talentId: t1.id, merged: true });
    expect((await getTalent(page.request, t2.id)).version, 'the other match is unchanged').toBe(
      t2.version,
    );
    expect((await getTalent(page.request, t1.id)).applications.length).toBeGreaterThanOrEqual(1);
  });

  test('TC-087 keep separate creates a new talent next to the match', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('review-separate');
    await signIn(user.email);
    const u = reviewUi(page);
    const { cv, file } = uniqueCv('review-separate', testInfo.project.name);
    const t = await talentWith(page.request, 'Ứng Viên Ba Mẫu', [
      { type: 'phone', value: cv.phone as string },
    ]);
    const draft = await seedParseItem(page.request, [file]);
    expect(draft.possibleDuplicates.map((d) => d.talentId)).toEqual([t.id]);
    await openApp(PATHS.home);
    await openQueue(page, flowStep, u);
    await openDraft(page, flowStep, u, draft.id);
    if (await u.approve.isEnabled()) {
      await flowStep('INT-007.4', async () => {
        const res = page.waitForResponse(isApprove);
        await u.approve.click();
        expect((await res).status()).toBe(409);
      });
    }
    await flowStep('INT-007.4d', async () => {
      await expect(u.duplicateMatch(t.id)).toBeVisible();
    });
    const outcome = await flowStep('INT-007.4', async () => {
      const res = page.waitForResponse(isApprove);
      await u.keepSeparate.click();
      const r = await res;
      expect(r.status()).toBe(200);
      expect(r.request().postDataJSON()).toMatchObject({
        duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: [t.id] },
      });
      return (await r.json()) as { talentId: string; merged: boolean };
    });
    expect(outcome.merged).toBe(false);
    expect(outcome.talentId).not.toBe(t.id);
  });

  test('TC-087 another user approves first (second browser): conflict, back to the refreshed queue', async ({
    page,
    browser,
    openApp,
    flowStep,
    signIn,
    newUser,
    mail,
  }, testInfo) => {
    const user = await newUser('review-first');
    const other = await newUser('review-second');
    await signIn(user.email);
    const u = reviewUi(page);
    const draft = await seedParseItem(page.request, [
      uniqueCv('review-race', testInfo.project.name).file,
    ]);
    await openApp(PATHS.home);
    await openQueue(page, flowStep, u);
    await openDraft(page, flowStep, u, draft.id);

    // The second user, in another browser context, approves the same draft first (through the UI).
    const ctx2 = await browser.newContext({ baseURL: APP_ORIGIN });
    try {
      await signInWithLink(ctx2.request, mail, other.email);
      const p2 = await ctx2.newPage();
      await p2.goto(`${REVIEW_PATH}/item?id=${draft.id}`);
      const u2 = reviewUi(p2);
      const res2 = p2.waitForResponse(isApprove);
      await u2.approve.click();
      expect((await res2).status()).toBe(200);
    } finally {
      await ctx2.close();
    }

    await flowStep('INT-007.4', async () => {
      const res = page.waitForResponse(isApprove);
      await u.approve.click();
      const r = await res;
      expect(r.status()).toBe(409);
      expect(((await r.json()) as { code: string }).code).toBe('VERSION_CONFLICT');
    });
    await flowStep('INT-007.4v', async () => {
      await expect(u.reviewConflict).toBeVisible();
      await expect(u.approved).toHaveCount(0);
    });
    await flowStep('INT-007.1', async () => {
      const res = page.waitForResponse(isQueue);
      await u.back.click();
      expect((await res).status()).toBe(200);
      await expect(u.reviewTable).toBeVisible();
      await expect(u.reviewRow(draft.id)).toHaveCount(0);
    });
  });

  test('TC-088 Back leaves the draft in the queue; nothing is written', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('review-back');
    await signIn(user.email);
    const u = reviewUi(page);
    const draft = await seedParseItem(page.request, [
      uniqueCv('review-back', testInfo.project.name).file,
    ]);
    await openApp(PATHS.home);
    await openQueue(page, flowStep, u);
    await openDraft(page, flowStep, u, draft.id);
    const writes: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/'))
        writes.push(r.url());
    });
    await flowStep('INT-007.2b', async () => {
      await u.fullName.fill('Tên Đã Sửa Nhưng Không Lưu');
    });
    await flowStep('INT-007.1', async () => {
      const res = page.waitForResponse(isQueue);
      await u.back.click();
      expect((await res).status()).toBe(200);
      await expect(u.reviewRow(draft.id)).toBeVisible();
    });
    expect(writes, 'no API write after opening the draft').toEqual([]);
    await openDraft(page, flowStep, u, draft.id);
    await expect(u.fullName).toHaveValue('Trần Thị Duyệt');
    const item = await getParseItem(page.request, draft.id);
    expect(item).toMatchObject({ status: 'PARSED', version: draft.version });
  });
});
