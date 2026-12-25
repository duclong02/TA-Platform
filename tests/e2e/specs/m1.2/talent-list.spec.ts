// T-021 (written before T-024/T-027): INT-004.1 talent list and search.
// TC-037 (list part): FE-010 AC1 columns, AC2 one search box (name with/without diacritics, phone,
// e-mail) + review-status filter; empty and error states. BE-013 AC1 fixtures from synthdata:
// `nguyen van a` finds `Nguyễn Văn A`, `duc` finds `Đức` (and only matching rows).
// TC-126 (E2E part): the search text is sent in the POST body and is never in any URL; the back
// button restores the list with the search text (kept in page state, not in the URL).
import { searchKey } from '@tahub/synthdata';
import { PATH, isResponse } from '../../src/api.ts';
import { expect, test } from '../../src/fixtures.ts';
import { attemptId } from '../../src/attempt.ts';
import { watchUrls } from '../../src/privacy.ts';
import {
  expectAllRowsMatch,
  openTalentFromList,
  openTalentList,
  searchTalents,
} from '../../src/talent-flows.ts';
import { PATHS, appAlerts, talentUi } from '../../src/ui.ts';

test.describe('INT-004 talent list and search', { tag: ['@M1.2', '@INT-004'] }, () => {
  test.describe.configure({ timeout: 120_000 });

  test('TC-037 TC-126 list columns, search with and without diacritics, by phone and e-mail, review filter, empty state; no search text in any URL', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
    seededTalents,
  }) => {
    const seeded = await seededTalents();
    const { nguyenVanA, duc } = seeded.set;
    const a = seeded.created(nguyenVanA);
    const d = seeded.created(duc);
    const user = await newUser('talent-list');
    await signIn(user.email);
    const urls = watchUrls(page);
    const t = talentUi(page);

    await openApp(PATHS.home);
    const first = await openTalentList(page, flowStep, t);
    expect(first.request().postDataJSON()).not.toHaveProperty('q', expect.any(String));
    expect(new URL(first.url()).search, 'no query string on listTalents').toBe('');

    // BE-013 AC1 without diacritics; FE-010 AC1 columns of the matching row.
    const s1 = await searchTalents(page, flowStep, t, 'nguyen van a');
    expect(s1.body.q).toBe('nguyen van a');
    const row = t.row(a.id);
    await expect(row.getByTestId('talent-name')).toHaveText('Nguyễn Văn A');
    await expect(row.getByTestId('talent-headline')).toHaveText(nguyenVanA.input.headline);
    await expect(row.getByTestId('talent-phone')).toContainText(
      nguyenVanA.phone.national.slice(-4),
    );
    await expect(row.getByTestId('talent-email')).toHaveText(nguyenVanA.email);
    await expect(row.getByTestId('talent-province')).not.toBeEmpty();
    await expect(row.getByTestId('talent-owner')).toHaveText(a.owner.displayName);
    await expect(row.getByTestId('talent-review-status')).toHaveAttribute(
      'data-review-status',
      a.reviewStatus,
    );
    await expect(row.getByTestId('talent-updated')).not.toBeEmpty();
    await expectAllRowsMatch(t, 'nguyen van a');

    // `duc` finds `Đức`; then the review-status filter keeps the search text.
    await searchTalents(page, flowStep, t, 'duc');
    await expect(t.row(d.id).getByTestId('talent-name')).toHaveText('Lê Minh Đức');
    await expectAllRowsMatch(t, 'duc');
    await flowStep('INT-004.1', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.talentSearch));
      await t.reviewFilter.selectOption('unchecked');
      const r = await res;
      expect(r.status()).toBe(200);
      expect(r.request().postDataJSON()).toMatchObject({ q: 'duc', reviewStatus: 'unchecked' });
      await page.waitForLoadState('networkidle');
    });
    for (const s of await t.rows.getByTestId('talent-review-status').all()) {
      await expect(s).toHaveAttribute('data-review-status', 'unchecked');
    }
    await expectAllRowsMatch(t, 'duc');
    await flowStep('INT-004.1', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.talentSearch));
      await t.reviewFilter.selectOption('');
      expect((await res).status()).toBe(200);
      await page.waitForLoadState('networkidle');
    });

    // BE-013 AC2: a phone typed another way, and an e-mail in capitals, find the same talent.
    await searchTalents(page, flowStep, t, nguyenVanA.phoneForms[0] as string);
    await expect(t.row(a.id)).toBeVisible();
    await searchTalents(page, flowStep, t, nguyenVanA.email.toUpperCase());
    await expect(t.row(a.id)).toBeVisible();

    // Empty state.
    const nothing = `khong co ai ${attemptId()}`;
    await searchTalents(page, flowStep, t, nothing);
    await expect(t.empty).toBeVisible();
    await expect(t.rows).toHaveCount(0);

    // TC-126: none of the searched texts is in any request URL or the address bar.
    expect(
      urls.leaks([
        'nguyen van a',
        'nguyễn văn a',
        nguyenVanA.email,
        nguyenVanA.phone.national,
        nguyenVanA.phone.e164,
        nothing,
      ]),
    ).toEqual([]);
    const here = new URL(page.url());
    expect(searchKey(`${here.search} ${here.hash}`)).not.toContain('duc');
  });

  test('TC-126 the back button restores the list with its search text', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
    seededTalents,
  }) => {
    const seeded = await seededTalents();
    const a = seeded.created(seeded.set.nguyenVanA);
    const user = await newUser('talent-back');
    await signIn(user.email);
    const urls = watchUrls(page);
    const t = talentUi(page);

    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    await searchTalents(page, flowStep, t, 'nguyen van a');
    await openTalentFromList(page, flowStep, t, a.id);
    await flowStep('INT-004.1', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.talentSearch));
      await page.goBack();
      const r = await res;
      expect(r.request().postDataJSON()).toMatchObject({ q: 'nguyen van a' });
      await expect(t.search).toHaveValue('nguyen van a');
      await expect(t.row(a.id)).toBeVisible();
    });
    expect(urls.leaks(['nguyen van a', 'nguyễn văn a'])).toEqual([]);
  });

  test('TC-037 the list shows the error state when the backend cannot be reached, and retries', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }) => {
    const user = await newUser('talent-error');
    await signIn(user.email);
    const t = talentUi(page);
    await openApp(PATHS.home);
    await page.route(`**${PATH.talentSearch}`, (r) => r.abort('connectionrefused'));
    await flowStep('INT-004.1', async () => {
      await t.navTalents.click();
      await expect(appAlerts(page)).toBeVisible();
    });
    await page.unroute(`**${PATH.talentSearch}`);
    await flowStep('INT-004.1', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.talentSearch));
      await appAlerts(page).getByRole('button').click();
      expect((await res).status()).toBe(200);
      await expect(t.table.or(t.empty)).toBeVisible();
    });
  });
});
