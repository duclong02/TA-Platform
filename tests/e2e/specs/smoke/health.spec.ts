// T-011 smoke: the walking skeleton (browser -> Worker -> real backend) in every project.
// TC-130 (E2E part): the health page and getHealth through the Worker; no database connection;
// the backend refuses a direct call without the proxy secret. TC-018 harness part: every page
// request stays on the app origin (originGuard fixture, automatic in every test). TC-018 itself
// (sign-in and upload on the mobile profiles) is not claimed here: its ID goes on the M1.1/M1.3
// specs, so the graph does not mark NFR-008 / FE-002 AC5 as passed by a health page.
import pg from 'pg';
import { BACKEND_ORIGIN, E2E_DB_NAME, PG_ADMIN_URL, gitSha } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';

async function backendDbSessions(): Promise<number> {
  const c = new pg.Client({ connectionString: PG_ADMIN_URL });
  await c.connect();
  try {
    const r = await c.query<{ n: string }>(
      "SELECT count(*) AS n FROM pg_stat_activity WHERE datname = $1 AND application_name LIKE 'tahub-%'",
      [E2E_DB_NAME],
    );
    return Number(r.rows[0]?.n ?? 0);
  } finally {
    await c.end();
  }
}

test.describe('health through the Worker', { tag: ['@smoke', '@M1.0', '@INT-013'] }, () => {
  test('TC-130 health page shows ok and the version via the Worker', async ({
    page,
    openApp,
    flowStep,
  }) => {
    await openApp('/');
    await expect(page.locator('h1')).toBeVisible();

    const healthCall = await flowStep('INT-013.1', async () => {
      const response = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/health');
      // Client-side navigation from the shell's menu, so the call lands in this step's window.
      await page.locator('nav a[href="/health"]').click();
      const r = await response;
      await expect(page.getByTestId('health-status')).toBeVisible();
      return r;
    });

    expect(healthCall.status()).toBe(200);
    expect(new URL(healthCall.url()).origin).toBe(new URL(page.url()).origin);
    expect(healthCall.headers()['cache-control']).toBe('no-store');
    const body = (await healthCall.json()) as Record<string, unknown>;
    expect(body).toEqual({ status: 'ok', version: gitSha() });
    await expect(page.getByTestId('health-version')).toHaveText(gitSha());
    await expect(page).toHaveURL(/\/health$/);
  });

  test('TC-130 getHealth: exact body via the Worker, 403 without the proxy secret, no database connection', async ({
    request,
  }) => {
    const viaWorker = await request.get('/api/v1/health');
    expect(viaWorker.status()).toBe(200);
    expect(await viaWorker.json()).toEqual({ status: 'ok', version: gitSha() });

    const direct = await request.get(`${BACKEND_ORIGIN}/api/v1/health`);
    expect(direct.status()).toBe(403);

    // getHealth makes no database call (ADR-0004/0009): the backend has opened no connection.
    expect(await backendDbSessions()).toBe(0);
  });
});

test.describe('test hooks', { tag: ['@smoke', '@M1.0'] }, () => {
  test('T-061 clock hook answers on the backend and not through the Worker', async ({
    clock,
    request,
  }, testInfo) => {
    // One backend clock for all workers: move it from one project only.
    test.skip(
      testInfo.project.name !== 'desktop-chrome',
      'clock is moved from desktop-chrome only',
    );
    const at = '2027-01-15T02:00:00.000Z';
    expect((await clock.set(at)).now).toBe(at);
    expect((await clock.advance(60_000)).now).toBe('2027-01-15T02:01:00.000Z');
    // The Worker forwards /api/* only; the hook is not reachable from the app origin.
    const viaWorker = await request.post('/__test/clock', { data: { reset: true } });
    expect(await viaWorker.text()).not.toContain('"now"');
  });
});
