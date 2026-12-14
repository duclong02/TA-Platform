// T-013 (written before T-015/T-018): INT-002 sign out. TC-016: FE-002 AC4, sign-out on every
// page; the session ends at once (BE-002 AC6); the back button does not show the page's data.
// The pages are the M1.1 pages; each later milestone adds its top-level pages to SIGNED_IN_PAGES
// (talents, a talent profile, review queue, failed list, upload, positions, settings).
import type { Page } from '@playwright/test';
import { PATH, currentSession, isResponse } from '../../src/api.ts';
import { expect, test, type FlowStepFn } from '../../src/fixtures.ts';
import { PATHS, ui } from '../../src/ui.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';

interface SignedInPage {
  name: string;
  path: string;
  /** Opens the page after the app has booted at `/`, inside the flow step that loads its data. */
  open: (page: Page, flowStep: FlowStepFn) => Promise<void>;
  /** Something only a signed-in user may see on that page. */
  data: (page: Page) => ReturnType<Page['locator']>;
}

const SIGNED_IN_PAGES: SignedInPage[] = [
  {
    name: 'home',
    path: PATHS.home,
    open: () => Promise.resolve(),
    data: (page) => ui(page).signOut,
  },
  {
    name: 'health',
    path: PATHS.health,
    open: (page, flowStep) =>
      flowStep('INT-013.1', async () => {
        await ui(page).navHealth.click();
        await expect(page.getByTestId('health-status')).toBeVisible();
      }),
    // /health is public (T-018): after sign-out only the signed-in header must be gone.
    data: (page) => ui(page).signOut,
  },
  {
    name: 'users',
    path: PATHS.users,
    open: (page, flowStep) =>
      flowStep('INT-003.1', async () => {
        await ui(page).navUsers.click();
        await expect(ui(page).usersTable).toBeVisible();
      }),
    data: (page) => ui(page).usersTable,
  },
];

test.describe('INT-002 sign out', { tag: ['@M1.1', '@INT-002'] }, () => {
  test.describe.configure({ timeout: 90_000 });

  for (const p of SIGNED_IN_PAGES) {
    test(`TC-016 sign-out from the ${p.name} page ends the session; back shows no data`, async ({
      page,
      openApp,
      flowStep,
      signIn,
    }) => {
      const u = ui(page);
      await signIn(BOOTSTRAP_ADMIN.email);
      await openApp(PATHS.home);
      await p.open(page, flowStep);
      await expect(page).toHaveURL(new RegExp(`${p.path === '/' ? '/' : p.path}(\\?|#|$)`));

      await flowStep('INT-002.1', async () => {
        const res = page.waitForResponse(isResponse('DELETE', PATH.currentSession));
        await expect(u.signOut, 'FE-002 AC4: sign-out on this page').toBeVisible();
        await u.signOut.click();
        expect((await res).status()).toBe(204);
        await expect(u.signInForm).toBeVisible();
        await expect(u.signOut).toHaveCount(0);
        // Back button: the page's data does not come back (no cached signed-in view).
        await page.goBack();
        await page.waitForLoadState('networkidle');
        await expect(p.data(page)).toHaveCount(0);
      });
      expect(await currentSession(page.request), 'BE-002 AC6: the session ended').toBeNull();
    });
  }
});
