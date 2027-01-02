// TC-106 (T-056): every operation, every role, anonymous. The operation list and who may call it
// come from the contract's `x-roles` (src/security/matrix.ts), so a new operation is swept
// automatically and an untagged one fails. TC-127 (listUsers readable by a Recruiter) is part of
// it; TC-131 (internal operations) and TC-107 (cross-origin writes) are swept from the same list.
// These are API calls (set-up context, not page requests), so there is no flow step to record.
import { randomBytes, randomUUID } from 'node:crypto';
import type { APIRequestContext, APIResponse } from '@playwright/test';
import { API, SESSION_COOKIE, listUsers, signInWithLink, write } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { APP_ORIGIN, BACKEND_ORIGIN, IGNORE_TLS_ERRORS, LOCAL_STACK } from '../../src/env.ts';
import { createMailReader, expect, test } from '../../src/fixtures.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';
import {
  countByAccess,
  fillPath,
  isStateChanging,
  type MatrixRow,
} from '../../src/security/matrix.ts';
import { adminRequest, assertUntouched, makeTargets, matrix } from '../../src/security/targets.ts';

const rows = matrix();
const session = rows.filter((r) => r.access === 'ANY_SESSION' || r.access === 'ADMIN_ONLY');
const adminOnly = rows.filter((r) => r.access === 'ADMIN_ONLY');

const forbiddenOrigin = 'https://attacker.example.test';

function call(
  req: APIRequestContext,
  row: MatrixRow,
  opts: {
    path?: string;
    data?: unknown;
    origin?: string | null;
    headers?: Record<string, string>;
  } = {},
): Promise<APIResponse> {
  const path = opts.path ?? fillPath(row.path, {}, () => randomUUID());
  const origin = opts.origin === undefined ? APP_ORIGIN : opts.origin;
  return req.fetch(`${API}${path}`, {
    method: row.method,
    headers: { ...(origin === null ? {} : { Origin: origin }), ...opts.headers },
    ...(isStateChanging(row.method) && row.method !== 'DELETE' ? { data: opts.data ?? {} } : {}),
  });
}

const code = async (res: APIResponse): Promise<string | undefined> => {
  try {
    return ((await res.json()) as { code?: string }).code;
  } catch {
    return undefined;
  }
};

const testTag = (project: string, what: string): string => `${what}-${project}-${attemptId()}`;

