// T-044 approveParseItem on real Postgres over HTTP (INT-007.4, .4d, .4v): TC-076 (a draft is not
// talent data until approved), TC-077 (talent `checked`, consent, application linked to the CV file
// with defaults, provenance "CV parse, approved by U" with edited fields marked, item APPROVED,
// audit, all in one transaction), TC-078 (second / parallel approval → one talent, 409
// VERSION_CONFLICT with updatedBy), TC-079 (duplicate re-check at approval), TC-080 / TC-135
// (several matches: merge into the one chosen talent, others untouched; keep separate; bad merge
// target 400; acknowledged set ≠ current matches 409; stale merge version 409; a new match 409).
// Responses validate against the contract. All data synthetic.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { seedParseItem, seedUser, syntheticPhone } from '../testing/parse-item-seed.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
let pgc: pg.Client;
let b: Booted;
type U = Awaited<ReturnType<typeof seedUser>>;
let A: U;
let B: U;
let positionId: string;

function ok(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([op, status, r.errors]).toEqual([op, status, []]);
}

const approve = (id: string, body: unknown, as: U = A) =>
  request(b.server)
    .post(`/api/v1/parse-items/${id}/approve`)
    .set({ ...viaWorker, ...as.cookie })
    .send(body as object);
const createTalent = (body: unknown, as: U = B) =>
  request(b.server)
    .post('/api/v1/talents')
    .set({ ...viaWorker, ...as.cookie })
    .send(body as object);
const getTalent = (id: string) =>
  request(b.server)
    .get(`/api/v1/talents/${id}`)
    .set({ ...viaWorker, ...A.cookie });
const getItem = (id: string) =>
  request(b.server)
    .get(`/api/v1/parse-items/${id}`)
    .set({ ...viaWorker, ...A.cookie });

const count = async (sql: string, args: unknown[] = []) =>
  (await pgc.query(`SELECT count(*)::int AS n FROM ${sql}`, args)).rows[0].n as number;
const talentsWithName = (name: string) => count(`talents WHERE full_name = $1`, [name]);
const historyRows = (talentId: string) => count(`talent_history WHERE talent_id = $1`, [talentId]);

/** A draft as the parser leaves it (contacts as typed). */
function draft(name: string, contacts: { type: 'phone' | 'email'; value: string }[]) {
  return {
    fullName: name,
    headline: 'Kế toán viên',
    contacts: contacts.map((c, i) => ({ ...c, isPrimary: i === 0 })),
    experiences: [
      { company: 'Công ty Thử', title: 'Kế toán', startMonth: '2021-01', isCurrent: true },
    ],
  };
}
/** The approval body built from a draft (TA edits on top). */
function body(d: ReturnType<typeof draft>, version: number, over: Record<string, unknown> = {}) {
  return { version, talent: { ...d }, consent: { source: 'email' }, ...over };
}

async function talentOf(
  name: string,
  contacts: { type: 'phone' | 'email'; value: string }[],
  keepSeparateFrom: string[] = [],
) {
  const r = await createTalent({
    talent: { fullName: name, contacts: contacts.map((c, i) => ({ ...c, isPrimary: i === 0 })) },
    consent: { source: 'job_portal' },
    ...(keepSeparateFrom.length > 0
      ? {
          duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: keepSeparateFrom },
        }
      : {}),
  });
  expect(r.status).toBe(201);
  return r.body as { id: string; version: number };
}

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  b = await boot({ secrets: { databaseUrl: url } });
  A = await seedUser(pgc, 'approve.a@example.test', 'Người Duyệt A');
  B = await seedUser(pgc, 'approve.b@example.test', 'Người Duyệt B');
  positionId = (
    await pgc.query(
      `INSERT INTO positions (level_code, department_code, title) VALUES ((SELECT code FROM position_levels ORDER BY sort_order LIMIT 1), NULL, 'Kế toán thử') RETURNING id`,
    )
  ).rows[0].id;
});
afterAll(async () => {
  await b.close();
  const ids = [A.id, B.id];
  await pgc.query(`DELETE FROM parse_items WHERE uploaded_by = ANY($1::uuid[])`, [ids]);
  await pgc.query(`DELETE FROM talents WHERE owner_id = ANY($1::uuid[])`, [ids]);
  await pgc.query(`DELETE FROM positions WHERE id = $1`, [positionId]);
  await pgc.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
  await pgc.end();
});

