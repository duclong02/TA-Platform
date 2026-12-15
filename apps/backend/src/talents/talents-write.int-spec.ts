// T-025 talent writes (real Postgres): createTalent and updateTalent.
// TC-027 (consent on manual create), TC-031 (edit by another recruiter, history per field, no
// duplicate check on edit), TC-032 (owner change), TC-033 (concurrent edits: one wins, 409 with
// updatedBy), TC-024 (consent withdrawal keeps the consent row), TC-023 (forbidden extra fields
// refused), TC-030 (NFC round trip), BE-011 (stored forms). All data is synthetic.
import pg from 'pg';
import request from 'supertest';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { sessionCookieFor } from '../testing/sessions.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
let pgc: pg.Client;
let b: Booted;
const userIds: string[] = [];
const U: Record<string, { id: string; cookie: { Cookie: string } }> = {};

function expectContract(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([status, r.errors]).toEqual([status, []]);
}

async function user(key: string, name: string, status = 'active'): Promise<void> {
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ($1, $2, 'RECRUITER', $3) RETURNING id`,
    [`write.${key}@example.test`, name, status],
  );
  const id = r.rows[0].id as string;
  userIds.push(id);
  U[key] = { id, cookie: await sessionCookieFor(pgc, id) };
}

const create = (body: unknown, as = 'r1') =>
  request(b.server)
    .post('/api/v1/talents')
    .set({ ...viaWorker, ...U[as]?.cookie })
    .send(body as object);
const patch = (id: string, body: unknown, as = 'r2') =>
  request(b.server)
    .patch(`/api/v1/talents/${id}`)
    .set({ ...viaWorker, ...U[as]?.cookie })
    .send(body as object);
const history = async (id: string) =>
  (
    await request(b.server)
      .get(`/api/v1/talents/${id}/history?pageSize=100`)
      .set({ ...viaWorker, ...U.r1?.cookie })
  ).body.items as {
    action: string;
    field: string | null;
    oldValue: unknown;
    newValue: unknown;
    actor: { id: string };
  }[];

let seq = 0;
/** A unique synthetic mobile number in the safe shape (subscriber starts with 000). */
const phone = () => `0900${String(++seq).padStart(6, '0')}`;

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  b = await boot({ secrets: { databaseUrl: url } });
  await user('r1', 'Tuyển Dụng Một');
  await user('r2', 'Tuyển Dụng Hai');
  await user('r3', 'Tuyển Dụng Ba');
  await user('off', 'Đã Nghỉ', 'deactivated');
});
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM talents WHERE owner_id = ANY($1::uuid[])`, [userIds]);
  await pgc.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
  await pgc.end();
});

