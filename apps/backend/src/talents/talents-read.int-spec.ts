// T-024 talent reads (real Postgres, production search setup of ADR-0014): listTalents as
// POST /talents/search, getTalent, listTalentHistory, getCvFileLink stub.
// TC-035 (paging, sort, filter), TC-036 (diacritics, đ, phone formats, email), TC-110 (literal
// % _ ' \), TC-126 (no GET /talents; search text in no URL and no log line), TC-031 history read.
// Data is inserted directly (writes are T-025); all of it is synthetic.
import pg from 'pg';
import request from 'supertest';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { sessionCookieFor } from '../testing/sessions.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
let pgc: pg.Client;
let b: Booted;
let who: { Cookie: string };
let ownerId: string;
const userIds: string[] = [];

function expectContract(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([status, r.errors]).toEqual([status, []]);
}

async function user(email: string, name: string): Promise<string> {
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ($1, $2, 'RECRUITER', 'active') RETURNING id`,
    [email, name],
  );
  userIds.push(r.rows[0].id as string);
  return r.rows[0].id as string;
}

let clock = Date.parse('2026-01-01T00:00:00Z');
async function talent(
  name: string,
  opts: { review?: string; phone?: string; email?: string; headline?: string } = {},
): Promise<string> {
  clock += 60_000;
  const r = await pgc.query(
    `INSERT INTO talents (full_name, headline, owner_id, consent_status, review_status, created_at, updated_at)
     VALUES ($1, $2, $3, 'given', $4, $5, $5) RETURNING id`,
    [name, opts.headline ?? null, ownerId, opts.review ?? 'checked', new Date(clock)],
  );
  const id = r.rows[0].id as string;
  if (opts.phone)
    await pgc.query(
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value, is_primary) VALUES ($1, 'phone', $2, $2, true)`,
      [id, opts.phone],
    );
  if (opts.email)
    await pgc.query(
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value, is_primary) VALUES ($1, 'email', $2, $2, true)`,
      [id, opts.email],
    );
  return id;
}

const search = (body: unknown, cookie = who) =>
  request(b.server)
    .post('/api/v1/talents/search')
    .set({ ...viaWorker, ...cookie })
    .send(body as object);
const names = (res: request.Response): string[] =>
  res.body.items.map((i: { fullName: string }) => i.fullName);

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  b = await boot({ secrets: { databaseUrl: url } });
  ownerId = await user('read.owner@example.test', 'Chủ Hồ Sơ');
  who = await sessionCookieFor(pgc, await user('read.viewer@example.test', 'Người Xem'));
});
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM talents WHERE owner_id = ANY($1::uuid[])`, [userIds]);
  await pgc.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
  await pgc.end();
});

describe('search (TC-036, BE-013 AC1-AC2)', () => {
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    await pgc.query(`DELETE FROM talents WHERE owner_id = $1`, [ownerId]);
    ids.a = await talent('Nguyễn Văn A', {
      phone: '+84900000111',
      email: 'nguyen.van.a.1@example.test',
    });
    ids.an = await talent('Nguyễn Văn An');
    ids.duc = await talent('Trần Minh Đức', { phone: '+84320000222' });
    ids.dao = await talent('Đặng Thị Đào', { email: 'dang.dao@example.test' });
    ids.duong = await talent('Dương Văn Lâm');
    ids.pct = await talent('Lê 100% Thật_Sự');
    ids.quote = await talent("O'Brien Lê \\ Hà");
  });

  it.each([
    ['nguyen van a', ['Nguyễn Văn An', 'Nguyễn Văn A']],
    ['Nguyễn văn a', ['Nguyễn Văn An', 'Nguyễn Văn A']],
    ['NGUYEN', ['Nguyễn Văn An', 'Nguyễn Văn A']],
    ['  nguyen   van   an ', ['Nguyễn Văn An']],
    ['duc', ['Trần Minh Đức']],
    ['Đức', ['Trần Minh Đức']],
    ['dang thi dao', ['Đặng Thị Đào']],
    ['duong', ['Dương Văn Lâm']],
    ['Nguyễn Văn A', ['Nguyễn Văn An', 'Nguyễn Văn A']],
  ])('name %j finds %j only', async (q, expected) => {
    const res = await search({ q });
    expect(res.status).toBe(200);
    expectContract('listTalents', 200, res.body);
    expect(names(res)).toEqual(expected);
  });

  it.each(['0900000111', '+84900000111', '900 000 111', '0900.000.111', '84900000111'])(
    'phone %j finds the talent (BE-013 AC2)',
    async (q) => {
      const res = await search({ q });
      expect(names(res)).toEqual(['Nguyễn Văn A']);
      expect(res.body.items[0]).toMatchObject({
        id: ids.a,
        primaryPhone: '+84900000111',
        primaryEmail: 'nguyen.van.a.1@example.test',
      });
    },
  );

  it('a legacy-form phone finds the talent stored with the new form', async () => {
    expect(names(await search({ q: '01620000222' }))).toEqual(['Trần Minh Đức']);
  });

  it.each(['NGUYEN.VAN.A.1@EXAMPLE.TEST', ' nguyen.van.a.1@example.test ', 'nguyen.van.a.1@'])(
    'email %j (case-insensitive, prefix) finds the talent',
    async (q) => {
      expect(names(await search({ q }))).toEqual(['Nguyễn Văn A']);
    },
  );

  it('an email that is only a substring in the middle does not match (prefix search)', async () => {
    expect(names(await search({ q: 'van.a.1@example.test' }))).toEqual([]);
  });

  it.each([
    ['%', ['Lê 100% Thật_Sự']],
    ['_', ['Lê 100% Thật_Sự']],
    ["o'brien", ["O'Brien Lê \\ Hà"]],
    ['\\', ["O'Brien Lê \\ Hà"]],
    ["'; DROP TABLE talents;--", []],
  ])('special characters are literal: %j', async (q, expected) => {
    const res = await search({ q });
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(expected);
  });

  it('empty or missing q lists all', async () => {
    expect((await search({})).body.total).toBe(7);
    expect((await search({ q: '   ' })).body.total).toBe(7);
  });
});

