// T-013 (written before T-015/T-018): TC-129 (c), a session that has passed its end (BE-002 AC4:
// min(23:59:59 Asia/Ho_Chi_Minh, sign-in + 12 h)) opens the sign-in page, without an error.
// Moves the backend clock (T-061), so it runs in the `desktop-chrome-clock` project only, after the
// browser projects (playwright.config.ts). The exact cut-off rules are integration TC-010.
import { currentSession } from '../../src/api.ts';
import { expect, test } from '../../src/fixtures.ts';
import { PATHS, ui } from '../../src/ui.ts';

const HOUR = 3_600_000;
/** 08:00 in Asia/Ho_Chi_Minh: the 12 h rule ends the session (20:00) before 23:59:59. */
const MORNING_ICT = '2027-03-01T01:00:00.000Z';

test.describe('INT-012 a session past its end', { tag: ['@M1.1', '@INT-012', '@clock'] }, () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 });

  test('TC-129 a session past its end opens the sign-in page without an error', async ({
    page,
    openApp,
    flowStep,
    newUser,
    signIn,
    clock,
  }) => {
    const u = ui(page);
    const user = await newUser('expiry'); // created before the clock moves (adminApi session)
    await clock.set(MORNING_ICT);
    await signIn(user.email);

    // 11 h 58 min later: still signed in.
    await clock.advance(11 * HOUR + 58 * 60_000);
    const before = await openApp(PATHS.home, { untilSession: true });
    expect(before?.status()).toBe(200);
    await expect(u.signOut).toBeVisible();

    // 3 min later the 12 h are over: the next app load gets 401 and shows the sign-in page.
    await clock.advance(3 * 60_000);
    const after = await openApp(PATHS.home, { untilSession: true });
    expect(after?.status()).toBe(401);
    await flowStep('INT-012.1x', async () => {
      await expect(u.signInForm).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(u.alert).toHaveCount(0);
    });
    expect(await currentSession(page.request)).toBeNull();
  });
});