describe('TC-076: a draft is not talent data until it is approved', () => {
  it('a PARSED draft and a FAILED item create no talent, contact or application rows', async () => {
    const name = 'Nguyễn Thị Chưa Duyệt';
    const rows = async () => [
      await count('talents'),
      await count('talent_contacts'),
      await count('applications'),
    ];
    const before = await rows();
    await seedParseItem(pgc, {
      status: 'PARSED',
      uploadedBy: A.id,
      draft: draft(name, [{ type: 'phone', value: syntheticPhone() }]),
    });
    await seedParseItem(pgc, { status: 'FAILED', uploadedBy: A.id });
    const s = await request(b.server)
      .post('/api/v1/talents/search')
      .set({ ...viaWorker, ...A.cookie })
      .send({ q: name });
    expect(s.body.items).toEqual([]);
    expect(await rows()).toEqual(before);
  });
});

describe('TC-077: approval creates talent, consent and application with provenance (INT-007.4)', () => {
  it('two fields edited, position and channel chosen: talent checked, owner U, application on the CV file; item APPROVED; audit', async () => {
    const d = draft('Trần Văn Duyệt', [{ type: 'phone', value: syntheticPhone() }]);
    // Uploaded 20:00 UTC on 17 Dec = 18 Dec in Vietnam: the applied date is the upload date there.
    const it = await seedParseItem(pgc, {
      status: 'PARSED',
      uploadedBy: B.id,
      draft: d,
      createdAt: new Date('2026-12-17T20:00:00Z'),
    });
    const res = await approve(
      it.id,
      body(d, it.version, {
        talent: { ...d, headline: 'Kế toán trưởng', summary: 'Tóm tắt do TA thêm' },
        application: { positionId, channelCode: 'FACEBOOK' },
      }),
    );
    expect(res.status).toBe(200);
    ok('approveParseItem', 200, res.body);
    expect(res.body).toMatchObject({ parseItemId: it.id, status: 'APPROVED', merged: false });

    const t = (await getTalent(res.body.talentId)).body;
    ok('getTalent', 200, t);
    expect(t).toMatchObject({
      fullName: 'Trần Văn Duyệt',
      headline: 'Kế toán trưởng',
      reviewStatus: 'checked',
      consentStatus: 'given',
      owner: { id: A.id },
    });
    expect(t.consents).toEqual([
      expect.objectContaining({ source: 'email', purpose: 'recruitment' }),
    ]);
    expect(t.applications).toEqual([
      expect.objectContaining({
        position: expect.objectContaining({ id: positionId }),
        channelCode: 'FACEBOOK',
        statusCode: 'NEW',
        appliedDate: '2026-12-18',
        cvFileId: it.cvFileId,
      }),
    ]);
    // Provenance: unedited fields "CV parse, approved by A"; the edited / added ones are manual.
    const by = { id: A.id, displayName: A.name };
    expect(t.provenance.fullName).toMatchObject({
      source: 'cv_parse',
      cvFileId: it.cvFileId,
      approvedBy: by,
    });
    expect(t.provenance.contacts).toMatchObject({ source: 'cv_parse', approvedBy: by });
    expect(t.provenance.experiences).toMatchObject({ source: 'cv_parse', approvedBy: by });
    expect(t.provenance.headline).toMatchObject({ source: 'manual', cvFileId: it.cvFileId });
    expect(t.provenance.summary).toMatchObject({ source: 'manual', cvFileId: it.cvFileId });
    expect(t.provenance.headline.approvedBy).toBeUndefined();

    const item = (await getItem(it.id)).body;
    ok('getParseItem', 200, item);
    expect(item).toMatchObject({
      status: 'APPROVED',
      talentId: res.body.talentId,
      resolvedBy: by,
      version: it.version + 1,
    });
    const listed = await request(b.server)
      .get('/api/v1/parse-items?status=PARSED&pageSize=100')
      .set({ ...viaWorker, ...A.cookie });
    expect(listed.body.items.map((x: { id: string }) => x.id)).not.toContain(it.id);

    const audit = await pgc.query(
      `SELECT actor_id, entity_type, details FROM audit_log WHERE action = 'parse_item.approve' AND entity_id = $1`,
      [it.id],
    );
    expect(audit.rows).toEqual([
      {
        actor_id: A.id,
        entity_type: 'parse_item',
        details: expect.objectContaining({ talentId: res.body.talentId, merged: false }),
      },
    ]);
    const h = await pgc.query(`SELECT action, actor_id FROM talent_history WHERE talent_id = $1`, [
      res.body.talentId,
    ]);
    expect(h.rows).toEqual([{ action: 'approve', actor_id: A.id }]);
  });

  it('without an application: status NEW, applied date = upload date, no position or channel', async () => {
    const d = draft('Lê Thị Mặc Định', [{ type: 'phone', value: syntheticPhone() }]);
    const it = await seedParseItem(pgc, {
      status: 'PARSED',
      uploadedBy: A.id,
      draft: d,
      createdAt: new Date('2026-12-16T03:00:00Z'),
    });
    const res = await approve(it.id, body(d, it.version));
    expect(res.status).toBe(200);
    const t = (await getTalent(res.body.talentId)).body;
    expect(t.applications).toEqual([
      expect.objectContaining({
        position: null,
        channelCode: null,
        statusCode: 'NEW',
        appliedDate: '2026-12-16',
        cvFileId: it.cvFileId,
      }),
    ]);
  });

  it('a failure in the middle (unknown status code) leaves nothing: 400, item still PARSED, no talent', async () => {
    const name = 'Phạm Văn Lỗi Giữa';
    const d = draft(name, [{ type: 'phone', value: syntheticPhone() }]);
    const it = await seedParseItem(pgc, { status: 'PARSED', uploadedBy: A.id, draft: d });
    const res = await approve(
      it.id,
      body(d, it.version, { application: { statusCode: 'KHONG_CO' } }),
    );
    expect(res.status).toBe(400);
    ok('approveParseItem', 400, res.body);
    expect(res.body.details.fields).toEqual([
      { path: 'application.statusCode', rule: 'unknown_code' },
    ]);
    expect(await talentsWithName(name)).toBe(0);
    expect((await getItem(it.id)).body).toMatchObject({ status: 'PARSED', version: it.version });
  });

  it('400 for a bad body (no consent, unknown field), 401 without a session, 404 for an unknown item', async () => {
    const d = draft('Vũ Văn Thân', [{ type: 'phone', value: syntheticPhone() }]);
    const it = await seedParseItem(pgc, { status: 'PARSED', uploadedBy: A.id, draft: d });
    const r1 = await approve(it.id, { version: it.version, talent: d });
    expect(r1.status).toBe(400);
    ok('approveParseItem', 400, r1.body);
    expect(r1.body.details.fields).toEqual([{ path: 'consent', rule: 'required' }]);
    const r2 = await approve(it.id, { ...body(d, it.version), talent: { ...d, hobbies: 'x' } });
    expect(r2.body.details.fields).toEqual([{ path: 'talent.hobbies', rule: 'unknown_field' }]);
    const r3 = await request(b.server)
      .post(`/api/v1/parse-items/${it.id}/approve`)
      .set(viaWorker)
      .send(body(d, it.version));
    expect(r3.status).toBe(401);
    const r4 = await approve(randomUUID(), body(d, 1));
    expect(r4.status).toBe(404);
    ok('approveParseItem', 404, r4.body);
  });

  it('only a PARSED item can be approved: FAILED or PROCESSING → 409 INVALID_STATE', async () => {
    const d = draft('Đỗ Văn Trạng Thái', [{ type: 'phone', value: syntheticPhone() }]);
    for (const status of ['FAILED', 'PROCESSING'] as const) {
      const it = await seedParseItem(pgc, { status, uploadedBy: A.id });
      const r = await approve(it.id, body(d, it.version));
      expect([status, r.status, r.body.code]).toEqual([status, 409, 'INVALID_STATE']);
      ok('approveParseItem', 409, r.body);
    }
  });
});

