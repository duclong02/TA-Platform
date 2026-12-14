// T-014 integration (real Postgres): listUsers, inviteUser, updateUser, bootstrap Admin, the
// ops-refresh trigger. TCs: TC-001, TC-002, TC-004, TC-005, TC-014 (with T-016), TC-127,
// TC-140 (trigger part), TC-095 (events of this slice). Sessions are simulated until T-015 with a
// resolver that reads the user from the database (role and status as the real one will).
// Synthetic data only (@example.test).
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import pg from 'pg';
import request from 'supertest';
import { createValidator } from '@tahub/contracts/validator';
import { Clock, TestClock } from '../clock/clock.js';
import { SessionResolver, type SessionPrincipal } from '../common/auth/session.js';
import { CaptureEmailSender } from '../email/capture-email-sender.js';
import { EmailSender } from '../email/email-sender.js';
import { boot, FRONTEND_ORIGIN, viaWorker, type Booted } from '../testing/boot.js';
import { OpsRefreshTrigger } from './ops-refresh.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createValidator();
let pgc: pg.Client;

class DbTestSession extends SessionResolver {
  async resolve(req: Request): Promise<SessionPrincipal | null> {
    const id = req.headers['x-test-user'];
    if (typeof id !== 'string') return null;
    const r = await pgc.query(`SELECT id, role FROM users WHERE id = $1 AND status = 'active'`, [
      id,
    ]);
    return r.rows[0] ? { userId: r.rows[0].id, role: r.rows[0].role } : null;
  }
}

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
    overrides: [
      { provide: SessionResolver, useValue: new DbTestSession() },
      { provide: OpsRefreshTrigger, useValue: refresh },
    ],
  });

async function seed(
  email: string,
  role: 'ADMIN' | 'RECRUITER',
  status: 'invited' | 'active' | 'deactivated' = 'active',
  signedIn = status === 'active',
): Promise<string> {
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status, last_sign_in_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [email, `Người Thử ${email.split('@')[0]}`, role, status, signedIn ? new Date() : null],
  );
  return r.rows[0].id as string;
}

const userRow = async (id: string) =>
  (await pgc.query(`SELECT * FROM users WHERE id = $1`, [id])).rows[0];
const auditFor = async (id: string) =>
  (await pgc.query(`SELECT * FROM audit_log WHERE entity_id = $1 ORDER BY id`, [id])).rows;
const countUsers = async () =>
  Number((await pgc.query(`SELECT count(*) FROM users`)).rows[0].count);

function expectContract(opId: string, status: number, body: unknown): void {
  const r = contract.validateResponse(opId, status, body);
  expect([opId, status, r.errors]).toEqual([opId, status, []]);
}

/**
 * listUsers 200 is an inline allOf whose nested $refs the contract validator cannot resolve
 * (`can't resolve reference #/components/schemas/PageMeta from id urn:tahub:op:listUsers:200`,
 * reported as a follow-up), so the page is checked part by part against the same schemas.
 */
function expectUserPage(body: { items?: unknown[] }): void {
  const meta = contract.schema('PageMeta');
  const user = contract.schema('User');
  expect([meta(body), meta.errors]).toEqual([true, null]);
  expect(Array.isArray(body.items)).toBe(true);
  for (const u of body.items ?? []) expect([user(u), user.errors]).toEqual([true, null]);
}

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
});
afterAll(async () => pgc.end());

async function cleanUsers(): Promise<void> {
  await pgc.query(`DELETE FROM sessions; DELETE FROM sign_in_links; DELETE FROM users;`);
  refresh.calls = 0;
}

