// T-049 deleteTalent on real Postgres and the storage stand-in, over HTTP (INT-009): TC-040
// (BE-014 AC1, INT-009.2, INT-009.3): no row and no object keeps the talent's personal data, the
// audit entry holds the ID only, a Recruiter changes nothing (BE-003 AC1), and a storage failure is
// never reported as a deletion. Contract: a CV file another talent also uses is kept.
// The "linked parse items" and CV files come from the real approve / merge operations. All data
// synthetic; every personal value carries a canary token that the scan looks for.
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import {
  ObjectStorage,
  StorageError,
  incomingKey,
  renditionKey,
} from '../storage/object-storage.js';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { seedParseItem, seedUser } from '../testing/parse-item-seed.js';
import { TalentsDeleteService } from './talents-delete.service.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
let pgc: pg.Client;
let b: Booted;
let dir: string;
let storage: ObjectStorage;
type U = Awaited<ReturnType<typeof seedUser>>;
let admin: U;
let recruiter: U;

const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, as: U) =>
  request(b.server)
    [method](`/api/v1${path}`)
    .set({ ...viaWorker, ...as.cookie });
const remove = (id: string, as: U = admin) => api('delete', `/talents/${id}`, as);

function ok(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([op, status, r.errors]).toEqual([op, status, []]);
}

const count = async (from: string, args: unknown[] = []) =>
  (await pgc.query(`SELECT count(*)::int AS n FROM ${from}`, args)).rows[0].n as number;

/** Every public table holding a row whose text form contains one of the needles. */
async function tablesContaining(needles: string[]): Promise<string[]> {
  const tables = await pgc.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  const hits: string[] = [];
  for (const { tablename } of tables.rows as { tablename: string }[]) {
    const n = await count(`"${tablename}" x WHERE to_jsonb(x)::text ILIKE ANY($1::text[])`, [
      needles.map((s) => `%${s}%`),
    ]);
    if (n > 0) hits.push(tablename);
  }
  return hits;
}

interface Person {
  id: string;
  /** Strings that are this person's personal data. */
  canaries: string[];
  name: string;
  email: string;
  phone: string;
  cvFileIds: string[];
  itemIds: string[];
  uploadIds: string[];
  /** Storage keys holding this person's files. */
  keys: string[];
}

/** An upload with its file name, the parse item's CV object and one leftover incoming object. */
async function cvWithUpload(token: string) {
  const item = await seedParseItem(pgc, {
    status: 'PARSED',
    uploadedBy: admin.id,
    draft: { fullName: `Trần Thị ${token}` },
  });
  const up = await pgc.query(
    `INSERT INTO uploads (kind, status, created_by, expires_at, completed_at, parse_item_id)
     VALUES ('document', 'COMPLETED', $1, now() + interval '1 day', now(), $2) RETURNING id`,
    [admin.id, item.id],
  );
  const uploadId = up.rows[0].id as string;
  await pgc.query(
    `INSERT INTO upload_parts (upload_id, index, file_name, mime_type, size_bytes)
     VALUES ($1, 0, $2, 'application/pdf', 18)`,
    [uploadId, `CV ${token}.pdf`],
  );
  await pgc.query(`UPDATE parse_items SET upload_id = $1 WHERE id = $2`, [uploadId, item.id]);
  await pgc.query(`UPDATE cv_files SET original_file_name = $1 WHERE id = $2`, [
    `CV ${token}.pdf`,
    item.cvFileId,
  ]);
  const f = await pgc.query(`SELECT storage_key, sha256 FROM cv_files WHERE id = $1`, [
    item.cvFileId,
  ]);
  const keys = [f.rows[0].storage_key as string, incomingKey(uploadId, 0)];
  for (const k of keys) await storage.put(k, Buffer.from('%PDF-1.4 SYNTHETIC'), 'application/pdf');
  return { item, uploadId, keys, sha256: f.rows[0].sha256 as string };
}

/**
 * A talent with contacts, experiences, two consents, two applications with two CV files (one with
 * a PDF rendition), two parse items and at least five history rows with old/new values.
 */