describe('TC-078: a second approval of the same draft (INT-007.4v)', () => {
  it('sequential: the second gets 409 VERSION_CONFLICT with who approved it; one talent', async () => {
    const name = 'Hoàng Văn Hai Lần';
    const d = draft(name, [{ type: 'phone', value: syntheticPhone() }]);
    const it = await seedParseItem(pgc, { status: 'PARSED', uploadedBy: A.id, draft: d });
    expect((await approve(it.id, body(d, it.version), A)).status).toBe(200);
    const second = await approve(it.id, body(d, it.version), B);
    expect(second.status).toBe(409);
    ok('approveParseItem', 409, second.body);
    expect(second.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: {
        current: {
          version: it.version + 1,
          status: 'APPROVED',
          updatedBy: { id: A.id, displayName: A.name },
        },
      },
    });
    expect(await talentsWithName(name)).toBe(1);
    expect(await count(`applications WHERE cv_file_id = $1`, [it.cvFileId])).toBe(1);
  });

  it('parallel: exactly one 200 and one 409; exactly one talent and one application', async () => {
    const name = 'Ngô Thị Song Song';
    const d = draft(name, [{ type: 'phone', value: syntheticPhone() }]);
    const it = await seedParseItem(pgc, { status: 'PARSED', uploadedBy: A.id, draft: d });
    const rs = await Promise.all([
      approve(it.id, body(d, it.version), A),
      approve(it.id, body(d, it.version), B),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.status === 409)?.body.code).toBe('VERSION_CONFLICT');
    expect(await talentsWithName(name)).toBe(1);
    expect(await count(`applications WHERE cv_file_id = $1`, [it.cvFileId])).toBe(1);
  });

  it('a stale version of a still-PARSED item → 409 VERSION_CONFLICT, nothing created', async () => {
    const name = 'Bùi Văn Cũ';
    const d = draft(name, [{ type: 'phone', value: syntheticPhone() }]);
    const it = await seedParseItem(pgc, { status: 'PARSED', uploadedBy: A.id, draft: d });
    const r = await approve(it.id, body(d, it.version + 3));
    expect([r.status, r.body.code]).toEqual([409, 'VERSION_CONFLICT']);
    expect(r.body.details.current).toMatchObject({ version: it.version, status: 'PARSED' });
    expect(await talentsWithName(name)).toBe(0);
  });
});

