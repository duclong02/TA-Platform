// T-015 integration (real Postgres, injected clock): requestSignInLink, confirmSignInLink,
// getCurrentSession, signOut. TCs: TC-003, TC-006, TC-007, TC-008, TC-009, TC-010, TC-011, TC-012,
// TC-107 (backend part), TC-109 (backend part), TC-129 (backend part). Synthetic data only.
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { createValidator } from '@tahub/contracts/validator';
import { Clock, TestClock } from '../clock/clock.js';
import { CaptureEmailSender } from '../email/capture-email-sender.js';
import { EmailSender } from '../email/email-sender.js';
import { boot, FRONTEND_ORIGIN, viaWorker, type Booted } from '../testing/boot.js';
import { OpsRefreshTrigger } from '../users/ops-refresh.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createValidator();
let pgc: pg.Client;

const LINK = '/api/v1/auth/sign-in-links';
const SESSIONS = '/api/v1/auth/sessions';
const CURRENT = '/api/v1/auth/sessions/current';
const TOKEN_IN_LINK = new RegExp(`^${FRONTEND_ORIGIN}/sign-in/confirm#t=([A-Za-z0-9_-]{43})$`);
const COOKIE =
  /^__Host-tahub_session=([A-Za-z0-9_-]{43}); Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=(\d+)$/;

class RecordingRefresh extends OpsRefreshTrigger {
  calls = 0;
  userSetChanged(): Promise<void> {
    this.calls += 1;
    return Promise.resolve();
  }
}
const refresh = new RecordingRefresh();

const bootApp = (env: Record<string, string> = {}) =>
  boot({
    env: { ENABLE_TEST_HOOKS: 'true', ...env },
    secrets: { databaseUrl: url },
    overrides: [{ provide: OpsRefreshTrigger, useValue: refresh }],
  });

function expectContract(opId: string, status: number, body: unknown): void {
  const r = contract.validateResponse(opId, status, body);
  expect([opId, status, r.errors]).toEqual([opId, status, []]);
}

