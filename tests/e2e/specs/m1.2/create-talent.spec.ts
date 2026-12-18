// T-021 (written before T-025/T-029/T-031): INT-005 create a talent manually, incl. 1d -> 2.
// TC-039: FE-012 AC1 (same form, empty; consent source preset "Job portal"), AC2 (the same phone
// typed another way -> the duplicate panel lists the existing talent before anything is saved);
// keep separate -> created; calls `createTalent` 409 then `createTalent` with the decision 201.
// The new talent then opens (INT-004.2) and is found in the list (INT-004.1).
import { PATH, countCalls, isResponse } from '../../src/api.ts';
import { expect, test } from '../../src/fixtures.ts';
import { openTalentList, searchTalents } from '../../src/talent-flows.ts';
import { getTalent } from '../../src/talents.ts';
import { PATHS, talentUi } from '../../src/ui.ts';

test.describe('INT-005 create a talent manually', { tag: ['@M1.2', '@INT-005'] }, () => {
  test.describe.configure({ timeout: 120_000 });

  test('TC-039 create with a phone that matches: the duplicate panel lists the match; keep separate creates the talent', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
    seededTalents,
    adminApi,
  }) => {
    const seeded = await seededTalents();
    const existing = seeded.set.nguyenVanA;
    const T = seeded.created(existing);
    const otherForm = existing.phoneForms[1] as string; // e.g. 0xxx.xxx.xxx
    const name = `Trần Thị Bản Sao ${seeded.set.tag.replace(/[^a-z0-9]/gi, '').slice(-6)}`;
    const user = await newUser('talent-create');
    await signIn(user.email);
    const t = talentUi(page);
    const creates: number[] = [];
    page.on('response', (r) => {
      if (isResponse('POST', PATH.talents)(r)) creates.push(r.status());
    });
    const userCalls = countCalls(page, 'GET', PATH.users);

    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);

    // INT-005.1: the empty form (FE-012 AC1); the pickers' lists load here (ambient, TC-134 c).
    await flowStep('INT-005.1', async () => {
      await t.createTalent.click();
      await expect(page).toHaveURL(new RegExp(`${PATHS.talentNew}(\\?|#|$)`));
      await expect(t.fullName).toHaveValue('');
      await expect(t.consentSource).toHaveValue('job_portal');
      await t.fullName.fill(name);
      await t.add('contacts').click();
      const c = t.items('contacts').last();
      await c.locator('[data-field="type"]').selectOption('phone');
      await c.locator('[data-field="value"]').fill(otherForm);
      const res = page.waitForResponse(isResponse('POST', PATH.talents));
      await t.save.click();
      const r = await res;
      expect(r.status()).toBe(409);
      const body = (await r.json()) as {
        code: string;
        details: { matches: { talentId: string }[] };
      };
      expect(body.code).toBe('DUPLICATE_DECISION_REQUIRED');
      expect(body.details.matches.map((m) => m.talentId)).toContain(T.id);
    });
    expect(userCalls.count(), 'TC-134: the create form does not load users').toBe(0);

    await flowStep('INT-005.1d', async () => {
      await expect(t.duplicatePanel).toBeVisible();
      await expect(t.duplicateMatch(T.id)).toBeVisible();
      await expect(t.duplicateMatch(T.id)).toContainText('Nguyễn Văn A');
    });

    // The 201 is held until the INT-004.2 window is open: the frontend opens the new profile
    // (getTalent) right after it, and Playwright can deliver the answer and that request in one
    // batch, before the INT-005.2 window has closed (seen in the M1.3 graph).
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    let got: (b: { id: string; body: unknown }) => void = () => undefined;
    const answered = new Promise<{ id: string; body: unknown }>((resolve) => (got = resolve));
    await page.route(`**${PATH.talents}`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const res = await route.fetch();
      if (res.status() === 201) {
        const json = (await res.json()) as { id: string };
        got({ id: json.id, body: route.request().postDataJSON() });
        await released;
      }
      await route.fulfill({ response: res }).catch(() => undefined);
    });
    const created = await flowStep('INT-005.2', async () => {
      await t.keepSeparate.click();
      const a = await answered;
      expect(a.body).toMatchObject({
        talent: { fullName: name },
        consent: { source: 'job_portal' },
        duplicateDecision: {
          decision: 'KEEP_SEPARATE',
          acknowledgedMatchIds: expect.arrayContaining([T.id]),
        },
      });
      return { id: a.id };
    });

    await flowStep('INT-004.2', async () => {
      release();
      await expect(page).toHaveURL(new RegExp(`/talents/view\\?id=${created.id}$`));
      await expect(t.section('basics')).toContainText(name);
    });
    expect(creates, 'createTalent 409, then with the decision 201').toEqual([409, 201]);
    const saved = await getTalent(await adminApi(), created.id);
    expect(saved.owner.id, 'owner = the creator (Q-034)').toBe(user.id);
    expect(saved.consentStatus).toBe('given');

    // The new talent is in the list, and the existing one is unchanged.
    await openTalentList(page, flowStep, t);
    await searchTalents(page, flowStep, t, name);
    await expect(t.row(created.id)).toBeVisible();
    expect((await getTalent(await adminApi(), T.id)).fullName).toBe('Nguyễn Văn A');
  });
});