describe('TC-079: the duplicate check runs again at approval (BE-035 AC3, INT-007.4d)', () => {
  it('a talent created after parsing → 409 DUPLICATE_DECISION_REQUIRED listing it, nothing created; then KEEP_SEPARATE succeeds', async () => {
    const p = syntheticPhone();
    const name = 'Đặng Văn Mới Trùng';
    const d = draft(name, [{ type: 'phone', value: p }]);
    const it = await seedParseItem(pgc, { status: 'PARSED', uploadedBy: A.id, draft: d });
    expect((await getItem(it.id)).body.possibleDuplicates).toEqual([]);
    const other = await talentOf('Người Khác Tạo', [{ type: 'phone', value: p }]);

    const r = await approve(it.id, body(d, it.version));
    expect(r.status).toBe(409);
    ok('approveParseItem', 409, r.body);
    expect(r.body.code).toBe('DUPLICATE_DECISION_REQUIRED');
    expect(r.body.details.matches.map((m: { talentId: string }) => m.talentId)).toEqual([other.id]);
    expect(await talentsWithName(name)).toBe(0);
    expect((await getItem(it.id)).body.status).toBe('PARSED');

    const again = await approve(
      it.id,
      body(d, it.version, {
        duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: [other.id] },
      }),
    );
    expect(again.status).toBe(200);
    expect(again.body.merged).toBe(false);
    expect(await talentsWithName(name)).toBe(1);
  });
});

