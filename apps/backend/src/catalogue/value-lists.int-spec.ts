// T-026 value lists and provinces (real Postgres): listValueLists, updateValueList, listProvinces.
// BE-010 AC5 / TC-025 (rename and hide a value in use, delete refused with VALUE_IN_USE; an unused
// value can be removed; hidden values are still listed and flagged), TC-026 (provinces), BE-003
// AC1 (Recruiter 403), INT-010.0, INT-010.3. Restores the seeded lists afterwards (shared DB).
import pg from 'pg';
import request from 'supertest';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { sessionCookieFor } from '../testing/sessions.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
let pgc: pg.Client;
let b: Booted;
let admin: { Cookie: string };
let recruiter: { Cookie: string };
let adminId: string;
const userIds: string[] = [];
let seededItems: Record<string, unknown>[];

function expectContract(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([status, r.errors]).toEqual([status, []]);
}

async function user(email: string, role: 'ADMIN' | 'RECRUITER'): Promise<string> {
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ($1, 'Người Thử', $2, 'active') RETURNING id`,
    [email, role],
  );
  userIds.push(r.rows[0].id as string);
  return r.rows[0].id as string;
}

interface Item {
  code: string;
  label_vi: string;
  label_en: string;
  hidden: boolean;
  inUse: boolean;
  sortOrder?: number;
}
const asInput = (items: Item[]) =>
  items.map(({ code, label_vi, label_en, hidden }) => ({ code, label_vi, label_en, hidden }));

const getLists = (who = recruiter) =>
  request(b.server)
    .get('/api/v1/value-lists')
    .set({ ...viaWorker, ...who });
const putList = (kind: string, body: unknown, who = admin) =>
  request(b.server)
    .put(`/api/v1/value-lists/${kind}`)
    .set({ ...viaWorker, ...who })
    .send(body as object);

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  seededItems = (await pgc.query(`SELECT * FROM value_list_items`)).rows;
  b = await boot({ secrets: { databaseUrl: url } });
  adminId = await user('lists.admin@example.test', 'ADMIN');
  admin = await sessionCookieFor(pgc, adminId);
  recruiter = await sessionCookieFor(pgc, await user('lists.recruiter@example.test', 'RECRUITER'));
});
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM talents WHERE owner_id = ANY($1::uuid[])`, [userIds]);
  await pgc.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
  // Back to the seed of migration 0003, for the other suites of this database.
  await pgc.query('BEGIN');
  await pgc.query(`DELETE FROM value_list_items`);
  for (const r of seededItems)
    await pgc.query(
      `INSERT INTO value_list_items (kind, code, label_vi, label_en, hidden, sort_order) VALUES ($1, $2, $3, $4, $5, $6)`,
      [r.kind, r.code, r.label_vi, r.label_en, r.hidden, r.sort_order],
    );
  await pgc.query(`UPDATE value_lists SET version = 1, updated_by = NULL`);
  await pgc.query('COMMIT');
  await pgc.end();
});

describe('listValueLists (INT-010.0)', () => {
  it('everyone gets both lists, 7 values each, bilingual, in order, none in use yet', async () => {
    const res = await getLists();
    expect(res.status).toBe(200);
    expectContract('listValueLists', 200, res.body);
    expect(res.body.status).toMatchObject({ kind: 'status', version: 1 });
    expect(res.body.channel).toMatchObject({ kind: 'channel', version: 1 });
    expect(res.body.status.values.map((v: Item) => v.label_en)).toEqual([
      'New',
      'Not decided',
      'Not suitable',
      'Interview',
      'Offer',
      'Hired',
      'Withdrawn',
    ]);
    expect(res.body.status.values[1]).toEqual({
      code: 'NOT_DECIDED',
      label_vi: 'Chưa quyết định',
      label_en: 'Not decided',
      hidden: false,
      inUse: false,
      sortOrder: 2,
    });
    expect(res.body.channel.values.map((v: Item) => v.code)).toEqual([
      'FACEBOOK',
      'CHO_TOT',
      'TIKTOK',
      'LINKEDIN',
      'REFERRAL',
      'JOB_PORTAL',
      'OTHER',
    ]);
  });

  it('no session is 401', async () => {
    const res = await request(b.server).get('/api/v1/value-lists').set(viaWorker);
    expect(res.status).toBe(401);
    expectContract('listValueLists', 401, res.body);
  });
});

