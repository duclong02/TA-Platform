// T-025 duplicates on manual create (real Postgres): TC-034 (409 with the matches, keep separate,
// merge, email case-insensitive, name alone never matches), TC-135 (several matches: merge into
// the one TA picks, the others untouched; missing / foreign target -> 400; stale acknowledged
// set or a new match -> 409; stale mergeIntoVersion -> 409 VERSION_CONFLICT), TC-080 (merge keeps
// data, takes only the chosen fields, history and audit). All data is synthetic.
import pg from 'pg';
import request from 'supertest';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { sessionCookieFor } from '../testing/sessions.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
let pgc: pg.Client;
let b: Booted;
let me: { id: string; cookie: { Cookie: string } };

function expectContract(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([status, r.errors]).toEqual([status, []]);
}

const create = (body: unknown) =>
  request(b.server)
    .post('/api/v1/talents')
    .set({ ...viaWorker, ...me.cookie })
    .send(body as object);
const get = async (id: string) =>
  (
    await request(b.server)
      .get(`/api/v1/talents/${id}`)
      .set({ ...viaWorker, ...me.cookie })
  ).body;
const historyOf = async (id: string) =>
  (
    await request(b.server)
      .get(`/api/v1/talents/${id}/history?pageSize=100`)
      .set({ ...viaWorker, ...me.cookie })
  ).body.items as { action: string; field: string | null; newValue: unknown }[];
const count = async () => Number((await pgc.query(`SELECT count(*) FROM talents`)).rows[0].count);

let seq = 500;
const phone = () => `0900${String(++seq).padStart(6, '0')}`;

async function talent(name: string, contacts: { type: string; value: string }[]) {
  const res = await create({
    talent: { fullName: name, contacts },
    consent: { source: 'job_portal' },
  });
  expect(res.status).toBe(201);
  return res.body as { id: string; version: number };
}

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  b = await boot({ secrets: { databaseUrl: url } });
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ('dup.user@example.test', 'Người Gộp', 'RECRUITER', 'active') RETURNING id`,
  );
  me = { id: r.rows[0].id, cookie: await sessionCookieFor(pgc, r.rows[0].id) };
});
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM talents WHERE owner_id = $1`, [me.id]);
  await pgc.query(`DELETE FROM users WHERE id = $1`, [me.id]);
  await pgc.end();
});

describe('TC-034: manual create with an existing phone or email', () => {
  it('409 DUPLICATE_DECISION_REQUIRED lists the match (another phone format); nothing is created', async () => {
    const p = phone();
    const t = await talent('Ngô Văn Tâm', [{ type: 'phone', value: p }]);
    const before = await count();
    const res = await create({
      talent: {
        fullName: 'Ngô V. Tâm',
        contacts: [{ type: 'phone', value: `+84 ${p.slice(1, 4)} ${p.slice(4)}` }],
      },
      consent: { source: 'email' },
    });
    expect(res.status).toBe(409);
    expectContract('createTalent', 409, res.body);
    expect(res.body).toMatchObject({
      code: 'DUPLICATE_DECISION_REQUIRED',
      details: {
        matches: [
          {
            talentId: t.id,
            fullName: 'Ngô Văn Tâm',
            primaryPhone: `+84${p.slice(1)}`,
            matchedOn: [{ type: 'phone', value: `+84${p.slice(1)}` }],
          },
        ],
      },
    });
    expect(await count()).toBe(before);
  });

  it('KEEP_SEPARATE creates a second talent; the first is unchanged', async () => {
    const p = phone();
    const t = await talent('Đỗ Minh Khang', [{ type: 'phone', value: p }]);
    const res = await create({
      talent: { fullName: 'Đỗ Minh Khang', contacts: [{ type: 'phone', value: p }] },
      consent: { source: 'job_portal' },
      duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: [t.id] },
    });
    expect(res.status).toBe(201);
    expect(res.body.id).not.toBe(t.id);
    expect((await get(t.id)).version).toBe(t.version);
  });

  it('matches emails case-insensitively; a name alone never matches', async () => {
    await talent('Hoàng Thị Mai', [{ type: 'email', value: 'hoang.mai.3@example.test' }]);
    const byEmail = await create({
      talent: {
        fullName: 'Ai Đó',
        contacts: [{ type: 'email', value: 'HOANG.MAI.3@Example.Test' }],
      },
      consent: { source: 'form' },
    });
    expect(byEmail.status).toBe(409);
    const byName = await create({
      talent: { fullName: 'Hoàng Thị Mai' },
      consent: { source: 'form' },
    });
    expect(byName.status).toBe(201);
  });

  it('a landline shared with a talent does not match (kept as entered, T-023 default)', async () => {
    await talent('Bàn Văn Cố', [{ type: 'phone', value: '028 3822 0009' }]);
    const res = await create({
      talent: { fullName: 'Bàn Văn Định', contacts: [{ type: 'phone', value: '028 3822 0009' }] },
      consent: { source: 'form' },
    });
    expect(res.status).toBe(201);
  });
});

