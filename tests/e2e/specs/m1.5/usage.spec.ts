// T-048 (written before T-051/T-052): INT-011.2 the Admin usage panel.
// TC-046 (UI part; BE-044 AC1, FE-040 AC2): database and file-storage size against the free limits
// (1 GB and 10 GB by default, Q-053) from the real getUsage; the warning follows the API's flag at
// 79.9% / 80.0% / 95%; a failing provider shows an error state, not zero; a Recruiter gets no menu
// item, the permission-denied state and 403.
// The exact 80% boundary of the numbers themselves and a second configured limit are the backend
// half of TC-046 (T-051). Selectors: src/admin.ts.
//
// The boundary and error states use a stubbed getUsage on a SECOND page of the same signed-in
// context. That page is not recorded by flowStep, so a stubbed answer is never graph evidence.
import { USAGE_API, USAGE_PATH, usageUi, type Usage, type UsageMeter } from '../../src/admin.ts';
import { countCalls, isResponse } from '../../src/api.ts';
import { expect, test } from '../../src/fixtures.ts';
import { seedParseItem } from '../../src/review.ts';
import { uniqueCv } from '../../src/review-flows.ts';
import { PATHS, ui } from '../../src/ui.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';

const GIB = 1024 ** 3;

test.describe('INT-011 usage', { tag: ['@M1.5', '@INT-011'] }, () => {
  test.describe.configure({ timeout: 150_000 });

  test('TC-046 the Admin sees database and storage use against the free limits, and the last backup', async ({
    page,
    openApp,
    flowStep,
    signIn,
  }, testInfo) => {
    await signIn(BOOTSTRAP_ADMIN.email);
    // A stored CV, so "storage used" has to be more than a placeholder.
    const { file } = uniqueCv('usage', testInfo.project.name);
    await seedParseItem(page.request, [file]);
    const u = usageUi(page);

    await openApp(PATHS.home);
    const body = await flowStep('INT-011.2', async () => {
      await expect(u.nav, 'usage menu item (T-052)').toBeVisible({ timeout: 10_000 });
      const res = page.waitForResponse(isResponse('GET', USAGE_API));
      await u.nav.click();
      const r = await res;
      expect(r.status(), 'getUsage (T-051)').toBe(200);
      await expect(u.panel).toBeVisible();
      return (await r.json()) as Usage;
    });

    expect(body.database.limitBytes, 'Neon Free storage (Q-053)').toBe(GIB);
    expect(body.storage.limitBytes, 'R2 free storage (Q-053)').toBe(10 * GIB);
    expect(body.database.usedBytes, 'a real database is not empty').toBeGreaterThan(0);
    expect(body.storage.usedBytes, 'counts the stored CV').toBeGreaterThanOrEqual(
      file.buffer.length,
    );
    for (const name of ['database', 'storage'] as const) {
      const meter = body[name];
      expect(meter.ratio).toBeCloseTo(meter.usedBytes / meter.limitBytes, 6);
      expect(meter.warning).toBe(meter.ratio >= 0.8);
      await expect(u[name]).toHaveAttribute('data-used-bytes', String(meter.usedBytes));
      await expect(u[name]).toHaveAttribute('data-limit-bytes', String(meter.limitBytes));
      await expect(u[name]).toHaveAttribute('data-warning', String(meter.warning));
      await expect(u[name], 'the numbers are readable').toHaveText(/\d/);
      await expect(u.warningOf(name)).toHaveCount(meter.warning ? 1 : 0);
    }
    await expect(u.lastBackup).toHaveAttribute('data-at', body.lastBackupAt ?? '');
    await expect(u.lastBackup, 'says something also when there is no backup yet').toHaveText(/\S/);
  });

  test('TC-046 warning from 80.0% and not at 79.9%; a failing provider is an error, not zero', async ({
    context,
    signIn,
  }) => {
    await signIn(BOOTSTRAP_ADMIN.email);
    const meter = (ratio: number): UsageMeter => ({
      usedBytes: Math.round(ratio * GIB),
      limitBytes: GIB,
      ratio,
      warning: ratio >= 0.8,
    });
    const answer = (database: number, storage: number, lastBackupAt: string | null): Usage => ({
      database: meter(database),
      storage: meter(storage),
      lastBackupAt,
      measuredAt: '2026-12-20T03:00:00.000Z',
    });
    let reply: { status: number; json: unknown } = {
      status: 200,
      json: answer(0.799, 0.8, null),
    };
    const page = await context.newPage();
    await page.route(
      (url) => url.pathname === USAGE_API,
      (route) => route.fulfill(reply),
    );
    const u = usageUi(page);

    await page.goto(USAGE_PATH);
    await expect(u.database, 'usage panel (T-052)').toHaveAttribute('data-warning', 'false');
    await expect(u.warningOf('database'), '79.9%').toHaveCount(0);
    await expect(u.storage).toHaveAttribute('data-warning', 'true');
    await expect(u.warningOf('storage'), '80.0%').toBeVisible();
    await expect(u.lastBackup).toHaveAttribute('data-at', '');

    reply = { status: 200, json: answer(0.95, 0.5, '2026-12-19T19:00:00.000Z') };
    await page.reload();
    await expect(u.warningOf('database'), '95%').toBeVisible();
    await expect(u.warningOf('storage')).toHaveCount(0);
    await expect(u.lastBackup).toHaveAttribute('data-at', '2026-12-19T19:00:00.000Z');

    reply = {
      status: 500,
      json: {
        code: 'INTERNAL_ERROR',
        message_vi: 'Lỗi hệ thống.',
        message_en: 'Internal error.',
        requestId: 'e2e-usage-error',
      },
    };
    await page.reload();
    await expect(u.error).toBeVisible();
    await expect(u.error).toHaveAttribute('role', 'alert');
    await expect(u.database).toHaveCount(0);
    await expect(u.storage).toHaveCount(0);
    await page.close();
  });

  test('TC-046 a Recruiter has no usage menu item, sees permission denied and gets 403', async ({
    page,
    openApp,
    signIn,
    newUser,
  }) => {
    const recruiter = await newUser('usage-recruiter');
    await signIn(recruiter.email);
    const u = usageUi(page);
    const calls = countCalls(page, 'GET', USAGE_API);

    await openApp(USAGE_PATH);
    await expect(ui(page).permissionDenied('vi'), 'T-052').toBeVisible();
    await expect(u.nav).toHaveCount(0);
    await expect(u.panel).toHaveCount(0);
    expect(calls.count(), 'no getUsage call for a Recruiter').toBe(0);
    const res = await page.request.get(USAGE_API);
    expect(res.status(), 'BE-003 AC1: getUsage is Admin-only (T-051)').toBe(403);
  });
});
