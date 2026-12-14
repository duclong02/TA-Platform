// T-013 (written before T-015/T-016/T-018): INT-001 sign in with a magic link, incl. 5x.
// TC-015: FE-002 AC1 (same message for every email), AC2 (Sign in button; the link is used only
// when pressed), AC3 (used link -> error + "send a new link" -> back to the email step), BR-004.
// The sign-in and confirm pages make no session call (T-018), so they are opened inside the INT-001
// steps, not with openApp (INT-012.1). Runs in every project: the mobile profiles also check the session cookie is first-party,
// Secure and HttpOnly (TC-018 sign-in part; TC-018 is claimed with the upload part in M1.3, so it
// is not in a title here). Mail comes from the capture source (src/mail.ts), never a real inbox.
import type { Page } from '@playwright/test';
import {
  PATH,
  SESSION_COOKIE,
  countCalls,
  currentSession,
  isResponse,
  tokenFromLink,
  waitForSignInLink,
} from '../../src/api.ts';
import { expect, test } from '../../src/fixtures.ts';
import { PATHS, ui } from '../../src/ui.ts';
import { uniqueUser } from '../../src/users.ts';

/** FE-002 AC1, verbatim from docs/requirements/frontend.md. */
const AC1_EN = 'If this email is registered, a sign-in link has been sent (valid 1 hour)';
/** apps/frontend/src/i18n LOCALE_STORAGE_KEY: the stored choice before sign-in (ADR-0016). */
const LOCALE_KEY = 'tahub.locale';

/** The sign-in page makes no API call (T-018), so loading it is part of INT-001.1, not INT-012.1. */
async function openSignIn(page: Page): Promise<void> {
  await page.goto(PATHS.signIn);
  await page.waitForLoadState('networkidle');
}

test.describe('INT-001 sign in with a magic link', { tag: ['@M1.1', '@INT-001'] }, () => {
  test.describe.configure({ timeout: 90_000 });
  test('TC-015 same message for an unknown email; sign in by link; a used link offers a new link', async ({
    page,
    flowStep,
    mail,
    newUser,
  }, testInfo) => {
    const u = ui(page);
    const confirms = countCalls(page, 'POST', PATH.sessions);

    // FE-002 AC1 / BE-002 AC2: an address that was never invited gets the same answer and no mail.
    const stranger = uniqueUser('stranger', testInfo.project.name).email;
    await flowStep('INT-001.1', async () => {
      await openSignIn(page);
      await u.signInEmail.fill(stranger);
    });
    const strangerSince = new Date();
    const strangerText = await flowStep('INT-001.2', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.signInLinks));
      await u.signInSubmit.click();
      expect((await res).status()).toBe(202);
      await expect(u.signInSent).toBeVisible();
      return (await u.signInSent.innerText()).trim();
    });
    await mail.expectNoMessage({ to: stranger, since: strangerSince });

    // An invited user (status `invited` until the first sign-in).
    const user = await newUser('signin');
    await flowStep('INT-001.1', async () => {
      await openSignIn(page);
      await u.signInEmail.fill(user.email);
    });
    const since = new Date();
    await flowStep('INT-001.2', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.signInLinks));
      await u.signInSubmit.click();
      expect((await res).status()).toBe(202);
      await expect(u.signInSent).toBeVisible();
      expect((await u.signInSent.innerText()).trim(), 'FE-002 AC1: same text for every email').toBe(
        strangerText,
      );
    });
    const link = await flowStep('INT-001.3', async () => {
      const l = await waitForSignInLink(mail, user.email, since);
      tokenFromLink(l); // on the app origin, /sign-in/confirm#t=<token> (ADR-0015)
      return l;
    });

    // FE-002 AC2: opening the link shows "Sign in" and does not use the link.
    await flowStep('INT-001.4', async () => {
      await page.goto(link);
      await expect(u.confirmSignIn).toBeVisible();
      await page.waitForLoadState('networkidle');
    });
    expect(confirms.count(), 'FE-002 AC2: no confirmSignInLink before the button is pressed').toBe(
      0,
    );
    expect(await currentSession(page.request), 'not signed in before pressing Sign in').toBeNull();

    await flowStep('INT-001.5', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.sessions));
      await u.confirmSignIn.click();
      expect((await res).status()).toBe(200);
      await expect(u.signOut).toBeVisible();
    });
    expect((await currentSession(page.request))?.user.email).toBe(user.email);
    const cookie = (await page.context().cookies()).find((c) => c.name === SESSION_COOKIE);
    expect(cookie, `${SESSION_COOKIE} set (ADR-0015)`).toBeDefined();
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
      path: '/',
      domain: new URL(page.url()).hostname, // host-only, first-party (one origin, TC-018)
    });

    // FE-002 AC3 / INT-001.5x: the used link (e.g. opened again on another device).
    await page.context().clearCookies();
    await flowStep('INT-001.5x', async () => {
      await page.goto(link);
      await expect(u.confirmSignIn).toBeVisible();
      const res = page.waitForResponse(isResponse('POST', PATH.sessions));
      await u.confirmSignIn.click();
      const r = await res;
      expect(r.status()).toBe(401);
      expect(((await r.json()) as { code: string }).code).toBe('LINK_INVALID');
      await expect(u.linkInvalid).toBeVisible();
      await expect(u.requestNewLink).toBeVisible();
    });
    expect(await currentSession(page.request)).toBeNull();

    // INT-001.5x -> INT-001.1: "send a new link" goes back to the email step; the new link works.
    await flowStep('INT-001.1', async () => {
      await u.requestNewLink.click();
      await expect(u.signInEmail).toBeVisible();
      if ((await u.signInEmail.inputValue()) === '') await u.signInEmail.fill(user.email);
    });
    const since2 = new Date();
    await flowStep('INT-001.2', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.signInLinks));
      await u.signInSubmit.click();
      expect((await res).status()).toBe(202);
      await expect(u.signInSent).toBeVisible();
    });
    const link2 = await flowStep('INT-001.3', () => waitForSignInLink(mail, user.email, since2));
    expect(link2, 'a new link, not the used one').not.toBe(link);
    await flowStep('INT-001.4', async () => {
      await page.goto(link2);
      await expect(u.confirmSignIn).toBeVisible();
      await page.waitForLoadState('networkidle');
    });
    await flowStep('INT-001.5', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.sessions));
      await u.confirmSignIn.click();
      expect((await res).status()).toBe(200);
      await expect(u.signOut).toBeVisible();
    });
    expect((await currentSession(page.request))?.user.email).toBe(user.email);
  });

  test('TC-015 the message after entering an email is the FE-002 AC1 text', async ({
    page,
    flowStep,
  }, testInfo) => {
    // English chosen before sign-in (stored locally; ADR-0016 order: account, stored, vi).
    await page.addInitScript(
      ([key]) => window.localStorage.setItem(key as string, 'en'),
      [LOCALE_KEY],
    );
    const u = ui(page);
    await flowStep('INT-001.1', async () => {
      await openSignIn(page);
      await u.signInEmail.fill(uniqueUser('ac1', testInfo.project.name).email);
    });
    await flowStep('INT-001.2', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.signInLinks));
      await u.signInSubmit.click();
      expect((await res).status()).toBe(202);
      await expect(u.signInSent).toContainText(AC1_EN);
    });
  });
});