async function seed(
  email: string,
  status: 'invited' | 'active' | 'deactivated' = 'invited',
  role: 'ADMIN' | 'RECRUITER' = 'RECRUITER',
): Promise<string> {
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status, last_sign_in_at, created_at)
     VALUES ($1, $2, $3, $4, $5, '2026-01-01T00:00:00Z') RETURNING id`,
    [
      email,
      `Người Thử ${email.split('@')[0]}`,
      role,
      status,
      status === 'active' ? new Date() : null,
    ],
  );
  return r.rows[0].id as string;
}

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
});
afterAll(async () => pgc.end());

describe('magic-link sign-in (T-015)', () => {
  let b: Booted;
  let capture: CaptureEmailSender;
  let clock: TestClock;

  const ask = (email: string, ip = '203.0.113.10', extra: Record<string, string> = {}) =>
    request(b.server)
      .post(LINK)
      .set({ ...viaWorker, 'X-Client-IP': ip, ...extra })
      .send({ email });
  const confirm = (token: string) =>
    request(b.server).post(SESSIONS).set(viaWorker).send({ token });
  const withCookie = (cookie: string) => ({ ...viaWorker, Cookie: cookie });
  const sent = () => capture.list().filter((m) => m.kind === 'sign_in');
  const tokenOf = (i = -1): string => {
    const text = sent().at(i)?.text ?? '';
    const links = [...text.matchAll(/https?:\/\/\S+/g)].map((m) => m[0]);
    expect(new Set(links).size).toBe(1);
    const m = TOKEN_IN_LINK.exec(links[0] as string);
    expect(m).not.toBeNull();
    return m?.[1] as string;
  };
  /** Request + confirm; returns the cookie pair `name=value`. */
  async function signIn(email: string): Promise<string> {
    expect((await ask(email)).status).toBe(202);
    const res = await confirm(tokenOf());
    expect(res.status).toBe(200);
    const m = COOKIE.exec(res.headers['set-cookie']?.[0] ?? '');
    expect(m).not.toBeNull();
    return `__Host-tahub_session=${m?.[1]}`;
  }

  beforeAll(async () => {
    b = await bootApp();
    capture = b.app.get(EmailSender) as CaptureEmailSender;
    clock = b.app.get(Clock) as TestClock;
  });
  afterAll(async () => b.close());
  beforeEach(async () => {
    await pgc.query(
      `DELETE FROM sessions; DELETE FROM sign_in_links; DELETE FROM rate_limit_events; DELETE FROM users;`,
    );
    capture.clear();
    clock.reset();
    refresh.calls = 0;
  });

  describe('TC-006 one email, one sign-in, single use', () => {
    it('an invited user gets exactly one link; confirming signs in once and activates the account', async () => {
      clock.set(new Date('2026-12-15T02:00:00Z')); // 09:00 ICT
      const id = await seed('an.test@example.test');
      const res = await ask(' An.Test@Example.TEST ');
      expect([res.status, res.body]).toEqual([202, { status: 'ACCEPTED' }]);
      expectContract('requestSignInLink', 202, res.body);
      expect(sent().map((m) => m.to)).toEqual([['an.test@example.test']]);
      const token = tokenOf();

      const ok = await confirm(token);
      expect(ok.status).toBe(200);
      expectContract('confirmSignInLink', 200, ok.body);
      expect(ok.body).toMatchObject({
        user: {
          id,
          email: 'an.test@example.test',
          role: 'RECRUITER',
          status: 'active',
          lastSignInAt: '2026-12-15T02:00:00.000Z',
          version: 2,
        },
        expiresAt: '2026-12-15T14:00:00.000Z', // 12 h after 09:00 ICT = 21:00 ICT
      });
      const cookie = COOKIE.exec(ok.headers['set-cookie']?.[0] ?? '');
      expect(cookie?.[2]).toBe(String(12 * 3600));
      expect(refresh.calls).toBe(1); // invited -> active changes the active user set

      const audit = await pgc.query(
        `SELECT action, actor_id, entity_id FROM audit_log WHERE entity_id = $1`,
        [id],
      );
      expect(audit.rows).toEqual([{ action: 'auth.sign_in', actor_id: id, entity_id: id }]);

      const again = await confirm(token);
      expect([again.status, again.body.code]).toEqual([401, 'LINK_INVALID']);
      expectContract('confirmSignInLink', 401, again.body);
      expect(again.headers['set-cookie']).toBeUndefined();
      expect(Number((await pgc.query(`SELECT count(*) FROM sessions`)).rows[0].count)).toBe(1);

      const me = await request(b.server)
        .get(CURRENT)
        .set(withCookie(`__Host-tahub_session=${cookie?.[1]}`));
      expect(me.status).toBe(200);
      expectContract('getCurrentSession', 200, me.body);
      expect(me.body).toEqual(ok.body);
    });

    it('an active user signs in again without a status or version change', async () => {
      const id = await seed('binh.test@example.test', 'active');
      await signIn('binh.test@example.test');
      const row = (await pgc.query(`SELECT status, version FROM users WHERE id = $1`, [id])).rows;
      expect(row).toEqual([{ status: 'active', version: 1 }]);
      expect(refresh.calls).toBe(0);
    });

    it('two concurrent confirms of the same token: exactly one succeeds', async () => {
      await seed('chi.test@example.test');
      await ask('chi.test@example.test');
      const token = tokenOf();
      const results = await Promise.all([1, 2, 3, 4].map(() => confirm(token)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 401, 401, 401]);
      expect(Number((await pgc.query(`SELECT count(*) FROM sessions`)).rows[0].count)).toBe(1);
    });

    it('the email still answers 202 when the provider fails (no link reaches anyone)', async () => {
      await seed('dung.test@example.test');
      capture.failNextSends(1, 'PROVIDER_ERROR');
      const res = await ask('dung.test@example.test');
      expect([res.status, res.body]).toEqual([202, { status: 'ACCEPTED' }]);
      expect(b.logs.some((l) => l.includes('"msg":"email_send_failed"'))).toBe(true);
    });
  });

  describe('TC-007 scanner-safe: only the POST consumes the link', () => {
    it('GET and HEAD on the link path and the API do not consume it', async () => {
      await seed('em.test@example.test');
      await ask('em.test@example.test');
      const token = tokenOf();
      for (let i = 0; i < 5; i += 1) {
        expect((await request(b.server).get(`/sign-in/confirm?t=${token}`)).status).toBe(404);
        expect((await request(b.server).head(`/sign-in/confirm`)).status).toBe(404);
        const api = await request(b.server).get(`${SESSIONS}?token=${token}`).set(viaWorker);
        expect(api.status).toBeGreaterThanOrEqual(400);
      }
      expect(Number((await pgc.query(`SELECT count(*) FROM sessions`)).rows[0].count)).toBe(0);
      expect((await pgc.query(`SELECT used_at FROM sign_in_links`)).rows).toEqual([
        { used_at: null },
      ]);
      expect((await confirm(token)).status).toBe(200);
    });
  });

  describe('TC-008 / TC-003 no enumeration', () => {
    it('unknown and deactivated emails: no email, byte-identical answer', async () => {
      await seed('giang.test@example.test');
      await seed('ha.test@example.test', 'deactivated');
      const pick = (r: request.Response) => ({
        status: r.status,
        text: r.text,
        type: r.headers['content-type'],
        length: r.headers['content-length'],
        cookie: r.headers['set-cookie'],
        cache: r.headers['cache-control'],
      });
      const known = pick(await ask('giang.test@example.test'));
      expect(sent()).toHaveLength(1);
      capture.clear();
      const unknown = pick(await ask('nobody.test@example.test'));
      const deactivated = pick(await ask('ha.test@example.test'));
      expect(unknown).toEqual(known);
      expect(deactivated).toEqual(known);
      expect(sent()).toHaveLength(0);
      expect(Number((await pgc.query(`SELECT count(*) FROM sign_in_links`)).rows[0].count)).toBe(1);
    });

    it('TC-003: a signed-in user who is deactivated is refused on the next call and gets no new link', async () => {
      const admin = await seed('admin.test@example.test', 'active', 'ADMIN');
      const user = await seed('khanh.test@example.test', 'active');
      const adminCookie = await signIn('admin.test@example.test');
      const userCookie = await signIn('khanh.test@example.test');
      expect(
        (await request(b.server).get('/api/v1/users').set(withCookie(userCookie))).status,
      ).toBe(200);
      const upd = await request(b.server)
        .patch(`/api/v1/users/${user}`)
        .set(withCookie(adminCookie))
        .send({ version: 1, status: 'deactivated' });
      expect(upd.status).toBe(200);
      for (const r of [
        await request(b.server).get(CURRENT).set(withCookie(userCookie)),
        await request(b.server).get('/api/v1/users').set(withCookie(userCookie)),
      ])
        expect([r.status, r.body.code]).toEqual([401, 'UNAUTHENTICATED']);

      capture.clear();
      const res = await ask('khanh.test@example.test');
      expect([res.status, res.body]).toEqual([202, { status: 'ACCEPTED' }]);
      expect(sent()).toHaveLength(0);
      expect(admin).toBeDefined();
    });

    it('a session whose user is deactivated without the session rows being removed is still refused', async () => {
      const id = await seed('lam.test@example.test', 'active');
      const cookie = await signIn('lam.test@example.test');
      await pgc.query(`UPDATE users SET status = 'deactivated' WHERE id = $1`, [id]);
      expect((await request(b.server).get(CURRENT).set(withCookie(cookie))).status).toBe(401);
    });

    it('a link issued before a deactivation no longer signs in (and is used up)', async () => {
      const id = await seed('minh.test@example.test', 'active');
      await ask('minh.test@example.test');
      await pgc.query(`UPDATE users SET status = 'deactivated' WHERE id = $1`, [id]);
      const res = await confirm(tokenOf());
      expect([res.status, res.body.code]).toEqual([401, 'LINK_INVALID']);
      expect(Number((await pgc.query(`SELECT count(*) FROM sessions`)).rows[0].count)).toBe(0);
    });
  });

  describe('TC-009 expired, used or tampered links', () => {
    it('the 1-hour boundary is exact', async () => {
      await seed('nam.test@example.test');
      const t = new Date('2026-12-15T03:00:00Z');
      clock.set(t);
      await ask('nam.test@example.test');
      const first = tokenOf();
      await ask('nam.test@example.test');
      const second = tokenOf();

      clock.set(new Date(t.getTime() + 59 * 60_000 + 59_000));
      expect((await confirm(first)).status).toBe(200);
      clock.set(new Date(t.getTime() + 60 * 60_000 + 1_000));
      const late = await confirm(second);
      expect([late.status, late.body.code]).toEqual([401, 'LINK_INVALID']);
      expect(late.body.message_vi).toEqual(expect.any(String));
      expect(late.body.message_en).toEqual(expect.any(String));
      expectContract('confirmSignInLink', 401, late.body);
    });

    it('one changed character, an unknown token and a used token all give the same LINK_INVALID', async () => {
      await seed('oanh.test@example.test');
      await ask('oanh.test@example.test');
      const token = tokenOf();
      const flipped = (token[0] === 'A' ? 'B' : 'A') + token.slice(1);
      const bodies = [];
      for (const t of [flipped, randomBytes(32).toString('base64url')]) {
        const r = await confirm(t);
        bodies.push([r.status, r.body.code]);
      }
      expect((await confirm(token)).status).toBe(200);
      const used = await confirm(token);
      bodies.push([used.status, used.body.code]);
      expect(bodies).toEqual([
        [401, 'LINK_INVALID'],
        [401, 'LINK_INVALID'],
        [401, 'LINK_INVALID'],
      ]);
    });

    it.each([[{}], [{ token: 'short' }], [{ token: 'x'.repeat(129) }], [{ token: 7 }]])(
      '400 VALIDATION_FAILED for %j',
      async (body) => {
        const r = await request(b.server).post(SESSIONS).set(viaWorker).send(body);
        expect([r.status, r.body.code]).toEqual([400, 'VALIDATION_FAILED']);
        expectContract('confirmSignInLink', 400, r.body);
      },
    );
  });

  describe('TC-010 session end: 23:59:59 Asia/Ho_Chi_Minh or 12 h, whichever is first', () => {
    // [sign-in (UTC), still valid (UTC), refused (UTC), expiresAt]
    const cases: [string, string, string, string, string][] = [
      [
        '08:00 ICT: 12 h wins',
        '2026-12-15T01:00:00Z',
        '2026-12-15T12:59:00Z',
        '2026-12-15T13:01:00Z',
        '2026-12-15T13:00:00.000Z',
      ],
      [
        '15:00 ICT: the cut-off wins',
        '2026-12-15T08:00:00Z',
        '2026-12-15T16:58:00Z',
        '2026-12-15T17:00:00Z',
        '2026-12-15T16:59:59.000Z',
      ],
      [
        '23:30 ICT',
        '2026-12-15T16:30:00Z',
        '2026-12-15T16:58:59Z',
        '2026-12-15T16:59:59.001Z',
        '2026-12-15T16:59:59.000Z',
      ],
    ];
    for (const tz of ['UTC', 'America/Los_Angeles']) {
      it.each(cases)(`%s (server TZ ${tz})`, async (_n, at, valid, refused, expiresAt) => {
        const before = process.env.TZ;
        process.env.TZ = tz;
        try {
          await seed('phuc.test@example.test', 'active');
          clock.set(new Date(at));
          const cookie = await signIn('phuc.test@example.test');
          const me = await request(b.server).get(CURRENT).set(withCookie(cookie));
          expect(me.body.expiresAt).toBe(expiresAt);
          clock.set(new Date(valid));
          expect((await request(b.server).get(CURRENT).set(withCookie(cookie))).status).toBe(200);
          clock.set(new Date(refused));
          const r = await request(b.server).get(CURRENT).set(withCookie(cookie));
          expect([r.status, r.body.code]).toEqual([401, 'UNAUTHENTICATED']);
        } finally {
          process.env.TZ = before;
        }
      });
    }

    it('the cookie Max-Age matches the session end', async () => {
      await seed('quang.test@example.test', 'active');
      clock.set(new Date('2026-12-15T16:30:00Z')); // 23:30 ICT
      await ask('quang.test@example.test');
      const res = await confirm(tokenOf());
      expect(COOKIE.exec(res.headers['set-cookie']?.[0] ?? '')?.[2]).toBe(String(29 * 60 + 59));
    });
  });

  describe('TC-011 rate limits', () => {
    it('5 per email per hour: the 6th sends nothing, answers the same, other emails unaffected, the window slides', async () => {
      await seed('son.test@example.test');
      await seed('tam.test@example.test');
      const t = new Date('2026-12-15T03:00:00Z');
      clock.set(t);
      const answers = [];
      for (let i = 0; i < 6; i += 1) {
        clock.set(new Date(t.getTime() + i * 60_000));
        const r = await ask('son.test@example.test', `198.51.100.${i}`);
        answers.push([r.status, r.text]);
      }
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      expect(sent()).toHaveLength(5);
      await ask('tam.test@example.test', '198.51.100.99');
      expect(sent()).toHaveLength(6);
      clock.set(new Date(t.getTime() + 60 * 60_000)); // the first request is now an hour old
      await ask('son.test@example.test', '198.51.100.7');
      expect(sent()).toHaveLength(7);
    });

    it('20 per IP per hour, keyed only on X-Client-IP (spoofed forwarding headers change nothing)', async () => {
      for (let i = 0; i < 22; i += 1) await seed(`ip${i}.test@example.test`);
      clock.set(new Date('2026-12-15T03:00:00Z'));
      for (let i = 0; i < 20; i += 1) {
        const r = await ask(`ip${i}.test@example.test`, '192.0.2.1', {
          'X-Forwarded-For': `10.0.0.${i}`,
          'X-Real-IP': `10.0.1.${i}`,
        });
        expect(r.status).toBe(202);
      }
      expect(sent()).toHaveLength(20);
      const r21 = await ask('ip20.test@example.test', '192.0.2.1', {
        'X-Forwarded-For': '10.9.9.9',
      });
      expect([r21.status, r21.body]).toEqual([202, { status: 'ACCEPTED' }]);
      expect(sent()).toHaveLength(20);
      await ask('ip21.test@example.test', '192.0.2.2');
      expect(sent()).toHaveLength(21);
    });

    it('without the proxy secret nothing happens (403, no email, no counter)', async () => {
      await seed('uyen.test@example.test');
      const r = await request(b.server)
        .post(LINK)
        .set({ Origin: FRONTEND_ORIGIN, 'X-Client-IP': '192.0.2.50' })
        .send({ email: 'uyen.test@example.test' });
      expect(r.status).toBe(403);
      expect(sent()).toHaveLength(0);
      expect(
        Number((await pgc.query(`SELECT count(*) FROM rate_limit_events`)).rows[0].count),
      ).toBe(0);
    });

    it('stores no address or IP in the counters', async () => {
      await ask('vy.test@example.test', '192.0.2.77');
      const rows = await pgc.query(`SELECT * FROM rate_limit_events`);
      expect(rows.rows).toHaveLength(2);
      const dump = JSON.stringify(rows.rows);
      expect(dump).not.toContain('vy.test');
      expect(dump).not.toContain('192.0.2.77');
    });

    it('400 VALIDATION_FAILED for a malformed body, and nothing is counted', async () => {
      for (const body of [{}, { email: 'not-an-email' }, { email: 'a@example.test', x: 1 }]) {
        const r = await request(b.server).post(LINK).set(viaWorker).send(body);
        expect([r.status, r.body.code]).toEqual([400, 'VALIDATION_FAILED']);
        expectContract('requestSignInLink', 400, r.body);
      }
      expect(
        Number((await pgc.query(`SELECT count(*) FROM rate_limit_events`)).rows[0].count),
      ).toBe(0);
    });
  });

  describe('TC-012 sign-out', () => {
    it('ends the session at once; the old cookie replayed is 401', async () => {
      const id = await seed('xuan.test@example.test', 'active');
      const cookie = await signIn('xuan.test@example.test');
      const out = await request(b.server).delete(CURRENT).set(withCookie(cookie));
      expect(out.status).toBe(204);
      expect(out.headers['set-cookie']).toEqual([
        '__Host-tahub_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
      ]);
      for (const r of [
        await request(b.server).get(CURRENT).set(withCookie(cookie)),
        await request(b.server).delete(CURRENT).set(withCookie(cookie)),
      ])
        expect([r.status, r.body.code]).toEqual([401, 'UNAUTHENTICATED']);
      const audit = await pgc.query(
        `SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id`,
        [id],
      );
      expect(audit.rows.map((r) => r.action)).toEqual(['auth.sign_in', 'auth.sign_out']);
    });

    it('signing out ends only that session (another device stays signed in)', async () => {
      await seed('yen.test@example.test', 'active');
      const phone = await signIn('yen.test@example.test');
      const laptop = await signIn('yen.test@example.test');
      expect((await request(b.server).delete(CURRENT).set(withCookie(phone))).status).toBe(204);
      expect((await request(b.server).get(CURRENT).set(withCookie(laptop))).status).toBe(200);
    });
  });

  describe('TC-107 / TC-129 cookie and cross-site (backend part)', () => {
    it('no or a malformed cookie: 401 UNAUTHENTICATED (the expected INT-012.1x branch)', async () => {
      for (const h of [viaWorker, withCookie('__Host-tahub_session=nope'), withCookie('other=1')]) {
        const r = await request(b.server).get(CURRENT).set(h);
        expect([r.status, r.body.code]).toEqual([401, 'UNAUTHENTICATED']);
        expectContract('getCurrentSession', 401, r.body);
      }
    });

    it('a cross-origin confirm or sign-out is refused and changes nothing', async () => {
      await seed('zung.test@example.test', 'active');
      const cookie = await signIn('zung.test@example.test');
      await ask('zung.test@example.test');
      const token = tokenOf();
      const evil = { ...viaWorker, Origin: 'https://evil.example.com' };
      expect((await request(b.server).post(SESSIONS).set(evil).send({ token })).status).toBe(403);
      expect(
        (
          await request(b.server)
            .delete(CURRENT)
            .set({ ...evil, Cookie: cookie })
        ).status,
      ).toBe(403);
      expect((await request(b.server).get(CURRENT).set(withCookie(cookie))).status).toBe(200);
      expect((await confirm(token)).status).toBe(200);
    });
  });

  describe('TC-109 tokens stored hashed, not guessable (backend part)', () => {
    it('only hashes are stored; 1,000 random guesses fail and do not lock out the real link', async () => {
      await seed('an2.test@example.test', 'active');
      await ask('an2.test@example.test');
      const token = tokenOf();
      const links = await pgc.query(`SELECT * FROM sign_in_links`);
      expect(
        Buffer.from(links.rows[0].token_hash).equals(createHash('sha256').update(token).digest()),
      ).toBe(true);
      expect(JSON.stringify(links.rows)).not.toContain(token);

      const codes = new Set<string>();
      for (let i = 0; i < 1000; i += 50) {
        const batch = await Promise.all(
          Array.from({ length: 50 }, () => confirm(randomBytes(32).toString('base64url'))),
        );
        for (const r of batch) codes.add(`${r.status} ${r.body.code}`);
      }
      expect([...codes]).toEqual(['401 LINK_INVALID']);

      const ok = await confirm(token);
      expect(ok.status).toBe(200);
      const value = COOKIE.exec(ok.headers['set-cookie']?.[0] ?? '')?.[1] as string;
      const sessions = await pgc.query(`SELECT * FROM sessions`);
      expect(JSON.stringify(sessions.rows)).not.toContain(value);
      expect(b.logs.join('\n')).not.toContain(token);
      expect(b.logs.join('\n')).not.toContain(value);
      expect(b.logs.join('\n')).not.toContain('an2.test@example.test');
    }, 60_000);
  });
});

describe('TC-008 timing (P-10): known vs unknown email, median within 100 ms', () => {
  let b: Booted;
  beforeAll(async () => {
    b = await bootApp({ RATE_LIMIT_EMAIL_PER_HOUR: '1000', RATE_LIMIT_IP_PER_HOUR: '1000' });
    await pgc.query(
      `DELETE FROM sessions; DELETE FROM sign_in_links; DELETE FROM rate_limit_events; DELETE FROM users;`,
    );
    await seed('timing.test@example.test');
  });
  afterAll(async () => b.close());

  const median = (xs: number[]) =>
    [...xs].sort((a, c) => a - c)[Math.floor(xs.length / 2)] as number;
  const time = async (email: string): Promise<number> => {
    const t = performance.now();
    const r = await request(b.server)
      .post(LINK)
      .set({ ...viaWorker, 'X-Client-IP': '192.0.2.200' })
      .send({ email });
    expect(r.status).toBe(202);
    return performance.now() - t;
  };

  it('50 calls each', async () => {
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 50; i += 1) {
      known.push(await time('timing.test@example.test'));
      unknown.push(await time(`ghost${i}.test@example.test`));
    }
    expect(Math.abs(median(known) - median(unknown))).toBeLessThan(100);
  }, 60_000);
});
