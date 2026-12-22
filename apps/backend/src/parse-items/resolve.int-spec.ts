// T-045 resolveParseItemManually on real Postgres over HTTP (INT-008.3, .3d, .3v): TC-081 (FAILED
// item → talent + application on the CV file, item RESOLVED_MANUALLY and out of the FAILED list;
// a matching phone → 409 DUPLICATE_DECISION_REQUIRED, then success with a decision; a second
// resolver → 409 VERSION_CONFLICT with updatedBy and nothing created; no discard / retry / replace
// operation, Q-038), TC-135 resolve part (bad merge target 400, merge into the chosen match only),
// only FAILED items (Q-020). Responses validate against the contract. All data synthetic.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

function ok(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([op, status, r.errors]).toEqual([op, status, []]);
}

const resolve = (id: string, body: unknown, as: U = A) =>
  request(b.server)
    .post(`/api/v1/parse-items/${id}/resolve-manually`)
    .set({ ...viaWorker, ...as.cookie })
    .send(body as object);
const getItem = (id: string) =>
  request(b.server)
    .get(`/api/v1/parse-items/${id}`)
    .set({ ...viaWorker, ...A.cookie });
const getTalent = (id: string) =>
  request(b.server)
    .get(`/api/v1/talents/${id}`)
    .set({ ...viaWorker, ...A.cookie });
const failedIds = async () =>
  (
    await request(b.server)
      .get('/api/v1/parse-items?status=FAILED&pageSize=100')
      .set({ ...viaWorker, ...A.cookie })
  ).body.items.map((x: { id: string }) => x.id) as string[];
const talentsWithName = async (name: string) =>
  (await pgc.query(`SELECT count(*)::int AS n FROM talents WHERE full_name = $1`, [name])).rows[0]
    .n as number;

function entry(name: string, phone: string, version: number, over: Record<string, unknown> = {}) {
  return {
    version,
    talent: { fullName: name, contacts: [{ type: 'phone', value: phone, isPrimary: true }] },
    consent: { source: 'form' },
    ...over,
  };
}

async function talentOf(name: string, contacts: { type: 'phone' | 'email'; value: string }[]) {
  const r = await request(b.server)
    .post('/api/v1/talents')
    .set({ ...viaWorker, ...B.cookie })
    .send({
      talent: { fullName: name, contacts: contacts.map((c, i) => ({ ...c, isPrimary: i === 0 })) },
      consent: { source: 'job_portal' },
    });
  expect(r.status).toBe(201);
  return r.body as { id: string; version: number };
}

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  b = await boot({ secrets: { databaseUrl: url } });
  A = await seedUser(pgc, 'resolve.a@example.test', 'Người Xử Lý A');
  B = await seedUser(pgc, 'resolve.b@example.test', 'Người Xử Lý B');
});
afterAll(async () => {
  await b.close();
  const ids = [A.id, B.id];
  await pgc.query(`DELETE FROM parse_items WHERE uploaded_by = ANY($1::uuid[])`, [ids]);
  await pgc.query(`DELETE FROM talents WHERE owner_id = ANY($1::uuid[])`, [ids]);
  await pgc.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
  await pgc.end();
});