test.describe('TC-106 authorisation matrix', { tag: ['@security', '@M1.6'] }, () => {
  test.describe.configure({ timeout: 120_000 });

  test('TC-106 the contract tags every operation: counts per access class', () => {
    const counts = countByAccess(rows);
    console.log(`TC-106 operations: ${rows.length} ${JSON.stringify(counts)}`);
    test.info().annotations.push({ type: 'TC-106', description: JSON.stringify(counts) });
    expect(counts.PUBLIC + counts.INTERNAL + counts.ADMIN_ONLY + counts.ANY_SESSION).toBe(
      rows.length,
    );
    expect(session.length).toBeGreaterThan(20);
    expect(adminOnly.map((r) => r.operationId)).not.toContain('listUsers');
  });

  test('TC-106 anonymous and forged cookie: 401 on every session operation', async ({
    request,
    playwright,
  }) => {
    for (const row of session) {
      const res = await call(request, row);
      expect.soft(res.status(), `anonymous ${row.operationId}`).toBe(401);
      expect.soft(await code(res), `anonymous ${row.operationId}`).toBe('UNAUTHENTICATED');
    }
    const forged = await playwright.request.newContext({
      baseURL: APP_ORIGIN,
      ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
      extraHTTPHeaders: {
        Cookie: `${SESSION_COOKIE}=${randomBytes(32).toString('base64url')}`,
      },
    });
    for (const row of session) {
      const res = await call(forged, row);
      expect.soft(res.status(), `forged cookie ${row.operationId}`).toBe(401);
    }
    await forged.dispose();
  });

  test('TC-106 the three PUBLIC operations answer without a session', async ({ request }) => {
    for (const row of rows.filter((r) => r.access === 'PUBLIC')) {
      // Invalid bodies on purpose: reaching validation proves no session was asked for.
      const body =
        row.operationId === 'confirmSignInLink'
          ? { token: randomBytes(32).toString('base64url') }
          : {};
      const res = await call(request, row, { data: body });
      const c = await code(res);
      expect.soft(c, row.operationId).not.toBe('UNAUTHENTICATED');
      expect.soft(c, row.operationId).not.toBe('FORBIDDEN');
      const want = { getHealth: 200, confirmSignInLink: 401, requestSignInLink: 400 }[
        row.operationId
      ];
      expect.soft(res.status(), row.operationId).toBe(want);
    }
  });

  test('TC-106 TC-127 Recruiter: 403 on every Admin operation and nothing changes; listUsers 200; the rest is open', async ({
    page,
    signIn,
    newUser,
    adminApi,
  }, testInfo) => {
    const admin = await adminApi();
    const targets = await makeTargets(admin, testTag(testInfo.project.name, 'rec'));
    const recruiter = await newUser('authz-recruiter');
    await signIn(recruiter.email);

    for (const row of adminOnly) {
      const valid = await adminRequest(admin, row.operationId, targets);
      const res = await call(page.request, row, valid);
      expect.soft(res.status(), `Recruiter ${row.operationId}`).toBe(403);
      expect.soft(await code(res), `Recruiter ${row.operationId}`).toBe('FORBIDDEN');
    }
    await assertUntouched(admin, targets, 'after the Recruiter sweep');

    const users = await listUsers(page.request);
    const self = users.find((u) => u.id === recruiter.id);
    expect(self, 'BE-001 AC5: names, emails and roles').toMatchObject({
      email: recruiter.email,
      displayName: recruiter.displayName,
      role: 'RECRUITER',
    });

    // signOut last: it ends the session.
    const open = session.filter((r) => r.access === 'ANY_SESSION');
    open.sort((a, b) => Number(a.operationId === 'signOut') - Number(b.operationId === 'signOut'));
    for (const row of open) {
      const res = await call(page.request, row);
      expect
        .soft([401, 403], `Recruiter ${row.operationId}: ${res.status()}`)
        .not.toContain(res.status());
      expect.soft(res.status(), `Recruiter ${row.operationId}`).toBeLessThan(500);
    }
  });

  test('TC-106 Admin passes every operation (the refused requests were valid)', async ({
    playwright,
    adminApi,
  }, testInfo) => {
    const admin = await adminApi();
    const targets = await makeTargets(admin, testTag(testInfo.project.name, 'adm'));
    // Own session: signOut in this sweep must not end the worker's Admin session.
    const own = await playwright.request.newContext({
      baseURL: APP_ORIGIN,
      ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
    });
    await signInWithLink(own, createMailReader(), BOOTSTRAP_ADMIN.email);

    const order = ['inviteUser', 'updateUser', 'upsertPosition', 'getUsage', 'deleteTalent'];
    for (const id of order) {
      const row = adminOnly.find((r) => r.operationId === id) as MatrixRow;
      const res = await call(own, row, await adminRequest(admin, id, targets));
      expect.soft([200, 201, 204], `Admin ${id}: ${res.status()}`).toContain(res.status());
    }
    for (const row of adminOnly.filter((r) => !order.includes(r.operationId))) {
      // updateValueList changes a list every other test reads: a stale version proves the Admin
      // reaches the handler (409) without changing anything.
      const valid = await adminRequest(admin, row.operationId, targets);
      const data = { ...(valid.data as Record<string, unknown>), version: 999_999 };
      const res = await call(own, row, { path: valid.path, data });
      expect.soft(res.status(), `Admin ${row.operationId} with a stale version`).toBe(409);
    }

    const open = session.filter((r) => r.access === 'ANY_SESSION');
    open.sort((a, b) => Number(a.operationId === 'signOut') - Number(b.operationId === 'signOut'));
    for (const row of open) {
      const res = await call(own, row);
      expect
        .soft([401, 403], `Admin ${row.operationId}: ${res.status()}`)
        .not.toContain(res.status());
      expect.soft(res.status(), `Admin ${row.operationId}`).toBeLessThan(500);
    }
    await own.dispose();
  });

  test('TC-131 internal operations are not reachable with any identity a browser can have', async ({
    page,
    request,
    signIn,
    adminApi,
  }) => {
    const admin = await adminApi();
    await signIn(BOOTSTRAP_ADMIN.email);
    const internal = rows.filter((r) => r.access === 'INTERNAL');
    for (const row of internal) {
      for (const [who, ctx] of [
        ['anonymous', request],
        ['Admin session', admin],
        ['signed-in page', page.request],
      ] as const) {
        const viaApp = await ctx.post(`${API}${row.path}`, {
          headers: { Origin: APP_ORIGIN },
          data: {},
        });
        expect.soft(viaApp.status(), `${who} ${row.operationId} via the Worker`).toBe(404);
        // The path without /api/v1 is served by the static host, never by the backend.
        const bare = await ctx.post(`${APP_ORIGIN}${row.path}`, { data: {} });
        expect
          .soft(await bare.text(), `${who} ${row.path} on the app origin`)
          .not.toMatch(/databasePartRan|parseItemId/);
      }
      if (!LOCAL_STACK) continue;
      // Directly on the API service: /internal/* belongs to the worker only.
      const direct = await request.post(`${BACKEND_ORIGIN}${row.path}`, {
        data: { scope: 'full' },
        headers: { Authorization: 'Bearer not-a-token' },
      });
      expect
        .soft([403, 404], `direct ${row.operationId}: ${direct.status()}`)
        .toContain(direct.status());
    }
  });

  test('TC-107 a write with a session but a foreign or missing Origin is 403 and changes nothing', async ({
    adminApi,
  }, testInfo) => {
    const admin = await adminApi();
    const targets = await makeTargets(admin, testTag(testInfo.project.name, 'csrf'));
    const writes = rows.filter((r) => r.access !== 'INTERNAL' && isStateChanging(r.method));
    for (const row of writes) {
      const valid =
        row.access === 'ADMIN_ONLY' ? await adminRequest(admin, row.operationId, targets) : {};
      for (const origin of [forbiddenOrigin, 'null', null]) {
        const res = await call(admin, row, { ...valid, origin });
        expect.soft(res.status(), `${row.operationId} Origin=${String(origin)}`).toBe(403);
      }
    }
    await assertUntouched(admin, targets, 'after the cross-origin sweep');
    // The Admin session survived the refused signOut calls.
    expect((await write(admin, 'patch', '/me/preferences', {})).status()).toBe(400);
  });
});
