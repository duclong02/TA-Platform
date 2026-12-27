// T-048 (written before T-049/T-050): INT-009 an Admin permanently deletes a talent.
// TC-041 (INT-009.1, FE-011 AC4, BR-002): a Recruiter has no "Delete permanently" and the API
// answers 403 (BE-003 AC1); the Admin cancels (nothing sent, talent kept), then types the
// confirmation and deletes (204); the app returns to the list and the talent is not found by name,
// phone or direct URL.
// INT-009.2 (files in storage) and INT-009.3 (rows, history values, ID-only audit entry) are not
// visible to a browser: TC-040 proves them (backend integration, T-049).
// Selectors: src/admin.ts.
import { makeE2eTalents, type E2eTalent } from '@tahub/synthdata';
import type { APIRequestContext } from '@playwright/test';
import { deleteUi, holdDelete } from '../../src/admin.ts';
import { API, PATH, countCalls, isResponse, write } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { SYNTH_SEED } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { openTalentFromList, openTalentList, searchTalents } from '../../src/talent-flows.ts';
import { createTalent, getCatalogues, getTalent, type Talent } from '../../src/talents.ts';
import { PATHS, appAlerts, talentUi } from '../../src/ui.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';

/** A synthetic talent whose name no other talent of any run has, so a name search is exact. */
async function seed(
  admin: APIRequestContext,
  key: string,
  project: string,
): Promise<{ fixture: E2eTalent; talent: Talent }> {
  const tag = `${key}-${project}-${attemptId()}`;
  const base = makeE2eTalents(SYNTH_SEED, tag, 0).nguyenVanA;
  const fullName = `Trần Thị Xóa ${tag}`;
  const fixture = { ...base, fullName, input: { ...base.input, fullName } };
  const catalogues = await getCatalogues(admin);
  const talent = await createTalent(admin, fixture, {
    application: {
      positionId: catalogues.positions[0]?.id ?? null,
      statusCode: 'NEW',
      channelCode: null,
    },
  });
  return { fixture, talent };
}

test.describe('INT-009 permanent delete', { tag: ['@M1.5', '@INT-009'] }, () => {
  test.describe.configure({ timeout: 150_000 });

  test('TC-041 a Recruiter has no "Delete permanently" and the API refuses with 403', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
    adminApi,
  }, testInfo) => {
    const admin = await adminApi();
    const { fixture, talent } = await seed(admin, 'rec', testInfo.project.name);
    const recruiter = await newUser('delete-recruiter');
    await signIn(recruiter.email);
    const t = talentUi(page);

    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    await searchTalents(page, flowStep, t, fixture.email);
    await openTalentFromList(page, flowStep, t, talent.id);
    await expect(t.section('applications')).toBeVisible();
    await expect(deleteUi(page).button, 'FE-011 AC4: not for Recruiters').toHaveCount(0);

    const refused = await write(page.request, 'delete', `/talents/${talent.id}`);
    expect(refused.status(), 'BE-003 AC1: deleteTalent is Admin-only (T-049)').toBe(403);
    expect((await getTalent(admin, talent.id)).fullName).toBe(fixture.fullName);
  });

  test('TC-041 the Admin cancels, then confirms; the talent is gone from the list, the search and its URL', async ({
    page,
    openApp,
    flowStep,
    signIn,
    adminApi,
  }, testInfo) => {
    const admin = await adminApi();
    const { fixture, talent } = await seed(admin, 'adm', testInfo.project.name);
    const other = await seed(admin, 'kept', testInfo.project.name);
    const phone = fixture.phoneForms[0] as string;
    const path = `${PATH.talents}/${talent.id}`;
    await signIn(BOOTSTRAP_ADMIN.email);
    const t = talentUi(page);
    const d = deleteUi(page);
    const deletes = countCalls(page, 'DELETE', path);

    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    // Before the delete both searches find it, so "not found" afterwards means something.
    await searchTalents(page, flowStep, t, phone);
    await expect(t.row(talent.id)).toBeVisible();
    await searchTalents(page, flowStep, t, fixture.fullName);
    await openTalentFromList(page, flowStep, t, talent.id);

    await expect(d.button, 'FE-011 AC4: "Delete permanently" for Admins (T-050)').toBeVisible();
    await d.button.click();
    await expect(d.dialog).toBeVisible();
    await d.cancel.click();
    await expect(d.dialog).toBeHidden();
    expect(deletes.count(), 'cancel sends nothing').toBe(0);
    expect((await getTalent(admin, talent.id)).id).toBe(talent.id);

    await d.button.click();
    const phrase = (await d.phrase.innerText()).trim();
    expect(phrase, 'the text to type is shown').not.toBe('');
    await expect(d.confirm, 'nothing typed yet').toBeDisabled();
    await d.input.fill(`${phrase} x`);
    await expect(d.confirm, 'wrong text').toBeDisabled();
    await d.input.fill(phrase);
    await expect(d.confirm).toBeEnabled();

    const held = await holdDelete(page, path);
    await flowStep('INT-009.1', async () => {
      await d.confirm.click();
      expect(await held.status, 'deleteTalent (T-049)').toBe(204);
    });
    // INT-009 step 3: back to the list, which is fetched again (flows edge INT-004.2 -> INT-004.1).
    await flowStep('INT-004.1', async () => {
      const list = page.waitForResponse(isResponse('POST', PATH.talentSearch));
      held.release();
      expect((await list).status()).toBe(200);
      await expect.poll(() => new URL(page.url()).pathname).toBe('/talents');
      await expect(t.table.or(t.empty)).toBeVisible();
      await expect(t.row(talent.id)).toHaveCount(0);
    });
    expect(deletes.count(), 'one deleteTalent call').toBe(1);

    await searchTalents(page, flowStep, t, fixture.email);
    await expect(t.row(talent.id), 'not found by e-mail').toHaveCount(0);
    await searchTalents(page, flowStep, t, phone);
    await expect(t.row(talent.id), 'not found by phone').toHaveCount(0);
    await searchTalents(page, flowStep, t, other.fixture.fullName);
    await expect(t.row(other.talent.id), 'the other talent stays').toBeVisible();
    await searchTalents(page, flowStep, t, fixture.fullName);
    await expect(t.row(talent.id), 'not found by name').toHaveCount(0);

    await flowStep('INT-004.2', async () => {
      const res = page.waitForResponse(isResponse('GET', path));
      await page.goto(`${PATHS.talentView}?id=${talent.id}`);
      expect((await res).status(), 'direct URL').toBe(404);
      await expect(d.notFound.or(appAlerts(page)).first()).toBeVisible();
      await expect(d.title).toHaveCount(0);
    });
    expect((await admin.get(`${API}/talents/${talent.id}/history`)).status()).toBe(404);
    expect((await write(admin, 'delete', `/talents/${talent.id}`)).status(), 'again').toBe(404);
  });
});