describe('users API (T-014)', () => {
  let b: Booted;
  let admin: string;
  let capture: CaptureEmailSender;
  const as = (userId: string) => ({ ...viaWorker, 'x-test-user': userId });

  beforeAll(async () => {
    b = await bootApp();
    capture = b.app.get(EmailSender) as CaptureEmailSender;
  });
  afterAll(async () => b.close());
  beforeEach(async () => {
    await cleanUsers();
    capture.clear();
    admin = await seed('admin.one@example.test', 'ADMIN');
  });

  describe('inviteUser (TC-001, TC-014, INT-003.2/.3)', () => {
    it('creates the user as invited, audits it, emails one first sign-in link, starts the ops refresh', async () => {
      const clock = b.app.get(Clock) as TestClock;
      clock.set(new Date('2026-12-14T02:00:00Z'));
      try {
        const res = await request(b.server).post('/api/v1/users').set(as(admin)).send({
          email: ' An.Test@Example.TEST ',
          displayName: '  Nguyễn Thị An  ',
          role: 'RECRUITER',
        });
        expect(res.status).toBe(201);
        expectContract('inviteUser', 201, res.body);
        expect(res.body).toMatchObject({
          email: 'an.test@example.test',
          displayName: 'Nguyễn Thị An',
          role: 'RECRUITER',
          status: 'invited',
          language: 'vi',
          lastSignInAt: null,
          version: 1,
          createdAt: '2026-12-14T02:00:00.000Z',
        });

        // the list shows it (TC-001)
        const list = await request(b.server).get('/api/v1/users').set(as(admin));
        expect(
          list.body.items.map((u: { email: string; status: string }) => [u.email, u.status]),
        ).toEqual([
          ['admin.one@example.test', 'active'],
          ['an.test@example.test', 'invited'],
        ]);

        // audit (BE-040, TC-095)
        expect(await auditFor(res.body.id)).toEqual([
          expect.objectContaining({
            action: 'user.invite',
            actor_id: admin,
            entity_type: 'user',
            details: { role: 'RECRUITER' },
          }),
        ]);

        // one email with one link whose token is stored hashed, valid 1 h (INT-003.3, TC-014)
        const mails = capture.list();
        expect(mails.map((m) => [m.kind, m.to])).toEqual([
          ['invitation', ['an.test@example.test']],
        ]);
        const links = [...(mails[0]?.text ?? '').matchAll(/https?:\/\/\S+/g)].map((m) => m[0]);
        expect(new Set(links).size).toBe(1);
        const m = new RegExp(`^${FRONTEND_ORIGIN}/sign-in/confirm#t=([A-Za-z0-9_-]{43})$`).exec(
          links[0] as string,
        );
        expect(m).not.toBeNull();
        const stored = await pgc.query(`SELECT * FROM sign_in_links WHERE user_id = $1`, [
          res.body.id,
        ]);
        expect(stored.rows).toHaveLength(1);
        expect(
          Buffer.from(stored.rows[0].token_hash).equals(
            createHash('sha256')
              .update(m?.[1] as string)
              .digest(),
          ),
        ).toBe(true);
        expect(new Date(stored.rows[0].expires_at).toISOString()).toBe('2026-12-14T03:00:00.000Z');
        expect(stored.rows[0].used_at).toBeNull();
        expect(JSON.stringify(stored.rows[0])).not.toContain(m?.[1] as string);

        expect(refresh.calls).toBe(1); // TC-140 trigger part
        // the token and the address never reach a log line
        expect(b.logs.join('\n')).not.toContain(m?.[1] as string);
        expect(b.logs.join('\n')).not.toContain('an.test@example.test');
      } finally {
        clock.reset();
      }
    });

    it('a second invite of the same email (any case) is 409 EMAIL_ALREADY_EXISTS and adds nothing', async () => {
      const body = { email: 'binh.test@example.test', displayName: 'Bình', role: 'RECRUITER' };
      expect((await request(b.server).post('/api/v1/users').set(as(admin)).send(body)).status).toBe(
        201,
      );
      const before = await countUsers();
      refresh.calls = 0;
      capture.clear();
      const res = await request(b.server)
        .post('/api/v1/users')
        .set(as(admin))
        .send({ ...body, email: 'BINH.test@example.test', role: 'ADMIN' });
      expect([res.status, res.body.code]).toEqual([409, 'EMAIL_ALREADY_EXISTS']);
      expectContract('inviteUser', 409, res.body);
      expect(await countUsers()).toBe(before);
      expect(capture.list()).toHaveLength(0);
      expect(refresh.calls).toBe(0);
    });

    it('when the email cannot be sent the invite is kept and the answer is a retryable 503 (TC-014)', async () => {
      capture.failNextSends(1, 'PROVIDER_ERROR');
      const res = await request(b.server)
        .post('/api/v1/users')
        .set(as(admin))
        .send({ email: 'chi.test@example.test', displayName: 'Chi', role: 'RECRUITER' });
      expect([res.status, res.body.code, res.headers['retry-after']]).toEqual([
        503,
        'SERVICE_UNAVAILABLE',
        '60',
      ]);
      expect(res.body.details).toEqual({ retryable: true });
      expectContract('inviteUser', 503, res.body);
      const row = (
        await pgc.query(`SELECT status FROM users WHERE email = 'chi.test@example.test'`)
      ).rows;
      expect(row).toEqual([{ status: 'invited' }]);
      expect(b.logs.some((l) => l.includes('"msg":"email_send_failed"'))).toBe(true);
    });

    it.each([
      [{ email: 'x@example.test', displayName: 'X' }, 'role', 'required'],
      [{ email: 'not-an-email', displayName: 'X', role: 'RECRUITER' }, 'email', 'email'],
      [
        { email: 'x@example.test', displayName: '   ', role: 'RECRUITER' },
        'displayName',
        'required',
      ],
      [
        { email: 'x@example.test', displayName: 'x'.repeat(121), role: 'RECRUITER' },
        'displayName',
        'too_long',
      ],
      [{ email: 'x@example.test', displayName: 'X', role: 'OWNER' }, 'role', 'enum'],
      [
        { email: 'x@example.test', displayName: 'X', role: 'RECRUITER', status: 'active' },
        'status',
        'unknown_field',
      ],
    ])('400 VALIDATION_FAILED for %j', async (body, path, rule) => {
      const res = await request(b.server).post('/api/v1/users').set(as(admin)).send(body);
      expect([res.status, res.body.code]).toEqual([400, 'VALIDATION_FAILED']);
      expect(res.body.details.fields).toContainEqual({ path, rule });
      expectContract('inviteUser', 400, res.body);
      expect(await countUsers()).toBe(1);
    });
  });

  describe('Recruiters (TC-002, TC-127, BE-001 AC2/AC5, BE-003 AC1)', () => {
    let rec: string;
    let invited: string;
    let gone: string;
    beforeEach(async () => {
      rec = await seed('rec.one@example.test', 'RECRUITER');
      invited = await seed('rec.two@example.test', 'RECRUITER', 'invited');
      gone = await seed('rec.three@example.test', 'RECRUITER', 'deactivated');
    });

    it('read the full list: every user with name, email, role and status', async () => {
      const res = await request(b.server).get('/api/v1/users').set(as(rec));
      expect(res.status).toBe(200);
      expectUserPage(res.body);
      expect(res.body).toMatchObject({ page: 1, pageSize: 25, total: 4 });
      const byId = new Map(res.body.items.map((u: { id: string }) => [u.id, u]));
      expect(byId.get(invited)).toMatchObject({
        email: 'rec.two@example.test',
        role: 'RECRUITER',
        status: 'invited',
      });
      expect(byId.get(gone)).toMatchObject({
        status: 'deactivated',
        displayName: 'Người Thử rec.three',
      });
      expect(byId.get(admin)).toMatchObject({ role: 'ADMIN', status: 'active' });
    });

    it('cannot invite, change a role or deactivate: 403 and nothing changes, nothing audited', async () => {
      const before = (await pgc.query(`SELECT * FROM users ORDER BY id`)).rows;
      const auditBefore = Number((await pgc.query(`SELECT count(*) FROM audit_log`)).rows[0].count);
      const calls = [
        request(b.server)
          .post('/api/v1/users')
          .set(as(rec))
          .send({ email: 'd@example.test', displayName: 'D', role: 'ADMIN' }),
        request(b.server)
          .patch(`/api/v1/users/${rec}`)
          .set(as(rec))
          .send({ version: 1, role: 'ADMIN' }),
        request(b.server)
          .patch(`/api/v1/users/${admin}`)
          .set(as(rec))
          .send({ version: 1, status: 'deactivated' }),
      ];
      for (const res of await Promise.all(calls)) {
        expect([res.status, res.body.code]).toEqual([403, 'FORBIDDEN']);
      }
      expect((await pgc.query(`SELECT * FROM users ORDER BY id`)).rows).toEqual(before);
      expect(Number((await pgc.query(`SELECT count(*) FROM audit_log`)).rows[0].count)).toBe(
        auditBefore,
      );
      expect(capture.list()).toHaveLength(0);
      expect(refresh.calls).toBe(0);
    });

    it('anonymous gets 401 on all three; a deactivated user has no session (401)', async () => {
      expect((await request(b.server).get('/api/v1/users').set(viaWorker)).status).toBe(401);
      expect((await request(b.server).post('/api/v1/users').set(viaWorker).send({})).status).toBe(
        401,
      );
      expect(
        (await request(b.server).patch(`/api/v1/users/${rec}`).set(viaWorker).send({})).status,
      ).toBe(401);
      expect((await request(b.server).get('/api/v1/users').set(as(gone))).status).toBe(401);
    });

    it('the list is paginated and filterable by status', async () => {
      const p1 = await request(b.server).get('/api/v1/users?page=1&pageSize=3').set(as(rec));
      const p2 = await request(b.server).get('/api/v1/users?page=2&pageSize=3').set(as(rec));
      expect([p1.body.items.length, p2.body.items.length, p1.body.total, p2.body.total]).toEqual([
        3, 1, 4, 4,
      ]);
      const ids = [...p1.body.items, ...p2.body.items].map((u: { id: string }) => u.id);
      expect(new Set(ids).size).toBe(4);
      const inv = await request(b.server).get('/api/v1/users?status=invited').set(as(rec));
      expect(inv.body.items.map((u: { id: string }) => u.id)).toEqual([invited]);
      for (const q of ['pageSize=101', 'page=0', 'page=x', 'status=gone', 'role=ADMIN']) {
        const res = await request(b.server).get(`/api/v1/users?${q}`).set(as(rec));
        expect([q, res.status, res.body.code]).toEqual([q, 400, 'VALIDATION_FAILED']);
      }
    });
  });

  describe('updateUser (INT-003.4, BE-001 AC4, TC-004)', () => {
    const patch = (who: string, id: string, body: object) =>
      request(b.server).patch(`/api/v1/users/${id}`).set(as(who)).send(body);

    it('the only active Admin cannot be deactivated or demoted (409 LAST_ADMIN), also by themselves', async () => {
      await seed('admin.invited@example.test', 'ADMIN', 'invited'); // not active: does not count
      for (const body of [
        { version: 1, status: 'deactivated' },
        { version: 1, role: 'RECRUITER' },
      ]) {
        const res = await patch(admin, admin, body);
        expect([res.status, res.body.code]).toEqual([409, 'LAST_ADMIN']);
        expectContract('updateUser', 409, res.body);
      }
      expect(await userRow(admin)).toMatchObject({ role: 'ADMIN', status: 'active', version: 1 });
      expect(await auditFor(admin)).toEqual([]);
      expect(refresh.calls).toBe(0);
    });

    it('with two active Admins one can be demoted, then the other is the last', async () => {
      const a2 = await seed('admin.two@example.test', 'ADMIN');
      const res = await patch(admin, a2, { version: 1, role: 'RECRUITER' });
      expect(res.status).toBe(200);
      expectContract('updateUser', 200, res.body);
      expect(res.body).toMatchObject({ id: a2, role: 'RECRUITER', status: 'active', version: 2 });
      expect((await patch(admin, admin, { version: 1, status: 'deactivated' })).body.code).toBe(
        'LAST_ADMIN',
      );
      expect(await auditFor(a2)).toEqual([
        expect.objectContaining({
          action: 'user.update',
          actor_id: admin,
          details: {
            fields: ['role'],
            fromRole: 'ADMIN',
            role: 'RECRUITER',
            fromStatus: 'active',
            status: 'active',
            version: 2,
          },
        }),
      ]);
      expect(refresh.calls).toBe(1);
    });

    it('two concurrent demotions of the only two Admins leave one active Admin (race)', async () => {
      for (let round = 0; round < 5; round++) {
        await cleanUsers();
        const a1 = await seed(`admin.r${round}a@example.test`, 'ADMIN');
        const a2 = await seed(`admin.r${round}b@example.test`, 'ADMIN');
        const [r1, r2] = await Promise.all([
          patch(a1, a2, { version: 1, status: 'deactivated' }),
          patch(a2, a1, { version: 1, role: 'RECRUITER' }),
        ]);
        expect([r1.status, r2.status].sort()).toEqual([200, 409]);
        expect([r1, r2].find((r) => r.status === 409)?.body.code).toBe('LAST_ADMIN');
        const n = (
          await pgc.query(`SELECT count(*) FROM users WHERE role = 'ADMIN' AND status = 'active'`)
        ).rows[0].count;
        expect(Number(n)).toBe(1);
      }
    });

    it('a stale version is 409 VERSION_CONFLICT with who and when changed it', async () => {
      const rec = await seed('rec.v@example.test', 'RECRUITER');
      expect((await patch(admin, rec, { version: 1, displayName: 'Đổi Tên' })).status).toBe(200);
      const res = await patch(admin, rec, { version: 1, role: 'ADMIN' });
      expect([res.status, res.body.code]).toEqual([409, 'VERSION_CONFLICT']);
      expectContract('updateUser', 409, res.body);
      expect(res.body.details.current).toMatchObject({
        version: 2,
        updatedBy: { id: admin, displayName: 'Người Thử admin.one' },
      });
      expect(await userRow(rec)).toMatchObject({
        role: 'RECRUITER',
        display_name: 'Đổi Tên',
        version: 2,
      });
    });

    it('deactivation ends the sessions; reactivation returns to active, or invited if never signed in', async () => {
      const rec = await seed('rec.s@example.test', 'RECRUITER');
      const fresh = await seed('rec.f@example.test', 'RECRUITER', 'invited');
      await pgc.query(
        `INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (decode(md5('s1'), 'hex'), $1, now() + interval '1 hour')`,
        [rec],
      );
      expect((await patch(admin, rec, { version: 1, status: 'deactivated' })).body.status).toBe(
        'deactivated',
      );
      expect(
        (await pgc.query(`SELECT count(*) FROM sessions WHERE user_id = $1`, [rec])).rows[0].count,
      ).toBe('0');
      expect((await patch(admin, rec, { version: 2, status: 'active' })).body.status).toBe(
        'active',
      );
      expect((await patch(admin, fresh, { version: 1, status: 'deactivated' })).body.status).toBe(
        'deactivated',
      );
      expect((await patch(admin, fresh, { version: 2, status: 'active' })).body.status).toBe(
        'invited',
      );
    });

    it('404 for an unknown user, 400 for a bad id or body', async () => {
      const unknown = await patch(admin, '0b7f2b8e-3e8a-4f63-a1f2-6d6c8c1c2b33', {
        version: 1,
        role: 'ADMIN',
      });
      expect([unknown.status, unknown.body.code]).toEqual([404, 'NOT_FOUND']);
      expectContract('updateUser', 404, unknown.body);
      for (const [id, body, field] of [
        ['not-a-uuid', { version: 1, role: 'ADMIN' }, 'userId'],
        [admin, { role: 'ADMIN' }, 'version'],
        [admin, { version: 1 }, 'body'],
        [admin, { version: 1, status: 'invited' }, 'status'],
        [admin, { version: 1, email: 'e@example.test' }, 'email'],
        [admin, { version: '1', role: 'ADMIN' }, 'version'],
      ] as const) {
        const res = await patch(admin, id, body);
        expect([field, res.status, res.body.code]).toEqual([field, 400, 'VALIDATION_FAILED']);
        expect(res.body.details.fields.map((f: { path: string }) => f.path)).toContain(field);
      }
      expect(await auditFor(admin)).toEqual([]);
    });
  });
});