describe('createTalent without matches (INT-005.1 -> 201)', () => {
  it('stores normalised data, owner = caller, consent given from the job portal by default (TC-027)', async () => {
    const p = phone();
    const res = await create({
      talent: {
        fullName: '  Nguyễn   Văn  Bình ',
        headline: 'Kế toán tổng hợp',
        summary: 'Dòng 1\r\nDòng 2',
        birthDate: '1995-06-01',
        birthDatePrecision: 'month',
        gender: 'male',
        provinceCode: '79',
        sourceChannelCode: 'FACEBOOK',
        contacts: [
          {
            type: 'phone',
            value: `${p.slice(0, 4)} ${p.slice(4, 7)} ${p.slice(7)}`,
            isPrimary: true,
          },
          { type: 'email', value: ' Binh.Nguyen.7@EXAMPLE.test ' },
          { type: 'phone', value: '024 3825 0001' },
        ],
        experiences: [
          {
            company: 'Công ty A',
            startMonth: '2020-01',
            isCurrent: true,
            bullets: ['Lập báo cáo'],
          },
        ],
        educations: [{ level: 'DAI_HOC', school: 'Trường X' }],
        skills: [{ rawText: 'Excel', category: 'tool' }],
        items: [{ kind: 'certificate', name: 'Chứng chỉ A', year: 2021 }],
      },
      consent: { source: 'job_portal' },
      applications: [{ appliedDate: '2026-02-03', channelCode: 'FACEBOOK' }],
    });
    expect(res.status).toBe(201);
    expectContract('createTalent', 201, res.body);
    expect(res.body).toMatchObject({
      fullName: 'Nguyễn Văn Bình',
      summary: 'Dòng 1\nDòng 2',
      ownerId: U.r1?.id,
      owner: { id: U.r1?.id, displayName: 'Tuyển Dụng Một' },
      reviewStatus: 'checked',
      consentStatus: 'given',
      version: 1,
      updatedBy: { id: U.r1?.id },
      contacts: [
        { type: 'phone', value: `+84${p.slice(1)}`, isPrimary: true },
        { type: 'email', value: 'binh.nguyen.7@example.test', isPrimary: false },
        { type: 'phone', value: '024 3825 0001', isPrimary: false },
      ],
      consents: [{ purpose: 'recruitment', source: 'job_portal', withdrawnDate: null }],
      applications: [{ statusCode: 'NEW', channelCode: 'FACEBOOK', appliedDate: '2026-02-03' }],
    });
    expect(res.body.consents[0].grantedDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.provenance.fullName).toMatchObject({ source: 'manual' });
    // NFC in the database, byte for byte (TC-030); the landline has no match key.
    const row = await pgc.query(`SELECT full_name FROM talents WHERE id = $1`, [res.body.id]);
    expect(Buffer.from(row.rows[0].full_name)).toEqual(
      Buffer.from('Nguyễn Văn Bình'.normalize('NFC')),
    );
    const keys = await pgc.query(
      `SELECT value, normalized_value FROM talent_contacts WHERE talent_id = $1 ORDER BY sort_order`,
      [res.body.id],
    );
    expect(keys.rows.map((r) => r.normalized_value)).toEqual([
      `+84${p.slice(1)}`,
      'binh.nguyen.7@example.test',
      null,
    ]);
    expect((await history(res.body.id)).map((h) => h.action)).toEqual(['create']);
    const audit = await pgc.query(
      `SELECT action, details FROM audit_log WHERE entity_id = $1 ORDER BY id`,
      [res.body.id],
    );
    expect(audit.rows).toEqual([
      {
        action: 'talent.create',
        details: { consentSource: 'job_portal', applications: 1, keptSeparateFrom: 0 },
      },
    ]);
  });

  it('records the chosen consent source and date (TC-027)', async () => {
    const res = await create({
      talent: { fullName: 'Lê Thị Cúc' },
      consent: { source: 'email', grantedDate: '2026-03-01', evidenceNote: 'Thư ngày 1/3' },
    });
    expect(res.status).toBe(201);
    expect(res.body.consents).toEqual([
      expect.objectContaining({
        source: 'email',
        grantedDate: '2026-03-01',
        evidenceNote: 'Thư ngày 1/3',
      }),
    ]);
    expect(res.body.applications).toEqual([]);
  });

  it.each([
    [
      { talent: { fullName: 'A', hobbies: 'Đọc sách' }, consent: { source: 'form' } },
      'talent.hobbies',
      'unknown_field',
    ],
    [
      { talent: { fullName: 'A', bankAccount: '1' }, consent: { source: 'form' } },
      'talent.bankAccount',
      'unknown_field',
    ],
    [{ talent: { fullName: '' }, consent: { source: 'form' } }, 'talent.fullName', 'required'],
    [{ talent: { fullName: 'A' } }, 'consent', 'required'],
    [{ talent: { fullName: 'A' }, consent: { source: 'phone_call' } }, 'consent.source', 'enum'],
    [
      {
        talent: { fullName: 'A', contacts: [{ type: 'phone', value: '12345' }] },
        consent: { source: 'form' },
      },
      'talent.contacts[0].value',
      'phone_invalid',
    ],
    [
      {
        talent: { fullName: 'A', contacts: [{ type: 'email', value: 'not-an-email' }] },
        consent: { source: 'form' },
      },
      'talent.contacts[0].value',
      'email_invalid',
    ],
    [
      {
        talent: {
          fullName: 'A',
          contacts: [
            { type: 'phone', value: '0900000001', isPrimary: true },
            { type: 'phone', value: '0900000002', isPrimary: true },
          ],
        },
        consent: { source: 'form' },
      },
      'talent.contacts',
      'primary_phone_multiple',
    ],
    [
      {
        talent: {
          fullName: 'A',
          contacts: [
            { type: 'email', value: 'x@example.test' },
            { type: 'email', value: 'X@example.test' },
          ],
        },
        consent: { source: 'form' },
      },
      'talent.contacts[1].value',
      'duplicate',
    ],
    [
      { talent: { fullName: 'A', provinceCode: '99' }, consent: { source: 'form' } },
      'talent.provinceCode',
      'unknown_code',
    ],
    [
      { talent: { fullName: 'A', sourceChannelCode: 'RADIO' }, consent: { source: 'form' } },
      'talent.sourceChannelCode',
      'unknown_code',
    ],
    [
      { talent: { fullName: 'A', birthDate: '2000-02-30' }, consent: { source: 'form' } },
      'talent.birthDate',
      'date',
    ],
    [
      {
        talent: { fullName: 'A', birthDate: '2000-05-07', birthDatePrecision: 'year' },
        consent: { source: 'form' },
      },
      'talent.birthDate',
      'precision_mismatch',
    ],
    [
      { talent: { fullName: 'A', gender: 'x' }, consent: { source: 'form' } },
      'talent.gender',
      'enum',
    ],
    [
      {
        talent: { fullName: 'A', experiences: [{ company: 'B', startMonth: '2020-13' }] },
        consent: { source: 'form' },
      },
      'talent.experiences[0].startMonth',
      'month',
    ],
    [
      { talent: { fullName: 'A', educations: [{ level: 'PHD' }] }, consent: { source: 'form' } },
      'talent.educations[0].level',
      'enum',
    ],
    [
      {
        talent: { fullName: 'A' },
        consent: { source: 'form' },
        applications: [{ statusCode: 'MAYBE' }],
      },
      'applications[0].statusCode',
      'unknown_code',
    ],
    [
      {
        talent: { fullName: 'A' },
        consent: { source: 'form' },
        applications: [{ positionId: '00000000-0000-4000-8000-000000000000' }],
      },
      'applications[0].positionId',
      'unknown_id',
    ],
    [
      {
        talent: { fullName: 'A', ownerId: '00000000-0000-4000-8000-000000000000' },
        consent: { source: 'form' },
      },
      'talent.ownerId',
      'unknown_user',
    ],
    [
      { talent: { fullName: 'A' }, consent: { source: 'form' }, extra: 1 },
      'extra',
      'unknown_field',
    ],
  ])('400 VALIDATION_FAILED: %j', async (body, path, rule) => {
    const before = Number((await pgc.query(`SELECT count(*) FROM talents`)).rows[0].count);
    const res = await create(body);
    expect(res.status).toBe(400);
    expectContract('createTalent', 400, res.body);
    expect(res.body.details.fields).toContainEqual({ path, rule });
    expect(Number((await pgc.query(`SELECT count(*) FROM talents`)).rows[0].count)).toBe(before);
  });

  it('refuses a deactivated owner and a hidden channel for a new application', async () => {
    const off = await create({
      talent: { fullName: 'A', ownerId: U.off?.id },
      consent: { source: 'form' },
    });
    expect(off.body.details.fields).toEqual([{ path: 'talent.ownerId', rule: 'user_deactivated' }]);
    await pgc.query(
      `UPDATE value_list_items SET hidden = true WHERE kind = 'channel' AND code = 'OTHER'`,
    );
    try {
      const res = await create({
        talent: { fullName: 'A' },
        consent: { source: 'form' },
        applications: [{ channelCode: 'OTHER' }],
      });
      expect(res.body.details.fields).toEqual([
        { path: 'applications[0].channelCode', rule: 'value_hidden' },
      ]);
    } finally {
      await pgc.query(
        `UPDATE value_list_items SET hidden = false WHERE kind = 'channel' AND code = 'OTHER'`,
      );
    }
  });
});