describe('updateValueList (INT-010.3, BE-010 AC5, TC-025)', () => {
  let talentId: string;
  beforeAll(async () => {
    const t = await pgc.query(
      `INSERT INTO talents (full_name, owner_id, consent_status, source_channel_code)
       VALUES ('Nguyễn Văn A', $1, 'given', 'REFERRAL') RETURNING id`,
      [adminId],
    );
    talentId = t.rows[0].id as string;
    await pgc.query(
      `INSERT INTO applications (talent_id, applied_date, status_code, channel_code) VALUES ($1, '2026-01-02', 'NOT_DECIDED', 'TIKTOK')`,
      [talentId],
    );
  });

  it('flags values used by an application or a talent as inUse', async () => {
    const res = await getLists();
    const used = (kind: 'status' | 'channel') =>
      res.body[kind].values.filter((v: Item) => v.inUse).map((v: Item) => v.code);
    expect(used('status')).toEqual(['NOT_DECIDED']);
    expect(used('channel')).toEqual(['TIKTOK', 'REFERRAL']);
  });

  it('renames and hides a value in use; the application keeps its value; version + 1', async () => {
    const cur = (await getLists(admin)).body.status;
    const values = asInput(cur.values).map((v) =>
      v.code === 'NOT_DECIDED'
        ? { ...v, label_vi: 'Đang cân nhắc', label_en: 'Undecided', hidden: true }
        : v,
    );
    const res = await putList('status', { version: cur.version, values });
    expect(res.status).toBe(200);
    expectContract('updateValueList', 200, res.body);
    expect(res.body.version).toBe(cur.version + 1);
    expect(res.body.values.find((v: Item) => v.code === 'NOT_DECIDED')).toEqual({
      code: 'NOT_DECIDED',
      label_vi: 'Đang cân nhắc',
      label_en: 'Undecided',
      hidden: true,
      inUse: true,
      sortOrder: 2,
    });
    const app = await pgc.query(`SELECT status_code FROM applications WHERE talent_id = $1`, [
      talentId,
    ]);
    expect(app.rows[0].status_code).toBe('NOT_DECIDED');
    // Hidden values are still listed (old applications display them; pickers hide them).
    const again = await getLists();
    expect(again.body.status.values.map((v: Item) => v.code)).toContain('NOT_DECIDED');
  });

  it('refuses to delete a value in use: 409 VALUE_IN_USE naming the codes; nothing changes', async () => {
    const cur = (await getLists(admin)).body.channel;
    const values = asInput(cur.values).filter((v) => v.code !== 'TIKTOK' && v.code !== 'REFERRAL');
    const res = await putList('channel', { version: cur.version, values });
    expect(res.status).toBe(409);
    expectContract('updateValueList', 409, res.body);
    expect(res.body).toMatchObject({
      code: 'VALUE_IN_USE',
      details: { codes: ['TIKTOK', 'REFERRAL'] },
    });
    const after = (await getLists()).body.channel;
    expect(after).toEqual(cur);
  });

  it('removes an unused value, adds a new one, hides an unused one and reorders', async () => {
    const cur = (await getLists(admin)).body.channel;
    const kept = asInput(cur.values).filter((v) => v.code !== 'LINKEDIN');
    const values = [
      { code: 'ZALO_GROUP', label_vi: 'Nhóm Zalo', label_en: 'Zalo group' },
      ...kept.map((v) => (v.code === 'OTHER' ? { ...v, hidden: true } : v)),
    ];
    const res = await putList('channel', { version: cur.version, values });
    expect(res.status).toBe(200);
    expectContract('updateValueList', 200, res.body);
    expect(res.body.values.map((v: Item) => v.code)).toEqual([
      'ZALO_GROUP',
      'FACEBOOK',
      'CHO_TOT',
      'TIKTOK',
      'REFERRAL',
      'JOB_PORTAL',
      'OTHER',
    ]);
    expect(res.body.values[0]).toMatchObject({ hidden: false, inUse: false, sortOrder: 1 });
    expect(res.body.values.find((v: Item) => v.code === 'OTHER').hidden).toBe(true);
  });

  it('decision #25: NEW can be renamed, but removing or hiding it is 409 VALUE_IN_USE ["NEW"]', async () => {
    const cur = (await getLists(admin)).body.status;
    const without = asInput(cur.values).filter((v) => v.code !== 'NEW');
    const removed = await putList('status', { version: cur.version, values: without });
    expect(removed.status).toBe(409);
    expectContract('updateValueList', 409, removed.body);
    expect(removed.body).toMatchObject({ code: 'VALUE_IN_USE', details: { codes: ['NEW'] } });
    const hidden = asInput(cur.values).map((v) => (v.code === 'NEW' ? { ...v, hidden: true } : v));
    const hid = await putList('status', { version: cur.version, values: hidden });
    expect(hid.status).toBe(409);
    expect(hid.body.details.codes).toEqual(['NEW']);
    expect((await getLists()).body.status.version).toBe(cur.version);
    const renamed = asInput(cur.values).map((v) =>
      v.code === 'NEW' ? { ...v, label_vi: 'Mới', label_en: 'New (renamed)' } : v,
    );
    const ok = await putList('status', { version: cur.version, values: renamed });
    expect(ok.status).toBe(200);
    expect(ok.body.values.find((v: Item) => v.code === 'NEW')).toMatchObject({
      label_vi: 'Mới',
      label_en: 'New (renamed)',
      hidden: false,
    });
  });

  it('a stale version is 409 VERSION_CONFLICT with who and when', async () => {
    const cur = (await getLists(admin)).body.status;
    const res = await putList('status', { version: cur.version - 1, values: asInput(cur.values) });
    expect(res.status).toBe(409);
    expectContract('updateValueList', 409, res.body);
    expect(res.body.code).toBe('VERSION_CONFLICT');
    expect(res.body.details.current).toMatchObject({
      version: cur.version,
      updatedBy: { id: adminId, displayName: 'Người Thử' },
    });
  });

  it.each([
    [{ values: [] }, 'version'],
    [{ version: 1, values: [] }, 'values'],
    [{ version: 1 }, 'values'],
    [
      { version: 1, values: [{ code: 'bad code', label_vi: 'A', label_en: 'A' }] },
      'values[0].code',
    ],
    [{ version: 1, values: [{ code: 'A', label_vi: '', label_en: 'A' }] }, 'values[0].label_vi'],
    [
      { version: 1, values: [{ code: 'A', label_vi: 'A', label_en: 'x'.repeat(101) }] },
      'values[0].label_en',
    ],
    [
      { version: 1, values: [{ code: 'A', label_vi: 'A', label_en: 'A', hidden: 'yes' }] },
      'values[0].hidden',
    ],
    [
      { version: 1, values: [{ code: 'A', label_vi: 'A', label_en: 'A', inUse: true }] },
      'values[0].inUse',
    ],
    [
      {
        version: 1,
        values: [
          { code: 'A', label_vi: 'A', label_en: 'A' },
          { code: 'A', label_vi: 'B', label_en: 'B' },
        ],
      },
      'values[1].code',
    ],
    [
      {
        version: 1,
        values: Array.from({ length: 51 }, (_, i) => ({
          code: `V${i}`,
          label_vi: 'A',
          label_en: 'A',
        })),
      },
      'values',
    ],
  ])('400 VALIDATION_FAILED for %j', async (body, path) => {
    const res = await putList('status', body);
    expect(res.status).toBe(400);
    expectContract('updateValueList', 400, res.body);
    expect(res.body.details.fields.map((f: { path: string }) => f.path)).toContain(path);
  });

  it('an unknown kind is 400', async () => {
    const res = await putList('province', {
      version: 1,
      values: [{ code: 'A', label_vi: 'A', label_en: 'A' }],
    });
    expect(res.status).toBe(400);
    expect(res.body.details.fields).toEqual([{ path: 'kind', rule: 'enum' }]);
  });

  it('a Recruiter gets 403 and nothing changes (BE-003 AC1)', async () => {
    const cur = (await getLists()).body.status;
    const res = await putList(
      'status',
      { version: cur.version, values: asInput(cur.values) },
      recruiter,
    );
    expect(res.status).toBe(403);
    expectContract('updateValueList', 403, res.body);
    expect((await getLists()).body.status.version).toBe(cur.version);
  });
});

describe('listProvinces (INT-010.0, TC-026)', () => {
  it('everyone gets the 34 official provinces with codes, in order', async () => {
    const res = await request(b.server)
      .get('/api/v1/provinces')
      .set({ ...viaWorker, ...recruiter });
    expect(res.status).toBe(200);
    expectContract('listProvinces', 200, res.body);
    expect(res.body.items).toHaveLength(34);
    expect(res.body.items[0]).toEqual({ code: '01', name: 'Thành phố Hà Nội' });
    expect(res.body.items).toContainEqual({ code: '79', name: 'Thành phố Hồ Chí Minh' });
  });

  it('no session is 401', async () => {
    const res = await request(b.server).get('/api/v1/provinces').set(viaWorker);
    expect(res.status).toBe(401);
    expectContract('listProvinces', 401, res.body);
  });
});