describe('TC-081: manual resolution of a FAILED item (INT-008.3)', () => {
  it('AC1: talent and application created, item RESOLVED_MANUALLY and no longer in the FAILED list', async () => {
    const name = 'Trịnh Văn Nhập Tay';
    const it = await seedParseItem(pgc, {
      status: 'FAILED',
      reasons: ['FILE_UNREADABLE'],
      uploadedBy: B.id,
      createdAt: new Date('2026-12-15T18:30:00Z'),
    });
    expect(await failedIds()).toContain(it.id);
    const r = await resolve(it.id, entry(name, syntheticPhone(), it.version));
    expect(r.status).toBe(200);
    ok('resolveParseItemManually', 200, r.body);
    expect(r.body).toMatchObject({
      parseItemId: it.id,
      status: 'RESOLVED_MANUALLY',
      merged: false,
    });

    const t = (await getTalent(r.body.talentId)).body;
    ok('getTalent', 200, t);
    expect(t).toMatchObject({
      fullName: name,
      reviewStatus: 'checked',
      consentStatus: 'given',
      owner: { id: A.id },
    });
    expect(t.consents).toEqual([expect.objectContaining({ source: 'form' })]);
    expect(t.applications).toEqual([
      expect.objectContaining({
        statusCode: 'NEW',
        appliedDate: '2026-12-16',
        cvFileId: it.cvFileId,
      }),
    ]);
    expect(t.provenance.fullName).toMatchObject({ source: 'manual', cvFileId: it.cvFileId });
    expect(t.provenance.fullName.approvedBy).toBeUndefined();

    const item = (await getItem(it.id)).body;
    ok('getParseItem', 200, item);
    expect(item).toMatchObject({
      status: 'RESOLVED_MANUALLY',
      talentId: r.body.talentId,
      resolvedBy: { id: A.id, displayName: A.name },
      // The file reference stays on the item.
      cvFile: { id: it.cvFileId },
    });
    expect(await failedIds()).not.toContain(it.id);
    const h = await pgc.query(`SELECT action FROM talent_history WHERE talent_id = $1`, [
      r.body.talentId,
    ]);
    expect(h.rows).toEqual([{ action: 'resolve_manually' }]);
    const audit = await pgc.query(
      `SELECT actor_id, details FROM audit_log WHERE action = 'parse_item.resolve_manually' AND entity_id = $1`,
      [it.id],
    );
    expect(audit.rows).toEqual([
      { actor_id: A.id, details: expect.objectContaining({ reasons: ['FILE_UNREADABLE'] }) },
    ]);
  });

  it('AC3: the entered phone matches an existing talent → 409 DUPLICATE_DECISION_REQUIRED, then success after a decision', async () => {
    const p = syntheticPhone();
    const existing = await talentOf('Người Đã Có', [{ type: 'phone', value: p }]);
    const it = await seedParseItem(pgc, { status: 'FAILED', uploadedBy: A.id });
    const name = 'Người Nhập Trùng';
    const r = await resolve(it.id, entry(name, p, it.version));
    expect(r.status).toBe(409);
    ok('resolveParseItemManually', 409, r.body);
    expect(r.body.code).toBe('DUPLICATE_DECISION_REQUIRED');
    expect(r.body.details.matches.map((m: { talentId: string }) => m.talentId)).toEqual([
      existing.id,
    ]);
    expect(await talentsWithName(name)).toBe(0);
    expect((await getItem(it.id)).body.status).toBe('FAILED');

    const merged = await resolve(
      it.id,
      entry(name, p, it.version, {
        duplicateDecision: {
          decision: 'MERGE',
          acknowledgedMatchIds: [existing.id],
          mergeIntoTalentId: existing.id,
          takeFields: [],
        },
      }),
    );
    expect(merged.status).toBe(200);
    expect(merged.body).toMatchObject({ talentId: existing.id, merged: true });
    expect(await talentsWithName(name)).toBe(0);
    expect((await getTalent(existing.id)).body.applications).toContainEqual(
      expect.objectContaining({ cvFileId: it.cvFileId }),
    );
  });

  it('AC4: resolved by someone else first → 409 VERSION_CONFLICT with updatedBy; nothing is created', async () => {
    const it = await seedParseItem(pgc, { status: 'FAILED', uploadedBy: A.id });
    const first = await resolve(it.id, entry('Người Xử Lý Trước', syntheticPhone(), it.version), B);
    expect(first.status).toBe(200);
    const name = 'Người Xử Lý Sau';
    const second = await resolve(it.id, entry(name, syntheticPhone(), it.version), A);
    expect(second.status).toBe(409);
    ok('resolveParseItemManually', 409, second.body);
    expect(second.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: {
        current: { status: 'RESOLVED_MANUALLY', updatedBy: { id: B.id, displayName: B.name } },
      },
    });
    expect(await talentsWithName(name)).toBe(0);
  });

  it('parallel resolutions: one 200 and one 409; one talent, one application on the file', async () => {
    const it = await seedParseItem(pgc, { status: 'FAILED', uploadedBy: A.id });
    const name = 'Người Song Song Tay';
    const rs = await Promise.all([
      resolve(it.id, entry(name, syntheticPhone(), it.version), A),
      resolve(it.id, entry(name, syntheticPhone(), it.version), B),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await talentsWithName(name)).toBe(1);
    const apps = await pgc.query(
      `SELECT count(*)::int AS n FROM applications WHERE cv_file_id = $1`,
      [it.cvFileId],
    );
    expect(apps.rows[0].n).toBe(1);
  });

  it('only FAILED items (Q-020): PARSED or PROCESSING → 409 INVALID_STATE; unknown → 404', async () => {
    for (const status of ['PARSED', 'PROCESSING'] as const) {
      const it = await seedParseItem(pgc, { status, uploadedBy: A.id, draft: { fullName: 'X Y' } });
      const r = await resolve(it.id, entry('Người Sai Trạng Thái', syntheticPhone(), it.version));
      expect([status, r.status, r.body.code]).toEqual([status, 409, 'INVALID_STATE']);
    }
    const r = await resolve(randomUUID(), entry('Không Có', syntheticPhone(), 1));
    expect(r.status).toBe(404);
    ok('resolveParseItemManually', 404, r.body);
  });

  it('Q-038: no operation discards, retries or replaces a parse item (contract and routes)', async () => {
    const yaml = readFileSync(
      new URL('../../../../contracts/openapi.yaml', import.meta.url),
      'utf8',
    );
    const paths = [...yaml.matchAll(/^ {2}(\/parse-items[^:]*):/gm)].map((m) => m[1]);
    expect(paths.sort()).toEqual(
      [
        '/parse-items',
        '/parse-items/{parseItemId}',
        '/parse-items/{parseItemId}/approve',
        '/parse-items/{parseItemId}/resolve-manually',
      ].sort(),
    );
    const it = await seedParseItem(pgc, { status: 'FAILED', uploadedBy: A.id });
    for (const [m, path] of [
      ['post', 'retry'],
      ['post', 'discard'],
      ['delete', ''],
      ['put', ''],
    ] as const) {
      const r = await request(b.server)
        [m](`/api/v1/parse-items/${it.id}${path ? `/${path}` : ''}`)
        .set({ ...viaWorker, ...A.cookie });
      expect([m, path, r.status]).toEqual([m, path, 404]);
    }
  });
});