describe('list: paging, sort, filter (TC-035)', () => {
  beforeAll(async () => {
    await pgc.query(`DELETE FROM talents WHERE owner_id = $1`, [ownerId]);
    for (let i = 0; i < 120; i++)
      await talent(`Người Thứ ${String(i).padStart(3, '0')}`, {
        review: i % 4 === 0 ? 'unchecked' : 'checked',
      });
  });

  it('is updatedAt desc; pages do not overlap or skip; total is right; beyond the end is empty', async () => {
    const seen: string[] = [];
    for (let page = 1; page <= 5; page++) {
      const res = await search({ page, pageSize: 25 });
      expect(res.status).toBe(200);
      expectContract('listTalents', 200, res.body);
      expect(res.body).toMatchObject({ page, pageSize: 25, total: 120 });
      seen.push(...names(res));
    }
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
    expect(seen[0]).toBe('Người Thứ 119');
    expect(seen[119]).toBe('Người Thứ 000');
    const beyond = await search({ page: 6, pageSize: 25 });
    expect(beyond.body.items).toEqual([]);
    expect(beyond.body.total).toBe(120);
  });

  it('filters by review status', async () => {
    const res = await search({ reviewStatus: 'unchecked', pageSize: 100 });
    expect(res.body.total).toBe(30);
    expect(
      res.body.items.every((i: { reviewStatus: string }) => i.reviewStatus === 'unchecked'),
    ).toBe(true);
  });

  it('a talent updated moves to the top; equal times are ordered by id, stably', async () => {
    const r = await pgc.query(`SELECT id FROM talents WHERE full_name = 'Người Thứ 005'`);
    await pgc.query(`UPDATE talents SET updated_at = now() + interval '1 hour' WHERE id = $1`, [
      r.rows[0].id,
    ]);
    expect(names(await search({ pageSize: 1 }))).toEqual(['Người Thứ 005']);
    await pgc.query(`UPDATE talents SET updated_at = '2030-01-01' WHERE owner_id = $1`, [ownerId]);
    const a = await search({ pageSize: 100 });
    const b2 = await search({ pageSize: 100 });
    expect(names(a)).toEqual(names(b2));
    const idsInOrder = a.body.items.map((i: { id: string }) => i.id);
    expect([...idsInOrder].sort().reverse()).toEqual(idsInOrder);
  });

  it.each([
    [{ pageSize: 101 }, 'pageSize'],
    [{ page: 0 }, 'page'],
    [{ page: '1' }, 'page'],
    [{ q: 'x'.repeat(201) }, 'q'],
    [{ q: 5 }, 'q'],
    [{ reviewStatus: 'all' }, 'reviewStatus'],
    [{ sort: 'name' }, 'sort'],
  ])('400 for %j', async (body, path) => {
    const res = await search(body);
    expect(res.status).toBe(400);
    expectContract('listTalents', 400, res.body);
    expect(res.body.details.fields[0].path).toBe(path);
  });

  it('no session is 401', async () => {
    const res = await request(b.server).post('/api/v1/talents/search').set(viaWorker).send({});
    expect(res.status).toBe(401);
  });
});

describe('search text stays out of URLs and logs (TC-126, G2-05)', () => {
  it('there is no GET /talents', async () => {
    const res = await request(b.server)
      .get('/api/v1/talents?q=canary')
      .set({ ...viaWorker, ...who });
    expect([403, 404]).toContain(res.status);
    expect(res.body.items).toBeUndefined();
  });

  it('no log line carries the searched name, phone or email', async () => {
    const before = b.logs.length;
    for (const q of ['Canarysurname Zyx', '0900000999', 'canary.mail@example.test'])
      expect((await search({ q })).status).toBe(200);
    const lines = b.logs.slice(before).join('\n');
    expect(lines).toContain('/talents/search');
    for (const needle of [
      'Canarysurname',
      'canarysurname',
      '0900000999',
      '900000999',
      'canary.mail',
    ])
      expect(lines).not.toContain(needle);
  });
});