describe('TC-080 / TC-135: several matches; merge into the one talent TA picks', () => {
  async function setup() {
    const p1 = syntheticPhone();
    const e2 = `tc135.${randomUUID().slice(0, 8)}@example.test`;
    const t1 = await talentOf('Lý Văn Một', [{ type: 'phone', value: p1 }]);
    const t2 = await talentOf('Mai Thị Hai', [{ type: 'email', value: e2 }]);
    const d = draft('Lý Văn Nháp', [
      { type: 'phone', value: p1 },
      { type: 'email', value: e2 },
    ]);
    const it = await seedParseItem(pgc, { status: 'PARSED', uploadedBy: A.id, draft: d });
    const listed = (await getItem(it.id)).body.possibleDuplicates.map(
      (m: { talentId: string }) => m.talentId,
    );
    expect(listed.sort()).toEqual([t1.id, t2.id].sort());
    return { t1, t2, d, it };
  }
  const snapshot = async (id: string) => {
    const t = (await getTalent(id)).body;
    return {
      version: t.version,
      applications: t.applications.length,
      history: await historyRows(id),
    };
  };

  it('(a) merge into T2 taking the headline: T2 gets the application, CV and headline, keeps its name; T1 untouched', async () => {
    const { t1, t2, d, it } = await setup();
    const t1Before = await snapshot(t1.id);
    const t2Before = (await getTalent(t2.id)).body;
    const r = await approve(
      it.id,
      body(d, it.version, {
        duplicateDecision: {
          decision: 'MERGE',
          acknowledgedMatchIds: [t1.id, t2.id],
          mergeIntoTalentId: t2.id,
          mergeIntoVersion: t2Before.version,
          takeFields: ['headline'],
        },
      }),
    );
    expect(r.status).toBe(200);
    ok('approveParseItem', 200, r.body);
    expect(r.body).toMatchObject({ talentId: t2.id, merged: true, status: 'APPROVED' });
    const t2After = (await getTalent(t2.id)).body;
    expect(t2After).toMatchObject({ fullName: 'Mai Thị Hai', headline: 'Kế toán viên' });
    expect(t2After.applications).toHaveLength(t2Before.applications.length + 1);
    expect(t2After.applications).toContainEqual(expect.objectContaining({ cvFileId: it.cvFileId }));
    expect(t2After.provenance.headline).toMatchObject({ source: 'merge', cvFileId: it.cvFileId });
    expect(await snapshot(t1.id)).toEqual(t1Before);
    const h = await pgc.query(
      `SELECT field, new_value FROM talent_history WHERE talent_id = $1 AND action = 'merge' ORDER BY seq`,
      [t2.id],
    );
    expect(h.rows[0]).toMatchObject({
      field: null,
      new_value: { takeFields: ['headline'], applicationsAdded: 1 },
    });
    expect((await getItem(it.id)).body).toMatchObject({ status: 'APPROVED', talentId: t2.id });
    expect(await count(`audit_log WHERE action = 'talent.merge' AND entity_id = $1`, [t2.id])).toBe(
      1,
    );
  });

  it('(b) the mirror image: merge into T1, T2 untouched', async () => {
    const { t1, t2, d, it } = await setup();
    const t2Before = await snapshot(t2.id);
    const r = await approve(
      it.id,
      body(d, it.version, {
        duplicateDecision: {
          decision: 'MERGE',
          acknowledgedMatchIds: [t2.id, t1.id],
          mergeIntoTalentId: t1.id,
          takeFields: [],
        },
      }),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ talentId: t1.id, merged: true });
    expect(await snapshot(t2.id)).toEqual(t2Before);
  });

  it('(c) KEEP_SEPARATE creates a new talent; T1 and T2 unchanged', async () => {
    const { t1, t2, d, it } = await setup();
    const before = [await snapshot(t1.id), await snapshot(t2.id)];
    const r = await approve(
      it.id,
      body(d, it.version, {
        duplicateDecision: { decision: 'KEEP_SEPARATE', acknowledgedMatchIds: [t1.id, t2.id] },
      }),
    );
    expect(r.status).toBe(200);
    expect(r.body.merged).toBe(false);
    expect([t1.id, t2.id]).not.toContain(r.body.talentId);
    expect([await snapshot(t1.id), await snapshot(t2.id)]).toEqual(before);
  });

  it('(d) bad merge target → 400 VALIDATION_FAILED; acknowledged set ≠ matches → 409; nothing changes', async () => {
    const { t1, t2, d, it } = await setup();
    const before = [await snapshot(t1.id), await snapshot(t2.id)];
    const merge = (dd: Record<string, unknown>) =>
      approve(
        it.id,
        body(d, it.version, { duplicateDecision: { decision: 'MERGE', takeFields: [], ...dd } }),
      );

    const missing = await merge({ acknowledgedMatchIds: [t1.id, t2.id] });
    expect(missing.status).toBe(400);
    ok('approveParseItem', 400, missing.body);
    expect(missing.body.details.fields).toEqual([
      { path: 'duplicateDecision.mergeIntoTalentId', rule: 'merge_target_missing' },
    ]);
    const outsider = await talentOf('Người Ngoài', [{ type: 'phone', value: syntheticPhone() }]);
    for (const target of [randomUUID(), outsider.id]) {
      const bad = await merge({ acknowledgedMatchIds: [t1.id, t2.id], mergeIntoTalentId: target });
      expect(bad.status).toBe(400);
      expect(bad.body.details.fields).toEqual([
        { path: 'duplicateDecision.mergeIntoTalentId', rule: 'merge_target_not_a_match' },
      ]);
    }
    for (const ack of [[t1.id], [t1.id, t2.id, randomUUID()]]) {
      const r = await merge({ acknowledgedMatchIds: ack, mergeIntoTalentId: t1.id });
      expect([r.status, r.body.code]).toEqual([409, 'DUPLICATE_DECISION_REQUIRED']);
    }
    expect([await snapshot(t1.id), await snapshot(t2.id)]).toEqual(before);
    expect((await getItem(it.id)).body).toMatchObject({ status: 'PARSED', version: it.version });
  });

  it('(e) T2 edited by someone else after the draft was opened → 409 VERSION_CONFLICT, nothing changes', async () => {
    const { t1, t2, d, it } = await setup();
    const seen = (await getTalent(t2.id)).body.version;
    const edit = await request(b.server)
      .patch(`/api/v1/talents/${t2.id}`)
      .set({ ...viaWorker, ...B.cookie })
      .send({ version: seen, headline: 'Sửa bởi B' });
    expect(edit.status).toBe(200);
    const before = await snapshot(t2.id);
    const r = await approve(
      it.id,
      body(d, it.version, {
        duplicateDecision: {
          decision: 'MERGE',
          acknowledgedMatchIds: [t1.id, t2.id],
          mergeIntoTalentId: t2.id,
          mergeIntoVersion: seen,
          takeFields: ['headline'],
        },
      }),
    );
    expect([r.status, r.body.code]).toEqual([409, 'VERSION_CONFLICT']);
    expect(r.body.details.current.updatedBy).toEqual({ id: B.id, displayName: B.name });
    expect(await snapshot(t2.id)).toEqual(before);
    expect((await getItem(it.id)).body.status).toBe('PARSED');
  });

  it('(f) a third talent with the same phone appears after parsing → 409 DUPLICATE_DECISION_REQUIRED with all three', async () => {
    const { t1, t2, d, it } = await setup();
    const p1 = d.contacts[0]?.value as string;
    const t3 = await talentOf('Người Thứ Ba', [{ type: 'phone', value: p1 }], [t1.id]);
    const r = await approve(
      it.id,
      body(d, it.version, {
        duplicateDecision: {
          decision: 'MERGE',
          acknowledgedMatchIds: [t1.id, t2.id],
          mergeIntoTalentId: t1.id,
          takeFields: [],
        },
      }),
    );
    expect([r.status, r.body.code]).toEqual([409, 'DUPLICATE_DECISION_REQUIRED']);
    expect(r.body.details.matches.map((m: { talentId: string }) => m.talentId).sort()).toEqual(
      [t1.id, t2.id, t3.id].sort(),
    );
  });
});