describe('TC-135 resolve part: bad merge target and the one chosen match', () => {
  it('MERGE without a target or with a non-match → 400 VALIDATION_FAILED; merging into T1 leaves T2 untouched', async () => {
    const p1 = syntheticPhone();
    const e2 = `tc135r.${randomUUID().slice(0, 8)}@example.test`;
    const t1 = await talentOf('Hà Văn Một', [{ type: 'phone', value: p1 }]);
    const t2 = await talentOf('Hà Thị Hai', [{ type: 'email', value: e2 }]);
    const it = await seedParseItem(pgc, { status: 'FAILED', uploadedBy: A.id });
    const withBoth = (dd: Record<string, unknown>) =>
      resolve(it.id, {
        version: it.version,
        talent: {
          fullName: 'Hà Nhập Tay',
          contacts: [
            { type: 'phone', value: p1, isPrimary: true },
            { type: 'email', value: e2, isPrimary: true },
          ],
        },
        consent: { source: 'other' },
        duplicateDecision: {
          decision: 'MERGE',
          acknowledgedMatchIds: [t1.id, t2.id],
          takeFields: [],
          ...dd,
        },
      });
    const missing = await withBoth({});
    expect(missing.status).toBe(400);
    ok('resolveParseItemManually', 400, missing.body);
    expect(missing.body.details.fields).toEqual([
      { path: 'duplicateDecision.mergeIntoTalentId', rule: 'merge_target_missing' },
    ]);
    const bad = await withBoth({ mergeIntoTalentId: randomUUID() });
    expect(bad.body.details.fields).toEqual([
      { path: 'duplicateDecision.mergeIntoTalentId', rule: 'merge_target_not_a_match' },
    ]);
    const t2Before = (await getTalent(t2.id)).body;
    const good = await withBoth({ mergeIntoTalentId: t1.id });
    expect(good.status).toBe(200);
    expect(good.body).toMatchObject({ talentId: t1.id, merged: true, status: 'RESOLVED_MANUALLY' });
    const t2After = (await getTalent(t2.id)).body;
    expect([t2After.version, t2After.applications.length]).toEqual([
      t2Before.version,
      t2Before.applications.length,
    ]);
  });
});
