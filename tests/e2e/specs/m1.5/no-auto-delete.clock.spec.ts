// T-048, TC-114 (BR-002, BE-003 AC1, BE-010 statement): M1 deletes no talent by itself. The static
// half (no export, retention or auto-delete operation or job) is tests/e2e/test/no-auto-delete.test.ts.
// Here: a talent whose consent was withdrawn is still complete 100 days later, after the full
// maintenance run. Green from the start (it checks an absence).
// Moves the backend clock (T-061), so it runs in desktop-chrome-clock only. The full run at +100
// days purges every session, so this signs in with contexts of its own and never uses adminApi.
import type { APIRequestContext } from '@playwright/test';
import { makeE2eTalents } from '@tahub/synthdata';
import { signInWithLink } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { APP_ORIGIN, BACKEND_ORIGIN, IGNORE_TLS_ERRORS, SYNTH_SEED } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { createTalent, getCatalogues, getTalent, patchTalent } from '../../src/talents.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';

const DAY = 24 * 3_600_000;

test.describe('TC-114 no automatic deletion', { tag: ['@M1.5', '@clock'] }, () => {
  test.describe.configure({ timeout: 120_000 });

  test('TC-114 a withdrawn talent is still complete after 100 days and a full maintenance run', async ({
    playwright,
    mail,
    clock,
    request,
  }) => {
    const contexts: APIRequestContext[] = [];
    const admin = async (): Promise<APIRequestContext> => {
      const ctx = await playwright.request.newContext({
        baseURL: APP_ORIGIN,
        ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
      });
      contexts.push(ctx);
      await signInWithLink(ctx, mail, BOOTSTRAP_ADMIN.email);
      return ctx;
    };

    const before = await admin();
    const fixture = makeE2eTalents(SYNTH_SEED, `keep-${attemptId()}`, 0).duc;
    const catalogues = await getCatalogues(before);
    const created = await createTalent(before, fixture, {
      application: {
        positionId: catalogues.positions[0]?.id ?? null,
        statusCode: 'NEW',
        channelCode: null,
      },
    });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
      new Date(),
    );
    const withdrawn = await patchTalent(before, created.id, {
      consentWithdrawal: { withdrawnDate: today, note: 'synthetic' },
    });
    expect(withdrawn.consentStatus).toBe('withdrawn');

    await clock.set(new Date(Date.now() + 100 * DAY));
    const run = await request.post(`${BACKEND_ORIGIN}/__test/maintenance`, {
      data: { scope: 'full' },
    });
    expect(run.status(), 'test hook POST /__test/maintenance').toBe(200);
    expect(await run.json()).toMatchObject({ databasePartRan: true });

    const after = await getTalent(await admin(), created.id);
    expect(after.consentStatus).toBe('withdrawn');
    expect(after.fullName).toBe(fixture.fullName);
    expect(after.contacts).toHaveLength(created.contacts.length);
    expect(after.applications).toHaveLength(1);
    await Promise.all(contexts.map((c) => c.dispose()));
  });
});