describe('TC-135 / TC-080: several matches, merge into the one TA picks', () => {
  let p1: string;
  let e2: string;
  let t1: { id: string; version: number };
  let t2: { id: string; version: number };
  const draft = () => ({
    talent: {
      fullName: 'Tên Mới',
      headline: 'Tiêu đề mới',
      contacts: [
        { type: 'phone', value: p1 },
        { type: 'email', value: e2 },
      ],
      skills: [{ rawText: 'Kỹ năng mới', category: 'hard' }],
    },
    consent: { source: 'email' },
    applications: [{ statusCode: 'NEW', channelCode: 'REFERRAL' }],
  });
  beforeEach(async () => {
    p1 = phone();
    e2 = `merge.${seq}@example.test`;
    t1 = await talent('Trần Văn Một', [{ type: 'phone', value: p1 }]);
    t2 = await talent('Lý Thị Hai', [{ type: 'email', value: e2 }]);
  });

  it('lists both matches', async () => {
    const res = await create(draft());
    expect(res.status).toBe(409);
    expect(res.body.details.matches.map((m: { talentId: string }) => m.talentId).sort()).toEqual(
      [t1.id, t2.id].sort(),
    );
  });

  it('(a) merge into T2 with takeFields: T2 gets the application, consent and chosen fields; T1 is untouched', async () => {
    const res = await create({
      ...draft(),
      duplicateDecision: {
        decision: 'MERGE',
        acknowledgedMatchIds: [t1.id, t2.id],
        mergeIntoTalentId: t2.id,
        mergeIntoVersion: t2.version,
        takeFields: ['headline', 'contacts', 'skills'],
      },
    });
    expect(res.status).toBe(201);
    expectContract('createTalent', 201, res.body);
    expect(res.body).toMatchObject({
      id: t2.id,
      version: t2.version + 1,
      fullName: 'Lý Thị Hai', // not taken
      headline: 'Tiêu đề mới',
      consentStatus: 'given',
    });
    expect(res.body.applications).toEqual([
      expect.objectContaining({ statusCode: 'NEW', channelCode: 'REFERRAL' }),
    ]);
    expect(res.body.consents).toHaveLength(2);
    // The draft's email is already on T2: de-duplicated; its phone is added (not primary).
    expect(res.body.contacts.map((c: { value: string }) => c.value)).toEqual([
      e2,
      `+84${p1.slice(1)}`,
    ]);
    expect(res.body.skills).toEqual([expect.objectContaining({ rawText: 'Kỹ năng mới' })]);
    expect(res.body.provenance.headline).toMatchObject({ source: 'merge' });

    const one = await get(t1.id);
    expect(one.version).toBe(t1.version);
    expect(one.applications).toEqual([]);
    expect((await historyOf(t1.id)).map((h) => h.action)).toEqual(['create']);

    const h = await historyOf(t2.id);
    expect(h.filter((x) => x.action === 'merge').map((x) => x.field)).toEqual(
      expect.arrayContaining([null, 'headline', 'contacts[1]', 'skills[0]']),
    );
    expect(h.find((x) => x.action === 'merge' && x.field === null)?.newValue).toEqual({
      takeFields: ['headline', 'contacts', 'skills'],
      applicationsAdded: 1,
    });
    const audit = await pgc.query(
      `SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'talent.merge'`,
      [t2.id],
    );
    expect(audit.rowCount).toBe(1);
    expect(await pgc.query(`SELECT 1 FROM talents WHERE full_name = 'Tên Mới'`)).toMatchObject({
      rowCount: 0,
    });
  });

  it('(b) the mirror image: merge into T1; T2 is untouched', async () => {
    const res = await create({
      ...draft(),
      duplicateDecision: {
        decision: 'MERGE',
        acknowledgedMatchIds: [t2.id, t1.id],
        mergeIntoTalentId: t1.id,
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.id).toBe(t1.id);
    expect(res.body.headline).toBeNull(); // nothing taken
    expect((await get(t2.id)).version).toBe(t2.version);
  });

  it('(c) KEEP_SEPARATE creates a new talent; T1 and T2 stay unchanged', async () => {
    const before = await count();
    const res = await create({
      ...draft(),
      duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: [t1.id, t2.id] },
    });
    expect(res.status).toBe(201);
    expect(await count()).toBe(before + 1);
    expect((await get(t1.id)).version).toBe(t1.version);
    expect((await get(t2.id)).version).toBe(t2.version);
  });

  it.each([
    ['without a target', {}, 'merge_target_missing'],
    [
      'with an unknown talent',
      { mergeIntoTalentId: '00000000-0000-4000-8000-000000000000' },
      'merge_target_not_a_match',
    ],
  ])('(d) MERGE %s -> 400 VALIDATION_FAILED; nothing changes', async (_w, extra, rule) => {
    const before = await count();
    const res = await create({
      ...draft(),
      duplicateDecision: { decision: 'MERGE', acknowledgedMatchIds: [t1.id, t2.id], ...extra },
    });
    expect(res.status).toBe(400);
    expectContract('createTalent', 400, res.body);
    expect(res.body.details.fields).toEqual([
      { path: 'duplicateDecision.mergeIntoTalentId', rule },
    ]);
    expect(await count()).toBe(before);
  });

  it('(d) MERGE into an existing talent that is not a match -> 400 merge_target_not_a_match', async () => {
    const other = await talent('Người Khác', []);
    const res = await create({
      ...draft(),
      duplicateDecision: {
        decision: 'MERGE',
        acknowledgedMatchIds: [t1.id, t2.id],
        mergeIntoTalentId: other.id,
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.details.fields[0].rule).toBe('merge_target_not_a_match');
    expect((await get(other.id)).version).toBe(other.version);
  });

  it.each([
    ['missing T2', (a: string) => [a]],
    ['with an extra id', (a: string, c: string) => [a, c, '00000000-0000-4000-8000-000000000001']],
  ])('(d) acknowledgedMatchIds %s -> 409 DUPLICATE_DECISION_REQUIRED', async (_w, ids) => {
    const res = await create({
      ...draft(),
      duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: ids(t1.id, t2.id) },
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DUPLICATE_DECISION_REQUIRED');
    expect(res.body.details.matches).toHaveLength(2);
  });

  it('(e) T2 was edited after TA looked: stale mergeIntoVersion -> 409 VERSION_CONFLICT; nothing changes', async () => {
    await request(b.server)
      .patch(`/api/v1/talents/${t2.id}`)
      .set({ ...viaWorker, ...me.cookie })
      .send({ version: t2.version, headline: 'Ai đó sửa' });
    const res = await create({
      ...draft(),
      duplicateDecision: {
        decision: 'MERGE',
        acknowledgedMatchIds: [t1.id, t2.id],
        mergeIntoTalentId: t2.id,
        mergeIntoVersion: t2.version,
      },
    });
    expect(res.status).toBe(409);
    expectContract('createTalent', 409, res.body);
    expect(res.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { current: { version: t2.version + 1 } },
    });
    expect((await get(t2.id)).applications).toEqual([]);
  });

  it('(f) a third talent with the same phone appeared: 409 again, with all three', async () => {
    const t3 = await create({
      talent: { fullName: 'Người Thứ Ba', contacts: [{ type: 'phone', value: p1 }] },
      consent: { source: 'form' },
      duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: [t1.id] },
    });
    expect(t3.status).toBe(201);
    const res = await create({
      ...draft(),
      duplicateDecision: {
        decision: 'MERGE',
        acknowledgedMatchIds: [t1.id, t2.id],
        mergeIntoTalentId: t2.id,
      },
    });
    expect(res.status).toBe(409);
    expect(res.body.details.matches.map((m: { talentId: string }) => m.talentId).sort()).toEqual(
      [t1.id, t2.id, t3.body.id].sort(),
    );
  });

  it('takeFields must name TalentInput properties', async () => {
    const res = await create({
      ...draft(),
      duplicateDecision: {
        decision: 'MERGE',
        acknowledgedMatchIds: [t1.id, t2.id],
        mergeIntoTalentId: t2.id,
        takeFields: ['hobbies'],
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.details.fields).toEqual([
      { path: 'duplicateDecision.takeFields[0]', rule: 'unknown_field' },
    ]);
  });

  it('two parallel creates with the same new phone: the second sees the first (advisory lock)', async () => {
    const p = phone();
    const body = {
      talent: { fullName: 'Song Song', contacts: [{ type: 'phone', value: p }] },
      consent: { source: 'form' },
    };
    const [x, y] = await Promise.all([create(body), create(body)]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
  });
});