describe('getTalent and listTalentHistory (INT-004.2, INT-004.4)', () => {
  let id: string;
  beforeAll(async () => {
    id = await talent('Võ Thị Hồng', { phone: '+84900000333', headline: 'Kế toán' });
    await pgc.query(
      `INSERT INTO talent_experiences (talent_id, company, start_month, is_current, bullets) VALUES ($1, 'Công ty A', '2020-01', true, ARRAY['Lập báo cáo'])`,
      [id],
    );
    await pgc.query(
      `INSERT INTO consents (talent_id, source, granted_date) VALUES ($1, 'job_portal', '2026-01-02')`,
      [id],
    );
    await pgc.query(
      `INSERT INTO applications (talent_id, applied_date, status_code, channel_code) VALUES ($1, '2026-01-02', 'NEW', 'FACEBOOK')`,
      [id],
    );
    for (let i = 0; i < 30; i++)
      await pgc.query(
        `INSERT INTO talent_history (talent_id, actor_id, action, field, old_value, new_value)
         VALUES ($1, $2, 'update', 'headline', $3, $4)`,
        [id, ownerId, JSON.stringify(`v${i}`), JSON.stringify(`v${i + 1}`)],
      );
  });

  it('returns the full profile, valid against the contract', async () => {
    const res = await request(b.server)
      .get(`/api/v1/talents/${id}`)
      .set({ ...viaWorker, ...who });
    expect(res.status).toBe(200);
    expectContract('getTalent', 200, res.body);
    expect(res.body).toMatchObject({
      id,
      version: 1,
      fullName: 'Võ Thị Hồng',
      headline: 'Kế toán',
      ownerId,
      owner: { id: ownerId, displayName: 'Chủ Hồ Sơ' },
      reviewStatus: 'checked',
      consentStatus: 'given',
      contacts: [{ type: 'phone', value: '+84900000333', isPrimary: true }],
      experiences: [
        { company: 'Công ty A', startMonth: '2020-01', isCurrent: true, bullets: ['Lập báo cáo'] },
      ],
      consents: [
        {
          purpose: 'recruitment',
          source: 'job_portal',
          grantedDate: '2026-01-02',
          withdrawnDate: null,
        },
      ],
      applications: [
        {
          statusCode: 'NEW',
          channelCode: 'FACEBOOK',
          appliedDate: '2026-01-02',
          position: null,
          cvFileId: null,
        },
      ],
      educations: [],
      skills: [],
      items: [],
    });
  });

  it('404 for an unknown id, 400 for a malformed one', async () => {
    const unknown = await request(b.server)
      .get('/api/v1/talents/00000000-0000-4000-8000-000000000000')
      .set({ ...viaWorker, ...who });
    expect(unknown.status).toBe(404);
    expectContract('getTalent', 404, unknown.body);
    const bad = await request(b.server)
      .get('/api/v1/talents/not-a-uuid')
      .set({ ...viaWorker, ...who });
    expect(bad.status).toBe(400);
  });

  it('history is newest first, paged, with the actor', async () => {
    const res = await request(b.server)
      .get(`/api/v1/talents/${id}/history?page=1&pageSize=10`)
      .set({ ...viaWorker, ...who });
    expect(res.status).toBe(200);
    expectContract('listTalentHistory', 200, res.body);
    expect(res.body).toMatchObject({ page: 1, pageSize: 10, total: 30 });
    expect(res.body.items[0]).toMatchObject({
      actor: { id: ownerId, displayName: 'Chủ Hồ Sơ' },
      action: 'update',
      field: 'headline',
      oldValue: 'v29',
      newValue: 'v30',
    });
    const last = await request(b.server)
      .get(`/api/v1/talents/${id}/history?page=3&pageSize=10`)
      .set({ ...viaWorker, ...who });
    expect(last.body.items[9]).toMatchObject({ oldValue: 'v0', newValue: 'v1' });
    const none = await request(b.server)
      .get('/api/v1/talents/00000000-0000-4000-8000-000000000000/history')
      .set({ ...viaWorker, ...who });
    expect(none.status).toBe(404);
  });

  it('getCvFileLink: no CV file exists before M1.3, so 404', async () => {
    const res = await request(b.server)
      .get('/api/v1/cv-files/00000000-0000-4000-8000-000000000000/link')
      .set({ ...viaWorker, ...who });
    expect(res.status).toBe(404);
    expectContract('getCvFileLink', 404, res.body);
    const anon = await request(b.server)
      .get('/api/v1/cv-files/00000000-0000-4000-8000-000000000000/link')
      .set(viaWorker);
    expect(anon.status).toBe(401);
  });
});