describe('first Admin from ADMIN_BOOTSTRAP_EMAIL (TC-005)', () => {
  beforeEach(cleanUsers);

  it('two starts with the variable set create exactly one active Admin, audited once', async () => {
    for (let i = 0; i < 2; i++) {
      const b = await bootApp({
        ADMIN_BOOTSTRAP_EMAIL: 'First.Admin@Example.TEST',
        ADMIN_BOOTSTRAP_NAME: 'Quản Trị',
      });
      await b.close();
    }
    const rows = (await pgc.query(`SELECT id, email, display_name, role, status FROM users`)).rows;
    expect(rows).toEqual([
      expect.objectContaining({
        email: 'first.admin@example.test',
        display_name: 'Quản Trị',
        role: 'ADMIN',
        status: 'active',
      }),
    ]);
    expect((await auditFor(rows[0].id)).map((r) => [r.action, r.actor_id, r.details])).toEqual([
      ['user.bootstrap_admin', null, { result: 'created' }],
    ]);
    expect(refresh.calls).toBe(1);
  });

  it('concurrent starts still make one Admin', async () => {
    const apps = await Promise.all(
      [1, 2, 3].map(() => bootApp({ ADMIN_BOOTSTRAP_EMAIL: 'first.admin@example.test' })),
    );
    await Promise.all(apps.map((a) => a.close()));
    expect(await countUsers()).toBe(1);
  });

  it('an existing non-Admin with that email is promoted when no Admin exists; an existing Admin stops it', async () => {
    const id = await seed('first.admin@example.test', 'RECRUITER', 'invited');
    await (await bootApp({ ADMIN_BOOTSTRAP_EMAIL: 'first.admin@example.test' })).close();
    expect(await userRow(id)).toMatchObject({ role: 'ADMIN', status: 'active', version: 2 });
    await (await bootApp({ ADMIN_BOOTSTRAP_EMAIL: 'other.admin@example.test' })).close();
    expect(await countUsers()).toBe(1);
  });

  it('without the variable: no user is created and a warning is logged', async () => {
    const b = await bootApp();
    await b.close();
    expect(await countUsers()).toBe(0);
    expect(
      b.logs.map((l) => JSON.parse(l)).find((l) => l.msg === 'admin_bootstrap_skipped'),
    ).toMatchObject({
      level: 'warn',
    });
  });

  it('a database that is down does not stop the start', async () => {
    const b = await boot({
      env: { ADMIN_BOOTSTRAP_EMAIL: 'first.admin@example.test' },
      secrets: { databaseUrl: 'postgresql://tahub:tahub@127.0.0.1:1/none?connect_timeout=2' },
    });
    expect((await request(b.server).get('/api/v1/health').set(viaWorker)).status).toBe(200);
    expect(b.logs.some((l) => l.includes('admin_bootstrap_failed'))).toBe(true);
    await b.close();
  });
});
