// T-026 positions (real Postgres): listPositions and upsertPosition against the contract.
// BE-020 AC2 / TC-044 (free title without department; Recruiter 403; duplicate triple refused),
// BE-003 AC1, INT-010.1, INT-010.2; responses validated against contracts/openapi.yaml.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { createResponseValidator } from '../testing/contract.js';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { sessionCookieFor } from '../testing/sessions.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
let pgc: pg.Client;
let b: Booted;
let admin: { Cookie: string };
let recruiter: { Cookie: string };
let adminId: string;
const userIds: string[] = [];

function expectContract(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([status, r.errors]).toEqual([status, []]);
}

async function user(email: string, role: 'ADMIN' | 'RECRUITER', name: string): Promise<string> {
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ($1, $2, $3, 'active') RETURNING id`,
    [email, name, role],
  );
  userIds.push(r.rows[0].id as string);
  return r.rows[0].id as string;
}

const put = (id: string, body: unknown, who = admin) =>
  request(b.server)
    .put(`/api/v1/positions/${id}`)
    .set({ ...viaWorker, ...who })
    .send(body as object);
const list = (query: Record<string, string> = {}, who = recruiter) =>
  request(b.server)
    .get('/api/v1/positions')
    .query(query)
    .set({ ...viaWorker, ...who });

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  b = await boot({ secrets: { databaseUrl: url } });
  adminId = await user('pos.admin@example.test', 'ADMIN', 'Quản Trị Thử');
  admin = await sessionCookieFor(pgc, adminId);
  recruiter = await sessionCookieFor(
    pgc,
    await user('pos.recruiter@example.test', 'RECRUITER', 'Tuyển Dụng Thử'),
  );
});
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM positions`);
  await pgc.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
  await pgc.end();
});

describe('upsertPosition (INT-010.2, BE-020 AC2, TC-044)', () => {
  it('Admin creates QL + no department + "QL KHO VẬN" (unmapped): 201, then lists it', async () => {
    const id = randomUUID();
    const res = await put(id, { levelCode: 'QL', departmentCode: null, title: 'QL KHO VẬN' });
    expect(res.status).toBe(201);
    expectContract('upsertPosition', 201, res.body);
    expect(res.body).toEqual({
      id,
      levelCode: 'QL',
      departmentCode: null,
      title: 'QL KHO VẬN',
      version: 1,
    });
    const l = await list({ q: 'kho van' });
    expect(l.status).toBe(200);
    expectContract('listPositions', 200, l.body);
    expect(l.body.items).toEqual([res.body]);
  });

  it('creating without a department key is unmapped too; NFD title is stored as NFC', async () => {
    const id = randomUUID();
    const res = await put(id, { levelCode: 'NV', title: ' Nhân viên kho '.normalize('NFD') });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ departmentCode: null, title: 'Nhân viên kho' });
    const row = await pgc.query(`SELECT title FROM positions WHERE id = $1`, [id]);
    expect(row.rows[0].title).toBe('Nhân viên kho'.normalize('NFC'));
  });

  it('edits with the current version (200, version + 1); a stale version is 409 with who/when', async () => {
    const id = randomUUID();
    await put(id, { levelCode: 'CVCC', departmentCode: 'KTQT', title: 'CVCC Kế toán quản trị' });
    const ok = await put(id, {
      levelCode: 'CVCC',
      departmentCode: 'KTQT',
      title: 'Chuyên viên cao cấp Kế toán quản trị',
      version: 1,
    });
    expect(ok.status).toBe(200);
    expectContract('upsertPosition', 200, ok.body);
    expect(ok.body.version).toBe(2);
    const stale = await put(id, {
      levelCode: 'CV',
      departmentCode: 'KTQT',
      title: 'X',
      version: 1,
    });
    expect(stale.status).toBe(409);
    expectContract('upsertPosition', 409, stale.body);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
    expect(stale.body.details.current).toMatchObject({
      version: 2,
      updatedBy: { id: adminId, displayName: 'Quản Trị Thử' },
    });
  });

  it('refuses the same level + department + title twice (case-insensitive), also when unmapped', async () => {
    await put(randomUUID(), { levelCode: 'GS', departmentCode: 'KCS', title: 'Giám sát KCS' });
    const dup = await put(randomUUID(), {
      levelCode: 'GS',
      departmentCode: 'KCS',
      title: 'giám sát kcs',
    });
    expect(dup.status).toBe(400);
    expectContract('upsertPosition', 400, dup.body);
    expect(dup.body.details.fields).toEqual([{ path: 'title', rule: 'position_exists' }]);
    const dupUnmapped = await put(randomUUID(), { levelCode: 'QL', title: 'QL KHO VẬN' });
    expect(dupUnmapped.status).toBe(400);
    // Same title under another department is a different position.
    const other = await put(randomUUID(), {
      levelCode: 'GS',
      departmentCode: 'KTSX',
      title: 'Giám sát KCS',
    });
    expect(other.status).toBe(201);
  });

  it.each([
    [{ levelCode: 'XX', title: 'A' }, [{ path: 'levelCode', rule: 'unknown_code' }]],
    [
      { levelCode: 'QL', departmentCode: 'ZZZ', title: 'A' },
      [{ path: 'departmentCode', rule: 'unknown_code' }],
    ],
    [{ levelCode: 'QL', title: '' }, [{ path: 'title', rule: 'required' }]],
    [{ levelCode: 'QL', title: 'x'.repeat(201) }, [{ path: 'title', rule: 'too_long' }]],
    [{ title: 'A' }, [{ path: 'levelCode', rule: 'required' }]],
    [{ levelCode: 'QL', title: 'A', extra: 1 }, [{ path: 'extra', rule: 'unknown_field' }]],
    [
      { levelCode: 'QL', title: 'A', version: 1 },
      [{ path: 'version', rule: 'not_allowed_on_create' }],
    ],
  ])('400 VALIDATION_FAILED for %j', async (body, fields) => {
    const res = await put(randomUUID(), body);
    expect(res.status).toBe(400);
    expectContract('upsertPosition', 400, res.body);
    expect(res.body.details.fields).toEqual(fields);
  });

  it('editing an existing position without its version is 400', async () => {
    const id = randomUUID();
    await put(id, { levelCode: 'QLN', title: 'Quản lý nhóm kho' });
    const res = await put(id, { levelCode: 'QLN', title: 'Quản lý nhóm kho 2' });
    expect(res.status).toBe(400);
    expect(res.body.details.fields).toEqual([{ path: 'version', rule: 'required' }]);
  });

  it('a Recruiter gets 403 and nothing is stored (BE-003 AC1)', async () => {
    const id = randomUUID();
    const res = await put(id, { levelCode: 'QL', title: 'Không được tạo' }, recruiter);
    expect(res.status).toBe(403);
    expectContract('upsertPosition', 403, res.body);
    expect((await pgc.query(`SELECT 1 FROM positions WHERE id = $1`, [id])).rowCount).toBe(0);
  });

  it('no session is 401', async () => {
    const res = await request(b.server)
      .put(`/api/v1/positions/${randomUUID()}`)
      .set(viaWorker)
      .send({ levelCode: 'QL', title: 'A' });
    expect(res.status).toBe(401);
  });
});

