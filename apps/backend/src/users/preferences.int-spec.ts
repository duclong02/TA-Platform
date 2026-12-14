// T-020 backend part (real Postgres): updateMyPreferences stores users.language, so the language
// follows the user to another device (FE-001 AC1, BR-005, INT-011.1; TC-021 backend part).
import pg from 'pg';
import request from 'supertest';
import { createValidator } from '@tahub/contracts/validator';
import { boot, FRONTEND_ORIGIN, viaWorker, type Booted } from '../testing/boot.js';
import { sessionCookieFor } from '../testing/sessions.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createValidator();
const PREFS = '/api/v1/me/preferences';
let pgc: pg.Client;
let b: Booted;

function expectContract(status: number, body: unknown): void {
  const r = contract.validateResponse('updateMyPreferences', status, body);
  expect([status, r.errors]).toEqual([status, []]);
}

async function seed(email: string, status = 'active'): Promise<string> {
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ($1, 'Người Thử', 'RECRUITER', $2) RETURNING id`,
    [email, status],
  );
  return r.rows[0].id as string;
}

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  b = await boot({ env: { ENABLE_TEST_HOOKS: 'true' }, secrets: { databaseUrl: url } });
});
afterAll(async () => {
  await b.close();
  await pgc.end();
});
beforeEach(async () => {
  await pgc.query(`DELETE FROM sessions; DELETE FROM sign_in_links; DELETE FROM users;`);
});

describe('updateMyPreferences (T-020)', () => {
  it('stores the language on the account; another session (device) sees it; version unchanged', async () => {
    const id = await seed('lan.test@example.test');
    const phone = await sessionCookieFor(pgc, id);
    const laptop = await sessionCookieFor(pgc, id);
    const res = await request(b.server)
      .patch(PREFS)
      .set({ ...viaWorker, ...phone })
      .send({ language: 'en' });
    expect(res.status).toBe(200);
    expectContract(200, res.body);
    expect(res.body.user).toMatchObject({ id, language: 'en', version: 1 });
    expect(res.body.expiresAt).toEqual(expect.any(String));
    expect((await pgc.query(`SELECT language FROM users WHERE id = $1`, [id])).rows).toEqual([
      { language: 'en' },
    ]);
    const other = await request(b.server)
      .get('/api/v1/auth/sessions/current')
      .set({ ...viaWorker, ...laptop });
    expect(other.body.user.language).toBe('en');

    const back = await request(b.server)
      .patch(PREFS)
      .set({ ...viaWorker, ...laptop })
      .send({ language: 'vi' });
    expect(back.body.user.language).toBe('vi');
  });

  it('changes only the caller', async () => {
    const me = await seed('mai.test@example.test');
    const other = await seed('nga.test@example.test');
    await request(b.server)
      .patch(PREFS)
      .set({ ...viaWorker, ...(await sessionCookieFor(pgc, me)) })
      .send({ language: 'en' });
    expect((await pgc.query(`SELECT language FROM users WHERE id = $1`, [other])).rows).toEqual([
      { language: 'vi' },
    ]);
  });

  it.each([[{}], [{ language: 'fr' }], [{ language: 'en', theme: 'dark' }], [[]]])(
    '400 VALIDATION_FAILED for %j, nothing stored',
    async (body) => {
      const id = await seed('oanh.test@example.test');
      const res = await request(b.server)
        .patch(PREFS)
        .set({ ...viaWorker, ...(await sessionCookieFor(pgc, id)) })
        .send(body);
      expect([res.status, res.body.code]).toEqual([400, 'VALIDATION_FAILED']);
      expectContract(400, res.body);
      expect((await pgc.query(`SELECT language FROM users WHERE id = $1`, [id])).rows).toEqual([
        { language: 'vi' },
      ]);
    },
  );

  it('401 without a session, for a deactivated user, and from another origin 403', async () => {
    const r1 = await request(b.server).patch(PREFS).set(viaWorker).send({ language: 'en' });
    expect([r1.status, r1.body.code]).toEqual([401, 'UNAUTHENTICATED']);
    expectContract(401, r1.body);
    const gone = await seed('phuong.test@example.test', 'deactivated');
    const r2 = await request(b.server)
      .patch(PREFS)
      .set({ ...viaWorker, ...(await sessionCookieFor(pgc, gone)) })
      .send({ language: 'en' });
    expect(r2.status).toBe(401);
    const id = await seed('quynh.test@example.test');
    const r3 = await request(b.server)
      .patch(PREFS)
      .set({
        ...viaWorker,
        Origin: 'https://evil.example.com',
        ...(await sessionCookieFor(pgc, id)),
      })
      .send({ language: 'en' });
    expect(r3.status).toBe(403);
    expect(FRONTEND_ORIGIN).not.toBe('https://evil.example.com');
  });
});
