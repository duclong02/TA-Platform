// T-013 (written before T-015/T-018): INT-012 open the app (restore session), incl. 1x.
// TC-129 (a) a signed-in profile opened on a deep link: getCurrentSession once per app load, the
// requested page with the role-based menu; (b) no cookie: 401, no error banner, the sign-in page
// (then INT-001.1), and the deep link is kept for after sign-in. (c) a session past its end is in
// session-expiry.clock.spec.ts (it moves the backend clock).
import { PATH, countCalls, isResponse, waitForSignInLink } from '../../src/api.ts';
import { expect, test } from '../../src/fixtures.ts';
import { withLock } from '../../src/lock.ts';
import { PATHS, ui } from '../../src/ui.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';

test.describe(
  'INT-012 open the app and restore the session',
  { tag: ['@M1.1', '@INT-012'] },
  () => {
    test.describe.configure({ timeout: 90_000 });

    test('TC-129 a signed-in profile opened on a deep link restores the session once, with the Admin menu', async ({
      page,
      openApp,
      flowStep,
      signIn,
    }) => {
      const u = ui(page);
      await signIn(BOOTSTRAP_ADMIN.email);
      const sessionCalls = countCalls(page, 'GET', PATH.currentSession);

      const restored = await openApp(PATHS.users, { untilSession: true });
      expect(restored?.status()).toBe(200);
      await flowStep('INT-003.1', async () => {
        await expect(u.usersTable).toBeVisible();
        await expect(u.userRow(BOOTSTRAP_ADMIN.email)).toBeVisible();
        await expect(u.navUsers, 'FE-003 AC2: the Admin sees the Users menu item').toBeVisible();
      });
      expect(page.url()).toContain(PATHS.users);

      // A client-side route change does not ask for the session again (T-018: once per app load).
      await flowStep('INT-013.1', async () => {
        await u.navHealth.click();
        await expect(page.getByTestId('health-status')).toBeVisible();
      });
      expect(sessionCalls.count(), 'getCurrentSession once per app load').toBe(1);
    });

    test('TC-129 without a session the sign-in page opens, without an error, and the deep link is kept', async ({
      page,
      openApp,
      flowStep,
      mail,
    }) => {
      const u = ui(page);
      const sessionCalls = countCalls(page, 'GET', PATH.currentSession);
      const userCalls = countCalls(page, 'GET', PATH.users);

      const restored = await openApp(PATHS.users, { untilSession: true });
      expect(restored?.status()).toBe(401);
      await flowStep('INT-012.1x', async () => {
        await expect(u.signInForm).toBeVisible();
        await expect(page).toHaveURL(/\/sign-in(\?|#|$)/);
        await page.waitForLoadState('networkidle');
        await expect(u.alert, 'the 401 is an expected branch, not an error').toHaveCount(0);
        await expect(u.signOut).toHaveCount(0);
      });
      expect(sessionCalls.count(), 'one getCurrentSession, no reload loop').toBe(1);
      expect(userCalls.count(), 'no page data is requested without a session').toBe(0);

      // INT-012.1x -> INT-001.1, then sign in: the user lands on the deep link. The link is read
      // from the bootstrap Admin's mail, so the sign-in holds that address's lock (src/lock.ts).
      await withLock(BOOTSTRAP_ADMIN.email, async () => {
        await flowStep('INT-001.1', async () => {
          await u.signInEmail.fill(BOOTSTRAP_ADMIN.email);
        });
        const since = new Date();
        await flowStep('INT-001.2', async () => {
          const res = page.waitForResponse(isResponse('POST', PATH.signInLinks));
          await u.signInSubmit.click();
          expect((await res).status()).toBe(202);
        });
        const link = await flowStep('INT-001.3', () =>
          waitForSignInLink(mail, BOOTSTRAP_ADMIN.email, since),
        );
        await flowStep('INT-001.4', async () => {
          await page.goto(link);
          await expect(u.confirmSignIn).toBeVisible();
          await page.waitForLoadState('networkidle');
        });
        // The window closes at the confirm answer, so the deep link's data call is in INT-003.1.
        await flowStep('INT-001.5', async () => {
          const res = page.waitForResponse(isResponse('POST', PATH.sessions));
          await u.confirmSignIn.click();
          expect((await res).status()).toBe(200);
        });
      });
      await flowStep('INT-003.1', async () => {
        await expect(page).toHaveURL(new RegExp(`${PATHS.users}(\\?|#|$)`));
        await expect(u.usersTable).toBeVisible();
      });
    });
  },
);