describe('listPositions (INT-010.1)', () => {
  it('everyone gets the positions with every Q-011 level and department code and meaning', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expectContract('listPositions', 200, res.body);
    expect(res.body).toMatchObject({ page: 1, pageSize: 200 });
    expect(res.body.levels.map((l: { code: string }) => l.code)).toEqual([
      'CV',
      'CVCC',
      'NV',
      'GS',
      'QL',
      'QLN',
      'KY SU',
    ]);
    expect(res.body.departments).toHaveLength(13);
    expect(res.body.departments).toContainEqual({ code: 'ATLĐ', meaning: 'An toàn lao động' });
    expect(res.body.total).toBe(res.body.items.length);
    // Ordered by level (catalogue order), mapped before unmapped, then title.
    const levels = res.body.items.map((p: { levelCode: string }) => p.levelCode);
    const order = ['CV', 'CVCC', 'NV', 'GS', 'QL', 'QLN', 'KY SU'];
    expect([...levels].sort((a, b2) => order.indexOf(a) - order.indexOf(b2))).toEqual(levels);
  });

  it('filters by title with or without diacritics and by code; paginates', async () => {
    const byTitle = await list({ q: 'giam sat' });
    expect(byTitle.body.items.map((p: { title: string }) => p.title)).toEqual([
      'Giám sát KCS',
      'Giám sát KCS',
    ]);
    const byCode = await list({ q: 'KTSX' });
    expect(byCode.body.items).toHaveLength(1);
    const none = await list({ q: '%' });
    expect(none.body.total).toBe(0);
    const page = await list({ page: '2', pageSize: '1' }, admin);
    expect(page.body).toMatchObject({ page: 2, pageSize: 1 });
    expect(page.body.items).toHaveLength(1);
    expect(page.body.total).toBeGreaterThan(2);
  });

  it.each([
    [{ pageSize: '501' }, 'pageSize'],
    [{ page: '0' }, 'page'],
    [{ q: 'x'.repeat(101) }, 'q'],
    [{ sort: 'title' }, 'sort'],
  ])('400 for %j', async (query, path) => {
    const res = await list(query);
    expect(res.status).toBe(400);
    expect(res.body.details.fields[0].path).toBe(path);
  });

  it('no session is 401', async () => {
    const res = await request(b.server).get('/api/v1/positions').set(viaWorker);
    expect(res.status).toBe(401);
    expectContract('listPositions', 401, res.body);
  });
});
