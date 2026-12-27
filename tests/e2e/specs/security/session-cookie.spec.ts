// TC-107 (T-056): the session cookie and cross-site protections seen from a real browser. The
// cookie attributes of a sign-in are also asserted by M1.1 sign-in.spec (TC-018 part); here: the
// Set-Cookie header itself and its lifetime, no token or session id reachable by page scripts, a
// copied cookie dead after sign-out, and a third-party page's form post refused.
import { API, PATH, SESSION_COOKIE, isResponse, requestSignInLink } from '../../src/api.ts';
import { tokenFromLink, waitForSignInLink } from '../../src/api.ts';
import { APP_ORIGIN, IGNORE_TLS_ERRORS } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { PATHS, ui } from '../../src/ui.ts';

/** ADR-0015 / BE-002: a session lasts at most 12 h. */
const MAX_SESSION_S = 12 * 3600;

test.describe('TC-107 session cookie', { tag: ['@security', '@M1.6'] }, () => {
  test.describe.configure({ timeout: 90_000 });

  test('TC-107 HttpOnly Secure __Host- cookie, nothing readable by scripts, dead after sign-out', async ({
    page,
    flowStep,
    newUser,
    mail,
    playwright,
  }) => {
    const user = await newUser('sec-cookie');
    const u = ui(page);
    const since = new Date();
    await requestSignInLink(page.request, user.email); // set-up: the email step is M1.1's TC
    const link = await waitForSignInLink(mail, user.email, since);
    const token = tokenFromLink(link);

    await flowStep('INT-001.4', async () => {
      await page.goto(link);
      await expect(u.confirmSignIn).toBeVisible();
      await page.waitForLoadState('networkidle');
    });
    const confirm = await flowStep('INT-001.5', async () => {
      const res = page.waitForResponse(isResponse('POST', PATH.sessions));
      await u.confirmSignIn.click();
      const r = await res;
      expect(r.status()).toBe(200);
      await expect(u.signOut).toBeVisible();
      return r;
    });

    const setCookie = (await confirm.headerValue('set-cookie')) ?? '';
    const [pair = '', ...attributes] = setCookie.split(';').map((s) => s.trim());
    const value = pair.slice(pair.indexOf('=') + 1);
    expect(pair.startsWith(`${SESSION_COOKIE}=`), 'the __Host- session cookie').toBe(true);
    const attr = new Map(
      attributes.map((a) => {
        const [k = '', v = ''] = a.split('=');
        return [k.toLowerCase(), v];
      }),
    );
    expect([...attr.keys()].sort()).toEqual(['httponly', 'max-age', 'path', 'samesite', 'secure']);
    expect(attr.get('path')).toBe('/');
    expect(attr.get('samesite')).toBe('Lax');
    expect(Number(attr.get('max-age'))).toBeGreaterThan(0);
    expect(Number(attr.get('max-age'))).toBeLessThanOrEqual(MAX_SESSION_S);
    expect(await confirm.text(), 'the session id is not in the body').not.toContain(value);

    const reachable = await page.evaluate(() =>
      JSON.stringify({
        cookie: document.cookie,
        local: { ...localStorage },
        session: { ...sessionStorage },
        url: location.href,
      }),
    );
    expect(reachable).not.toContain(value);
    expect(reachable).not.toContain(token);
    expect(reachable).not.toContain(SESSION_COOKIE);

    await flowStep('INT-002.1', async () => {
      const res = page.waitForResponse(isResponse('DELETE', PATH.currentSession));
      await u.signOut.click();
      expect((await res).status()).toBe(204);
      await expect(u.signInForm).toBeVisible();
    });
    const replay = await playwright.request.newContext({
      baseURL: APP_ORIGIN,
      ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
      extraHTTPHeaders: { Cookie: `${SESSION_COOKIE}=${value}` },
    });
    expect((await replay.get(`${API}/auth/sessions/current`)).status(), 'copied cookie').toBe(401);
    await replay.dispose();
  });

  test('TC-107 a form posted by another site carries no session and is refused', async ({
    page,
    signIn,
    newUser,
    originGuard,
  }) => {
    const user = await newUser('sec-csrf');
    await signIn(user.email);
    // A third-party page, served by the test (no network): a different site than the app.
    const evil = 'https://attacker.example.test/';
    await page.route(evil, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<form id="f" method="post" enctype="text/plain" action="${APP_ORIGIN}${API}/talents">
<input name='{"talent":{"fullName":"CSRF","x":"' value='"},"consent":{"source":"other"}}'></form>`,
      }),
    );
    await page.goto(evil);
    const response = page.waitForResponse(isResponse('POST', `${API}/talents`));
    await page.evaluate(() => (document.getElementById('f') as HTMLFormElement).submit());
    const res = await response;
    expect(res.status()).toBe(403);
    const sent = await res.request().allHeaders();
    expect(sent.cookie ?? '', 'SameSite=Lax: no session cookie').not.toContain(SESSION_COOKIE);
    expect(sent.origin).toBe('https://attacker.example.test');
    // The one request outside the app origin is the attacker page itself.
    expect(originGuard.violations.map((v) => v.url)).toEqual(['https://attacker.example.test']);
    originGuard.violations.length = 0;
    await page.waitForURL(`**${API}/talents`); // the form navigation has finished
    await page.goto(PATHS.home);
    await expect(ui(page).signOut, 'the session itself is untouched').toBeVisible();
  });
});
