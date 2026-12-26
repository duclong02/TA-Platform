// T-011 smoke: the walking skeleton (browser -> Worker -> real backend) in every project.
// TC-130 (E2E part): the health page and getHealth through the Worker; no database connection;
// the backend refuses a direct call without the proxy secret. TC-018 harness part: every page
// request stays on the app origin (originGuard fixture, automatic in every test). TC-018 itself
// (sign-in and upload on the mobile profiles) is not claimed here: its ID goes on the M1.1/M1.3
// specs, so the graph does not mark NFR-008 / FE-002 AC5 as passed by a health page.
import pg from 'pg';
import { BACKEND_ORIGIN, E2E_DB_NAME, LOCAL_STACK, PG_ADMIN_URL, gitSha } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';

// Against a deployed environment (staging smoke) only the app origin can be reached.
const LOCAL_ONLY = 'needs the local stack: test hooks, test inbox, direct backend';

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
    // Since M1.1 the E2E backend creates the bootstrap Admin at start (ADMIN_BOOTSTRAP_EMAIL,
    // T-014), so its pool may already hold a connection: getHealth must not open another one.
    const before = LOCAL_STACK ? await backendDbSessions() : 0;
    const viaWorker = await request.get('/api/v1/health');
    expect(viaWorker.status()).toBe(200);
    expect(await viaWorker.json()).toEqual({ status: 'ok', version: gitSha() });
    // The rest asks the backend and its database directly; a deployed environment exposes neither.
    if (!LOCAL_STACK) return;

    const direct = await request.get(`${BACKEND_ORIGIN}/api/v1/health`);
    expect(direct.status()).toBe(403);

    // getHealth makes no database call (ADR-0004/0009): no new backend connection. The "no
    // connection at all on a start without ADMIN_BOOTSTRAP_EMAIL" part is the backend's TC-130
    // integration test (apps/backend/src/database/db-baseline.int-spec.ts).
    for (let i = 0; i < 5; i++) expect((await request.get('/api/v1/health')).status()).toBe(200);
    expect(await backendDbSessions()).toBeLessThanOrEqual(before);
  });
});

test.describe('test hooks', { tag: ['@smoke', '@M1.0'] }, () => {
  test('T-061 clock hook answers on the backend and not through the Worker', async ({
    clock,
    request,
  }, testInfo) => {
    test.skip(!LOCAL_STACK, LOCAL_ONLY);
    // One backend clock for all workers: move it from one project only.
    test.skip(
      testInfo.project.name !== 'desktop-chrome',
      'clock is moved from desktop-chrome only',
    );
    // Frozen at the real time and moved by 1 s only: the clock is shared with every other test
    // running in parallel (their sessions and links must not expire because of this check).
    const at = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
    expect((await clock.set(at)).now).toBe(at);
    expect((await clock.advance(1_000)).now).toBe(new Date(Date.parse(at) + 1_000).toISOString());
    // The Worker forwards /api/* only; the hook is not reachable from the app origin.
    const viaWorker = await request.post('/__test/clock', { data: { reset: true } });
    expect(await viaWorker.text()).not.toContain('"now"');
  });
});

test.describe('mail capture', { tag: ['@smoke', '@M1.0'] }, () => {
  test('T-016 captured mail is readable from the configured source (default: backend test inbox)', async ({
    mail,
    request,
  }) => {
    test.skip(!LOCAL_STACK, LOCAL_ONLY);
    await mail.requireAvailable();
    expect(Array.isArray(await mail.list())).toBe(true);
    // The inbox is a test hook on the backend only: the Worker does not forward it.
    const viaWorker = await request.get('/__test/mail/api/v1/info');
    expect(await viaWorker.text()).not.toContain('tahub-capture');
  });
});
