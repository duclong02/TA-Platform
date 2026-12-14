// T-013 (written before T-020/T-012 follow-up): INT-011.1 language preference.
// TC-021: FE-001 AC1, BR-005. First visit in Vietnamese; switching to English changes every label
// at once (no Vietnamese catalogue string stays visible); `updateMyPreferences` is called once per
// switch; the choice is on the account, so a second browser shows English after sign-in.
// M1.1 pages are scanned (sign-in, home, health, the permission-denied state); later milestones
// add the talent list, a profile, the upload page and the failed list (with reason texts).
import type { Page } from '@playwright/test';
import { PATH, countCalls, isResponse, signInWithLink, type Session } from '../../src/api.ts';
import { stringsOf, type Lang } from '../../src/catalogue.ts';
import { APP_ORIGIN } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { PATHS, ui, visibleText } from '../../src/ui.ts';

/** The page shows `lang` strings and none of the other language's. */
async function expectLanguage(page: Page, lang: Lang, where: string): Promise<void> {
  const other: Lang = lang === 'vi' ? 'en' : 'vi';
  await expect
    .poll(async () => stringsOf(other, await visibleText(page)), {
      message: `${where}: no ${other} catalogue string visible`,
    })
    .toEqual([]);
  expect(stringsOf(lang, await visibleText(page)), `${where}: ${lang} strings visible`).not.toEqual(
    [],
  );
}

test.describe('INT-011 language preference', { tag: ['@M1.1', '@INT-011'] }, () => {
  test.describe.configure({ timeout: 90_000 });

  test('TC-021 first visit in Vietnamese; English applies at once, everywhere, and follows the account', async ({
    page,
    browser,
    openApp,
    flowStep,
    signIn,
    newUser,
    mail,
  }) => {
    const u = ui(page);
    const user = await newUser('lang');
    const prefCalls = countCalls(page, 'PATCH', PATH.preferences);

    // First visit, nothing stored: Vietnamese (the sign-in page makes no API call, T-018).
    await page.goto(PATHS.signIn);
    await page.waitForLoadState('networkidle');
    await expectLanguage(page, 'vi', 'sign-in page, first visit');

    await signIn(user.email);
    await openApp(PATHS.home);
    await expectLanguage(page, 'vi', 'home, new account');

    await flowStep('INT-011.1', async () => {
      const res = page.waitForResponse(isResponse('PATCH', PATH.preferences));
      await u.language.selectOption('en');
      const r = await res;
      expect(r.status()).toBe(200);
      expect(((await r.json()) as Session).user.language).toBe('en');
      await expectLanguage(page, 'en', 'home after the switch');
    });
    expect(prefCalls.count(), 'one updateMyPreferences per switch').toBe(1);

    await flowStep('INT-013.1', async () => {
      await u.navHealth.click();
      await expect(page.getByTestId('health-status')).toBeVisible();
      await expectLanguage(page, 'en', 'health page');
    });

    // A new app load (and an error state) in English: the language came from the account.
    await openApp(PATHS.users);
    await expect(u.permissionDenied('en')).toBeVisible();
    await expectLanguage(page, 'en', 'permission-denied state after reload');

    // Another device: a fresh browser context, nothing stored locally.
    const other = await browser.newContext({ baseURL: APP_ORIGIN });
    try {
      await signInWithLink(other.request, mail, user.email);
      const page2 = await other.newPage();
      await page2.goto(PATHS.home);
      await page2.waitForLoadState('networkidle');
      await expectLanguage(page2, 'en', 'second browser');
    } finally {
      await other.close();
    }

    // Back to Vietnamese: a second switch, a second call.
    await openApp(PATHS.home);
    await flowStep('INT-011.1', async () => {
      const res = page.waitForResponse(isResponse('PATCH', PATH.preferences));
      await u.language.selectOption('vi');
      expect((await res).status()).toBe(200);
      await expectLanguage(page, 'vi', 'home after switching back');
    });
    expect(prefCalls.count(), 'one updateMyPreferences per switch').toBe(2);
  });
});