async function person(): Promise<Person> {
  const token = `Zq${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  const name = `Trần Thị ${token}`;
  const email = `${token.toLowerCase()}@example.test`;
  const subscriber = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const phone = `0912${subscriber}`;
  const talent = {
    fullName: name,
    headline: `Kế toán ${token}`,
    contacts: [
      { type: 'phone', value: phone, isPrimary: true },
      { type: 'email', value: email, isPrimary: true },
    ],
    experiences: [{ company: `Công ty ${token}`, bullets: [`Câu riêng ${token}`] }],
  };

  const first = await cvWithUpload(token);
  const created = await api('post', `/parse-items/${first.item.id}/approve`, admin).send({
    version: first.item.version,
    talent,
    consent: { source: 'email', evidenceNote: `Ghi chú ${token}` },
  });
  expect(created.status).toBe(200);
  const id = created.body.talentId as string;

  const second = await cvWithUpload(token);
  const rendition = renditionKey(second.sha256);
  await storage.put(rendition, Buffer.from('%PDF-1.4 SYNTHETIC'), 'application/pdf');
  await pgc.query(
    `UPDATE cv_files SET rendition_key = $1, rendition_size_bytes = 18 WHERE id = $2`,
    [rendition, second.item.cvFileId],
  );
  const merged = await api('post', `/parse-items/${second.item.id}/approve`, admin).send({
    version: second.item.version,
    talent,
    consent: { source: 'form' },
    duplicateDecision: {
      decision: 'MERGE',
      acknowledgedMatchIds: [id],
      mergeIntoTalentId: id,
    },
  });
  expect(merged.status).toBe(200);

  for (const n of [1, 2, 3]) {
    const current = await api('get', `/talents/${id}`, admin);
    const saved = await api('patch', `/talents/${id}`, admin).send({
      version: current.body.version,
      summary: `Tóm tắt ${n} ${token}`,
    });
    expect(saved.status).toBe(200);
  }

  return {
    id,
    canaries: [token, subscriber],
    name,
    email,
    phone,
    cvFileIds: [first.item.cvFileId, second.item.cvFileId],
    itemIds: [first.item.id, second.item.id],
    uploadIds: [first.uploadId, second.uploadId],
    keys: [...first.keys, ...second.keys, rendition],
  };
}

const present = async (keys: string[]) => {
  const out: string[] = [];
  for (const k of keys) if ((await storage.head(k)) !== null) out.push(k);
  return out;
};

const deletionEntries = async (talentId: string) =>
  (
    await pgc.query(
      `SELECT actor_id, action, entity_type, entity_id, occurred_at, details, request_id
         FROM audit_log WHERE action = 'talent.delete' AND entity_id = $1`,
      [talentId],
    )
  ).rows;

async function expectGone(p: Person): Promise<void> {
  // No table but the append-only audit log may mention the talent; none at all their data.
  expect(await tablesContaining([p.id])).toEqual(['audit_log']);
  expect(await tablesContaining(p.canaries)).toEqual([]);
  expect(await count(`parse_items WHERE id = ANY($1::uuid[])`, [p.itemIds])).toBe(0);
  expect(await count(`uploads WHERE id = ANY($1::uuid[])`, [p.uploadIds])).toBe(0);
  expect(await count(`cv_files WHERE id = ANY($1::uuid[])`, [p.cvFileIds])).toBe(0);
  expect(await present(p.keys)).toEqual([]);
  const entries = await deletionEntries(p.id);
  expect(entries).toEqual([
    {
      actor_id: admin.id,
      action: 'talent.delete',
      entity_type: 'talent',
      entity_id: p.id,
      occurred_at: expect.any(Date),
      details: null,
      request_id: null,
    },
  ]);
}

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-delete-it-'));
  b = await boot({ env: { STORAGE_LOCAL_DIR: dir }, secrets: { databaseUrl: url } });
  storage = b.app.get(ObjectStorage);
  const tag = createHash('sha256').update(randomUUID()).digest('hex').slice(0, 8);
  admin = await seedUser(pgc, `delete.admin.${tag}@example.test`, 'Quản trị Xóa');
  recruiter = await seedUser(pgc, `delete.recruiter.${tag}@example.test`, 'Tuyển dụng Xóa');
  await pgc.query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [admin.id]);
});
afterAll(async () => {
  await b.close();
  const ids = [admin.id, recruiter.id];
  await pgc.query(`DELETE FROM parse_items WHERE uploaded_by = ANY($1::uuid[])`, [ids]);
  await pgc.query(`DELETE FROM uploads WHERE created_by = ANY($1::uuid[])`, [ids]);
  await pgc.query(`DELETE FROM talents WHERE owner_id = ANY($1::uuid[])`, [ids]);
  await pgc.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});

describe('TC-040: permanent delete removes all personal data, files and history values', () => {
  it('a Recruiter gets 403 and nothing changes; anonymous gets 401', async () => {
    const p = await person();
    const before = await tablesContaining([p.id, ...p.canaries]);

    const refused = await remove(p.id, recruiter);
    expect(refused.status).toBe(403);
    ok('deleteTalent', 403, refused.body);
    const anonymous = await request(b.server).delete(`/api/v1/talents/${p.id}`).set(viaWorker);
    expect(anonymous.status).toBe(401);

    expect(await tablesContaining([p.id, ...p.canaries])).toEqual(before);
    expect(await present(p.keys)).toEqual(p.keys);
    expect(await deletionEntries(p.id)).toEqual([]);
  });

  it('204: no row or object keeps their data, one ID-only audit entry; again 404', async () => {
    const p = await person();
    const other = await person();
    // The scan can see what it is meant to see.
    expect(await tablesContaining(p.canaries)).toEqual(
      expect.arrayContaining([
        'consents',
        'cv_files',
        'parse_items',
        'talent_contacts',
        'talent_experiences',
        'talent_history',
        'talents',
        'upload_parts',
      ]),
    );
    expect(
      await count(
        `talent_history WHERE talent_id = $1 AND (old_value IS NOT NULL OR new_value IS NOT NULL)`,
        [p.id],
      ),
    ).toBeGreaterThanOrEqual(5);
    expect(
      await count(`applications WHERE talent_id = $1 AND cv_file_id IS NOT NULL`, [p.id]),
    ).toBe(2);

    const res = await remove(p.id);
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    await expectGone(p);

    for (const q of [p.name, p.phone, p.email]) {
      const found = await api('post', '/talents/search', admin).send({ q });
      expect(found.status).toBe(200);
      expect((found.body.items as { id: string }[]).map((x) => x.id)).not.toContain(p.id);
    }
    expect((await api('get', `/talents/${p.id}`, admin)).status).toBe(404);
    expect((await api('get', `/talents/${p.id}/history`, admin)).status).toBe(404);

    const again = await remove(p.id);
    expect(again.status).toBe(404);
    ok('deleteTalent', 404, again.body);
    expect(await deletionEntries(p.id)).toHaveLength(1);

    // The other talent keeps everything.
    expect(await count(`talents WHERE id = $1`, [other.id])).toBe(1);
    expect(await count(`parse_items WHERE id = ANY($1::uuid[])`, [other.itemIds])).toBe(2);
    expect(await present(other.keys)).toEqual(other.keys);
  });

  it('a storage failure on the 2nd file is 503 and not a deletion; the retry completes', async () => {
    const p = await person();
    const failing = p.keys[2] as string; // the second CV file
    const real = storage.delete.bind(storage);
    storage.delete = async (key: string) => {
      if (key === failing) throw new StorageError('delete', 500, 'InternalError');
      return real(key);
    };
    try {
      const res = await remove(p.id);
      expect(res.status).toBe(503);
      ok('deleteTalent', 503, res.body);
      expect(res.headers['retry-after']).toBe('60');
      expect(res.body.details).toEqual({ retryable: true });
    } finally {
      storage.delete = real;
    }
    // What the surviving talent has lost: the files deleted before the failing one, no row.
    expect(await present([failing])).toEqual([failing]);
    await expectRowsIntact(p);
    expect(b.logs.join('\n')).toContain('talent_delete_storage_failed');

    expect((await remove(p.id)).status).toBe(204);
    await expectGone(p);
  });

  /** The rows of a talent that was not deleted are all still there. */
  async function expectRowsIntact(p: Person): Promise<void> {
    expect(await count(`talents WHERE id = $1`, [p.id])).toBe(1);
    expect(await count(`talent_contacts WHERE talent_id = $1`, [p.id])).toBeGreaterThan(0);
    expect(await count(`parse_items WHERE id = ANY($1::uuid[])`, [p.itemIds])).toBe(2);
    expect(await count(`cv_files WHERE id = ANY($1::uuid[])`, [p.cvFileIds])).toBe(2);
    expect(await count(`uploads WHERE id = ANY($1::uuid[])`, [p.uploadIds])).toBe(2);
    expect(await deletionEntries(p.id)).toEqual([]);
    expect(await count('storage_delete_outbox')).toBe(0);
  }

  // R1-04: every business write in the app waits on the single db_write_marker row. The delete
  // must not hold it while it waits for storage.
  it('other writes go on while storage is being called', async () => {
    const p = await person();
    const other = await person();
    const real = storage.delete.bind(storage);
    const writes: string[] = [];
    storage.delete = async (key: string) => {
      if (writes.length === 0) {
        const c = new pg.Client({ connectionString: url });
        await c.connect();
        try {
          await c.query(`SET lock_timeout = '1s'`);
          await c.query(`UPDATE talents SET headline = headline WHERE id = $1`, [other.id]);
          writes.push('written');
        } catch (e) {
          writes.push((e as Error).message);
        } finally {
          await c.end();
        }
      }
      return real(key);
    };
    try {
      expect((await remove(p.id)).status).toBe(204);
    } finally {
      storage.delete = real;
    }
    expect(writes).toEqual(['written']);
    await expectGone(p);
  });

  it.each([
    // The storage calls share one deadline, shorter than the transaction's limit.
    ['the storage deadline', { storageDeadlineMs: 300, transactionTimeoutMs: 30_000 }],
    // Whatever makes the transaction run out of time, it is a retry, never a 500 (#41).
    ['the transaction limit', { storageDeadlineMs: 30_000, transactionTimeoutMs: 700 }],
  ])(
    'storage slower than %s is 503; the talent survives and the retry completes',
    async (_name, limits) => {
      const p = await person();
      const service = b.app.get(TalentsDeleteService);
      const before = {
        storageDeadlineMs: service.storageDeadlineMs,
        transactionTimeoutMs: service.transactionTimeoutMs,
      };
      Object.assign(service, limits);
      const real = storage.delete.bind(storage);
      storage.delete = async (key: string) => {
        if (key === p.keys[2]) await new Promise((done) => setTimeout(done, 1_500));
        return real(key);
      };
      try {
        const res = await remove(p.id);
        expect(res.status).toBe(503);
        ok('deleteTalent', 503, res.body);
        expect(res.headers['retry-after']).toBe('60');
        expect(res.body.details).toEqual({ retryable: true });
        // The slow call ends after the answer; let it, before looking.
        await new Promise((done) => setTimeout(done, 1_500));
        await expectRowsIntact(p);
      } finally {
        storage.delete = real;
        Object.assign(service, before);
      }
      expect((await remove(p.id)).status).toBe(204);
      await expectGone(p);
    },
    20_000,
  );

  it('a CV file another talent also uses is kept for that talent', async () => {
    const p = await person();
    const other = await person();
    const [shared, own] = p.cvFileIds as [string, string];
    await pgc.query(
      `INSERT INTO applications (talent_id, applied_date, status_code, cv_file_id)
       VALUES ($1, '2026-12-01', 'NEW', $2)`,
      [other.id, shared],
    );
    const sharedKey = p.keys[0] as string;

    expect((await remove(p.id)).status).toBe(204);

    expect(await count(`cv_files WHERE id = $1`, [shared])).toBe(1);
    expect(await present([sharedKey])).toEqual([sharedKey]);
    expect(
      await count(`applications WHERE talent_id = $1 AND cv_file_id = $2`, [other.id, shared]),
    ).toBe(1);
    // The deleted talent's draft of that file goes all the same, and so does the file only they used.
    expect(await count(`parse_items WHERE id = ANY($1::uuid[])`, [p.itemIds])).toBe(0);
    expect(await count(`cv_files WHERE id = $1`, [own])).toBe(0);
    expect(await present(p.keys.filter((k) => k !== sharedKey))).toEqual([]);
  });
});