describe('updateTalent (INT-004.3, BE-012)', () => {
  async function fresh(): Promise<{ id: string; version: number; phone: string }> {
    const p = phone();
    const res = await create({
      talent: {
        fullName: 'Phạm Văn Đông',
        headline: 'Thủ kho',
        contacts: [{ type: 'phone', value: p, isPrimary: true }],
      },
      consent: { source: 'job_portal' },
      applications: [{ statusCode: 'NEW' }],
    });
    expect(res.status).toBe(201);
    return { id: res.body.id, version: res.body.version, phone: p };
  }

  it("TC-031: R2 edits R1's talent; one history row per changed field, by R2; the owner stays R1", async () => {
    const t = await fresh();
    const cur = (
      await request(b.server)
        .get(`/api/v1/talents/${t.id}`)
        .set({ ...viaWorker, ...U.r2?.cookie })
    ).body;
    const other = phone();
    const res = await patch(t.id, {
      version: t.version,
      headline: 'Trưởng kho',
      contacts: [...cur.contacts, { type: 'phone', value: other }],
    });
    expect(res.status).toBe(200);
    expectContract('updateTalent', 200, res.body);
    expect(res.body).toMatchObject({
      version: 2,
      headline: 'Trưởng kho',
      ownerId: U.r1?.id,
      updatedBy: { id: U.r2?.id, displayName: 'Tuyển Dụng Hai' },
    });
    expect(res.body.contacts.map((c: { value: string }) => c.value)).toEqual([
      `+84${t.phone.slice(1)}`,
      `+84${other.slice(1)}`,
    ]);
    const h = (await history(t.id)).filter((x) => x.action !== 'create');
    expect(h.map((x) => [x.action, x.field, x.actor.id])).toEqual(
      expect.arrayContaining([
        ['update', 'headline', U.r2?.id],
        ['update', 'contacts[1]', U.r2?.id],
      ]),
    );
    expect(h).toHaveLength(2);
    expect(h.find((x) => x.field === 'headline')).toMatchObject({
      oldValue: 'Thủ kho',
      newValue: 'Trưởng kho',
    });
  });

  it('TC-031: a phone that another talent has is saved on edit, with no duplicate check (Q-053)', async () => {
    const a = await fresh();
    const bT = await fresh();
    const res = await patch(bT.id, {
      version: bT.version,
      contacts: [{ type: 'phone', value: a.phone, isPrimary: true }],
    });
    expect(res.status).toBe(200);
    expect(res.body.contacts[0].value).toBe(`+84${a.phone.slice(1)}`);
  });

  it('TC-032: reassigning the owner is recorded as owner_change R1 -> R3 by R2', async () => {
    const t = await fresh();
    const res = await patch(t.id, { version: t.version, ownerId: U.r3?.id });
    expect(res.status).toBe(200);
    expect(res.body.owner).toEqual({ id: U.r3?.id, displayName: 'Tuyển Dụng Ba' });
    const h = await history(t.id);
    expect(h[0]).toMatchObject({
      action: 'owner_change',
      field: 'ownerId',
      oldValue: { id: U.r1?.id, displayName: 'Tuyển Dụng Một' },
      newValue: { id: U.r3?.id, displayName: 'Tuyển Dụng Ba' },
      actor: { id: U.r2?.id },
    });
  });

  it('TC-033: two saves from the same version, in parallel: exactly one wins; the other is 409 with who/when and changes nothing', async () => {
    const t = await fresh();
    const [x, y] = await Promise.all([
      patch(t.id, { version: t.version, headline: 'Phiên bản X' }, 'r2'),
      patch(t.id, { version: t.version, headline: 'Phiên bản Y' }, 'r3'),
    ]);
    const statuses = [x.status, y.status].sort();
    expect(statuses).toEqual([200, 409]);
    const [won, lost] = x.status === 200 ? [x, y] : [y, x];
    expectContract('updateTalent', 409, lost.body);
    expect(lost.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { current: { version: t.version + 1, updatedBy: { id: won.body.updatedBy.id } } },
    });
    const now = await request(b.server)
      .get(`/api/v1/talents/${t.id}`)
      .set({ ...viaWorker, ...U.r1?.cookie });
    expect(now.body.headline).toBe(won.body.headline);
    expect(now.body.version).toBe(t.version + 1);
  });

  it('TC-024: consent withdrawal sets withdrawn, keeps the consent row with date and note, records history', async () => {
    const t = await fresh();
    const res = await patch(t.id, {
      version: t.version,
      consentWithdrawal: { withdrawnDate: '2026-04-05', note: 'Gọi điện xin rút' },
    });
    expect(res.status).toBe(200);
    expect(res.body.consentStatus).toBe('withdrawn');
    expect(res.body.consents).toEqual([
      expect.objectContaining({ source: 'job_portal', withdrawnDate: '2026-04-05' }),
    ]);
    expect(res.body.consents[0].grantedDate).not.toBeNull();
    const row = await pgc.query(`SELECT withdrawal_note FROM consents WHERE talent_id = $1`, [
      t.id,
    ]);
    expect(row.rows[0].withdrawal_note).toBe('Gọi điện xin rút');
    expect((await history(t.id))[0]).toMatchObject({
      action: 'consent_withdrawal',
      field: 'consentStatus',
      oldValue: 'given',
      newValue: 'withdrawn',
    });
    const again = await patch(t.id, {
      version: res.body.version,
      consentWithdrawal: { withdrawnDate: '2026-04-06' },
    });
    expect(again.status).toBe(400);
    expect(again.body.details.fields).toEqual([
      { path: 'consentWithdrawal', rule: 'already_withdrawn' },
    ]);
  });

  it('edits, adds and removes group items keeping ids; applications keep their id; removing one is recorded', async () => {
    const t = await fresh();
    const cur = (
      await request(b.server)
        .get(`/api/v1/talents/${t.id}`)
        .set({ ...viaWorker, ...U.r1?.cookie })
    ).body;
    const appId = cur.applications[0].id;
    const res = await patch(t.id, {
      version: t.version,
      skills: [
        { rawText: 'Excel', category: 'tool' },
        { rawText: 'Giao tiếp', category: 'soft' },
      ],
      applications: [{ id: appId, statusCode: 'INTERVIEW' }],
    });
    expect(res.status).toBe(200);
    expect(res.body.applications).toEqual([
      expect.objectContaining({ id: appId, statusCode: 'INTERVIEW' }),
    ]);
    const skillIds = res.body.skills.map((s: { id: string }) => s.id);
    const res2 = await patch(t.id, {
      version: res.body.version,
      skills: [{ id: skillIds[1], rawText: 'Giao tiếp tốt', category: 'soft' }],
    });
    expect(res2.status).toBe(200);
    expect(res2.body.skills).toEqual([
      expect.objectContaining({ id: skillIds[1], rawText: 'Giao tiếp tốt' }),
    ]);
    const h = await history(t.id);
    expect(h.map((x) => x.field)).toEqual(
      expect.arrayContaining(['skills[0].rawText', 'skills[0]', 'applications[0].statusCode']),
    );
  });

  it('a save that changes nothing keeps the version and writes no history', async () => {
    const t = await fresh();
    const res = await patch(t.id, { version: t.version, headline: 'Thủ kho' });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(t.version);
    expect((await history(t.id)).map((x) => x.action)).toEqual(['create']);
  });

  it.each([
    [{ headline: 'x' }, 'version', 'required'],
    [{ version: 1 }, 'body', 'min_properties'],
    [{ version: 1, fullName: null }, 'fullName', 'required'],
    [{ version: 1, hobbies: 'x' }, 'hobbies', 'unknown_field'],
    [{ version: 1, ownerId: null }, 'ownerId', 'uuid'],
    [
      {
        version: 1,
        contacts: [
          { id: '00000000-0000-4000-8000-000000000000', type: 'email', value: 'a@example.test' },
        ],
      },
      'contacts[0].id',
      'unknown_id',
    ],
    [
      { version: 1, consentWithdrawal: { note: 'x' } },
      'consentWithdrawal.withdrawnDate',
      'required',
    ],
  ])('400 for %j', async (body, path, rule) => {
    const t = await fresh();
    const res = await patch(t.id, body);
    expect(res.status).toBe(400);
    expectContract('updateTalent', 400, res.body);
    expect(res.body.details.fields).toContainEqual({ path, rule });
  });

  it('404 for an unknown talent; 401 without a session', async () => {
    const res = await patch('00000000-0000-4000-8000-000000000000', { version: 1, headline: 'x' });
    expect(res.status).toBe(404);
    const anon = await request(b.server)
      .patch('/api/v1/talents/00000000-0000-4000-8000-000000000000')
      .set(viaWorker)
      .send({ version: 1, headline: 'x' });
    expect(anon.status).toBe(401);
  });
});
