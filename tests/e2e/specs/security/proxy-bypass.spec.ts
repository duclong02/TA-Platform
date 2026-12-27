// TC-121 (T-067, re-run as part of T-056): every operation called straight on the backend, without
// the proxy secret or with a wrong one, is 403 with no side effect; browser-supplied proxy headers
// are replaced by the Worker. The operation list comes from the contract. API calls only (no flow
// step). Not proven here: the real run.app address and Cloud Run (staging: `pnpm smoke:proxy`).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { API, confirmSignInLink, tokenFromLink, waitForSignInLink, write } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import {
  APP_ORIGIN,
  BACKEND_ORIGIN,
  IGNORE_TLS_ERRORS,
  LOCAL_STACK,
  databaseUrl,
  proxySecret,
} from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { fillPath, isStateChanging } from '../../src/security/matrix.ts';
import { adminRequest, assertUntouched, makeTargets, matrix } from '../../src/security/targets.ts';

const rows = matrix().filter((r) => r.access !== 'INTERNAL');

test.describe('TC-121 proxy bypass', { tag: ['@security', '@proxy', '@M1.6'] }, () => {
  test.describe.configure({ timeout: 120_000 });
  test.skip(!LOCAL_STACK, 'needs the direct backend; staging uses `pnpm smoke:proxy`');

  test('TC-121 every operation: direct call without or with a wrong secret is 403, no side effect', async ({
    request,
    adminApi,
    mail,
  }, testInfo) => {
    const admin = await adminApi();
    const tag = `proxy-${testInfo.project.name}-${attemptId()}`;
    const targets = await makeTargets(admin, tag);
    const cookie = (await admin.storageState()).cookies
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
    const secret = proxySecret();
    const sameLength = `${secret.slice(0, -1)}${secret.endsWith('0') ? '1' : '0'}`;
    const variants: [string, Record<string, string>][] = [
      ['no header', {}],
      ['wrong, same length', { 'X-Proxy-Auth': sameLength }],
      ['wrong, other length', { 'X-Proxy-Auth': 'x' }],
      ['empty', { 'X-Proxy-Auth': '' }],
    ];
    const since = new Date();

    for (const row of rows) {
      const valid =
        row.access === 'ADMIN_ONLY'
          ? await adminRequest(admin, row.operationId, targets)
          : {
              path: fillPath(row.path, {}, () => randomUUID()),
              data: row.operationId === 'requestSignInLink' ? { email: targets.victim.email } : {},
            };
      for (const [name, headers] of variants) {
        // Everything else is right (session, Origin, body): only the secret is missing or wrong.
        const res = await request.fetch(`${BACKEND_ORIGIN}${API}${valid.path}`, {
          method: row.method,
          headers: { ...headers, Cookie: cookie, Origin: APP_ORIGIN },
          ...(isStateChanging(row.method) && row.method !== 'DELETE'
            ? { data: valid.data ?? {} }
            : {}),
        });
        expect.soft(res.status(), `${row.operationId}: ${name}`).toBe(403);
        expect.soft(await res.text(), `${row.operationId}: ${name}`).toContain('FORBIDDEN');
      }
    }
    await assertUntouched(admin, targets, 'after the direct calls');
    await mail.expectNoMessage({ to: targets.victim.email, since });
  });

  test('TC-121 a refused direct confirm does not consume the link; through the Worker it still works', async ({
    request,
    playwright,
    newUser,
    mail,
  }) => {
    const user = await newUser('proxy-link');
    const since = new Date();
    const anon = await playwright.request.newContext({
      baseURL: APP_ORIGIN,
      ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
    });
    expect((await write(anon, 'post', '/auth/sign-in-links', { email: user.email })).status()).toBe(
      202,
    );
    const token = tokenFromLink(await waitForSignInLink(mail, user.email, since));
    const direct = await request.post(`${BACKEND_ORIGIN}${API}/auth/sessions`, {
      headers: { Origin: APP_ORIGIN },
      data: { token },
    });
    expect(direct.status()).toBe(403);
    expect(direct.headers()['set-cookie']).toBeUndefined();
    expect((await confirmSignInLink(anon, token)).user.email).toBe(user.email);
    await anon.dispose();
  });

  test('TC-121 (c) the Worker replaces browser-supplied proxy and client-IP headers', async ({
    request,
  }, testInfo) => {
    const email = `spoof-${testInfo.project.name}-${attemptId()}@example.test`;
    const spoofed = `203.0.113.${1 + ((randomBytes(1)[0] as number) % 250)}`;
    const res = await request.post(`${API}/auth/sign-in-links`, {
      headers: {
        Origin: APP_ORIGIN,
        'X-Proxy-Auth': 'browser-supplied-value',
        'X-Client-IP': spoofed,
        'X-Real-IP': spoofed,
        'X-Forwarded-For': spoofed,
      },
      data: { email },
    });
    // 202, so the Worker sent its own secret, not the browser's.
    expect(res.status()).toBe(202);
    // The rate limit counted the client address the Worker saw, not the spoofed one (keys are
    // SHA-256 of `kind:value`, apps/backend auth.service.ts).
    const key = (v: string): Buffer => createHash('sha256').update(v, 'utf8').digest();
    const db = new pg.Client({ connectionString: databaseUrl() });
    await db.connect();
    try {
      const count = async (kind: string, value: string): Promise<number> => {
        const r = await db.query<{ n: string }>(
          'SELECT count(*) AS n FROM rate_limit_events WHERE key_hash = $1',
          [key(`${kind}:${value}`)],
        );
        return Number(r.rows[0]?.n);
      };
      expect(await count('email', email), 'the request was counted').toBe(1);
      expect(await count('ip', spoofed), 'the spoofed address is never used').toBe(0);
    } finally {
      await db.end();
    }
  });
});
