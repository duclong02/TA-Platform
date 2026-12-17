// T-039 parse-item reads and CV file links on real Postgres and the storage stand-in over HTTP:
// TC-071 (PARSED and FAILED each in exactly one list, newest first), TC-141 API part (pagesRead /
// totalPages on both shapes, null while PROCESSING), TC-067 at read (5-minute sweep in get and
// list), BE-035 (possible duplicates computed at read), TC-076 (a draft is not talent data),
// TC-049 (link only with a session, works until expiry, no path swap, TTL 5 min, missing file →
// not previewable), contract shapes. All data synthetic.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { Clock, TestClock } from '../clock/clock.js';
import { ObjectStorage, cvKey } from '../storage/object-storage.js';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { buildPdf } from '../testing/pdf.js';
import { sessionCookieFor } from '../testing/sessions.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
const T0 = new Date('2026-12-17T03:00:00Z');
const MIN = 60_000;

let b: Booted;
let pgc: pg.Client;
let clock: TestClock;
let storage: ObjectStorage;
let dir: string;
let me: { id: string; cookie: { Cookie: string } };

function ok(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([op, status, r.errors]).toEqual([op, status, []]);
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => resolve(typeof a === 'object' && a ? a.port : 0));
    });
  });
}

async function item(o: {
  status: string;
  reasons?: string[];
  draft?: unknown;
  pages?: [number, number] | null;
  startedAt?: Date;
  createdAt?: Date;
  store?: boolean;
  mime?: string;
}): Promise<{ id: string; cvFileId: string }> {
  const bytes = buildPdf([{ text: `SYNTHETIC TEST DATA ${randomUUID()}` }]);
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (o.store !== false) await storage.put(cvKey(sha, 'pdf'), bytes, 'application/pdf');
  const f = await pgc.query(
    `INSERT INTO cv_files (sha256, storage_key, mime_type, size_bytes, original_file_name, pages, has_text_layer)
     VALUES ($1, $2, $3, $4, 'cv-mau.pdf', $5, true) RETURNING id`,
    [sha, cvKey(sha, 'pdf'), o.mime ?? 'application/pdf', bytes.length, o.pages?.[0] ?? null],
  );
  const i = await pgc.query(
    `INSERT INTO parse_items (cv_file_id, status, reasons, draft, total_pages, pages_read, processing_started_at, uploaded_by, created_at, finished_at)
     VALUES ($1, $2::parse_status, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      f.rows[0].id,
      o.status,
      o.reasons ?? [],
      o.draft === undefined ? null : JSON.stringify(o.draft),
      o.pages?.[0] ?? null,
      o.pages?.[1] ?? null,
      o.startedAt ?? clock.now(),
      me.id,
      o.createdAt ?? clock.now(),
      o.status === 'PROCESSING' ? null : clock.now(),
    ],
  );
  return { id: i.rows[0].id as string, cvFileId: f.rows[0].id as string };
}

const get = (id: string, cookie = me.cookie) =>
  request(b.server)
    .get(`/api/v1/parse-items/${id}`)
    .set({ ...viaWorker, ...cookie });
const list = (q: string) =>
  request(b.server)
    .get(`/api/v1/parse-items?${q}`)
    .set({ ...viaWorker, ...me.cookie });

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-items-it-'));
  const port = await freePort();
  b = await boot({
    env: {
      ENABLE_TEST_HOOKS: 'true',
      PORT: String(port),
      STORAGE_LOCAL_DIR: dir,
      STORAGE_PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
    },
    secrets: { databaseUrl: url },
  });
  await b.app.listen(port, '127.0.0.1');
  clock = b.app.get(Clock) as TestClock;
  clock.set(T0);
  storage = b.app.get(ObjectStorage);
  await pgc.query(`DELETE FROM parse_items`);
  const u = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ('items.reader@example.test', 'Người Đọc', 'RECRUITER', 'active') RETURNING id`,
  );
  me = {
    id: u.rows[0].id,
    cookie: await sessionCookieFor(pgc, u.rows[0].id, new Date('2027-06-01T00:00:00Z')),
  };
});
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM parse_items; DELETE FROM cv_files;`);
  await pgc.query(`DELETE FROM talents WHERE full_name = 'Người Trùng Đọc'`);
  await pgc.query(`DELETE FROM sessions WHERE user_id = $1`, [me.id]);
  await pgc.query(
    `DELETE FROM users WHERE email IN ('items.reader@example.test', 'items.owner@example.test')`,
  );
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => clock.set(T0));

const DRAFT = {
  fullName: 'Nguyễn Văn Đọc',
  contacts: [{ type: 'phone', value: '+84320009001', isPrimary: true }],
  experiences: [],
};

describe('getParseItem (INT-006.6, INT-007.2)', () => {
  it('a PARSED item: draft, page counts, consent default, cvFile, uploadedBy; contract-valid', async () => {
    const p = await item({ status: 'PARSED', draft: DRAFT, pages: [20, 7] });
    const r = await get(p.id);
    expect(r.status).toBe(200);
    ok('getParseItem', 200, r.body);
    expect(r.body).toMatchObject({
      id: p.id,
      status: 'PARSED',
      draft: DRAFT,
      totalPages: 20,
      pagesRead: 7,
      reasons: [],
      consentDefault: { source: 'job_portal' },
      cvFile: {
        id: p.cvFileId,
        mimeType: 'application/pdf',
        originalFileName: 'cv-mau.pdf',
        pages: 20,
        hasTextLayer: true,
      },
      uploadedBy: { id: me.id, displayName: 'Người Đọc' },
      possibleDuplicates: [],
      talentId: null,
    });
  });

  it('PROCESSING: both page counts null, no draft; FAILED: reasons with VI and EN messages', async () => {
    const a = await get((await item({ status: 'PROCESSING' })).id);
    ok('getParseItem', 200, a.body);
    expect(a.body).toMatchObject({
      status: 'PROCESSING',
      totalPages: null,
      pagesRead: null,
      draft: null,
    });
    const f = await get(
      (
        await item({
          status: 'FAILED',
          reasons: ['NAME_MISSING', 'CONTACT_MISSING'],
          pages: [1, 1],
        })
      ).id,
    );
    ok('getParseItem', 200, f.body);
    expect(f.body.reasons).toEqual([
      {
        code: 'NAME_MISSING',
        message_vi: 'Không tìm thấy họ tên trong CV.',
        message_en: 'No name was found in the CV.',
      },
      {
        code: 'CONTACT_MISSING',
        message_vi: 'Không tìm thấy số điện thoại hoặc email trong CV.',
        message_en: 'No phone number or email was found in the CV.',
      },
    ]);
    expect(f.body.draft).toBeNull();
  });

  it('TC-067 at read: 4:59 still PROCESSING, 5:01 FAILED / PARSER_ERROR', async () => {
    const p = await item({ status: 'PROCESSING' });
    clock.set(new Date(T0.getTime() + 5 * MIN - 1000));
    expect((await get(p.id)).body.status).toBe('PROCESSING');
    clock.set(new Date(T0.getTime() + 5 * MIN + 1000));
    const r = await get(p.id);
    expect(r.body).toMatchObject({
      status: 'FAILED',
      reasons: [{ code: 'PARSER_ERROR' }],
      totalPages: null,
      pagesRead: null,
    });
  });

  it('BE-035: a talent sharing the draft phone is listed at read (also one created after the parse)', async () => {
    const p = await item({
      status: 'PARSED',
      draft: { ...DRAFT, contacts: [{ type: 'phone', value: '+84320009099', isPrimary: true }] },
      pages: [1, 1],
    });
    expect((await get(p.id)).body.possibleDuplicates).toEqual([]);
    const owner = await pgc.query(
      `INSERT INTO users (email, display_name, role, status) VALUES ('items.owner@example.test', 'Chủ', 'RECRUITER', 'active') RETURNING id`,
    );
    const t = await pgc.query(
      `INSERT INTO talents (full_name, owner_id, consent_status) VALUES ('Người Trùng Đọc', $1, 'given') RETURNING id`,
      [owner.rows[0].id],
    );
    await pgc.query(
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value, is_primary) VALUES ($1, 'phone', '0320009099', '+84320009099', true)`,
      [t.rows[0].id],
    );
    const r = await get(p.id);
    ok('getParseItem', 200, r.body);
    expect(r.body.possibleDuplicates).toMatchObject([
      {
        talentId: t.rows[0].id,
        fullName: 'Người Trùng Đọc',
        matchedOn: [{ type: 'phone', value: '+84320009099' }],
      },
    ]);
  });

  it('404 for an unknown id, 400 for a bad one, 401 without a session', async () => {
    expect((await get(randomUUID())).status).toBe(404);
    expect((await get('x')).status).toBe(400);
    expect(
      (await request(b.server).get(`/api/v1/parse-items/${randomUUID()}`).set(viaWorker)).status,
    ).toBe(401);
  });
});

describe('listParseItems (INT-007.1, INT-008.1)', () => {
  it('TC-071: each status lists only its items, newest first, with summaries and page counts; contract-valid', async () => {
    await pgc.query(`DELETE FROM parse_items`);
    const older = await item({
      status: 'PARSED',
      draft: DRAFT,
      pages: [2, 2],
      createdAt: new Date(T0.getTime() - 2 * MIN),
    });
    const newer = await item({
      status: 'PARSED',
      draft: { ...DRAFT, fullName: 'Trần Thị Mới', contacts: [] },
      pages: [20, 7],
    });
    const failed = await item({ status: 'FAILED', reasons: ['FILE_TOO_LONG'], pages: [21, 0] });
    await item({ status: 'APPROVED', pages: [1, 1] });
    await item({ status: 'RESOLVED_MANUALLY', reasons: [], pages: [1, 1] });
    const parsed = await list('status=PARSED');
    expect(parsed.status).toBe(200);
    ok('listParseItems', 200, parsed.body);
    expect(parsed.body).toMatchObject({ page: 1, pageSize: 25, total: 2 });
    expect(parsed.body.items.map((i: { id: string }) => i.id)).toEqual([newer.id, older.id]);
    expect(parsed.body.items[0]).toMatchObject({
      draftFullName: 'Trần Thị Mới',
      pagesRead: 7,
      totalPages: 20,
      hasPossibleDuplicates: false,
    });
    const f = await list('status=FAILED');
    ok('listParseItems', 200, f.body);
    expect(f.body.items.map((i: { id: string }) => i.id)).toEqual([failed.id]);
    expect(f.body.items[0]).toMatchObject({
      draftFullName: null,
      reasons: [{ code: 'FILE_TOO_LONG' }],
      totalPages: 21,
      pagesRead: 0,
    });
  });

  it('the sweep runs before the list: a stuck item moves from PROCESSING to FAILED', async () => {
    const stuck = await item({ status: 'PROCESSING', startedAt: new Date(T0.getTime() - 6 * MIN) });
    const p = await list('status=PROCESSING');
    expect(p.body.items.map((i: { id: string }) => i.id)).not.toContain(stuck.id);
    expect((await list('status=FAILED')).body.items.map((i: { id: string }) => i.id)).toContain(
      stuck.id,
    );
  });

  it('paging, and 400 for a missing/unknown status or a bad page size', async () => {
    const r = await list('status=FAILED&page=1&pageSize=1');
    expect(r.body.items).toHaveLength(1);
    for (const q of ['', 'status=APPROVED', 'status=FAILED&pageSize=101', 'status=FAILED&x=1'])
      expect([q, (await list(q)).status]).toEqual([q, 400]);
  });

  it('TC-076: a draft is not talent data (it never appears in the talent list)', async () => {
    const t = await request(b.server)
      .post('/api/v1/talents/search')
      .set({ ...viaWorker, ...me.cookie, Origin: viaWorker.Origin })
      .send({ q: 'Trần Thị Mới' });
    expect(t.status).toBe(200);
    expect(t.body.items).toEqual([]);
  });
});

describe('getCvFileLink (TC-049, TC-108)', () => {
  const link = (id: string, cookie: { Cookie: string } | Record<string, never> = me.cookie) =>
    request(b.server)
      .get(`/api/v1/cv-files/${id}/link`)
      .set({ ...viaWorker, ...cookie });

  it('401 without a session; with one a 5-minute inline link that works until it expires', async () => {
    const p = await item({ status: 'PARSED', draft: DRAFT, pages: [1, 1] });
    expect((await link(p.cvFileId, {})).status).toBe(401);
    const r = await link(p.cvFileId);
    expect(r.status).toBe(200);
    ok('getCvFileLink', 200, r.body);
    expect(r.body).toMatchObject({
      rendition: 'original',
      mimeType: 'application/pdf',
      previewable: true,
    });
    expect(new Date(r.body.expiresAt).getTime() - T0.getTime()).toBe(300_000);
    const got = await fetch(r.body.url);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-disposition')).toBe('inline');
    expect(
      (await fetch(r.body.url.replace(/cv\/[0-9a-f]{64}/, `cv/${'0'.repeat(64)}`))).status,
    ).toBe(403);
    expect((await fetch(r.body.url.split('?')[0])).status).toBe(403);
    clock.set(new Date(T0.getTime() + 300_001));
    expect((await fetch(r.body.url)).status).toBe(403);
  });

  it('a missing object → previewable false and no URL; an unreadable file is not previewable; DOCX is downloadable only', async () => {
    const gone = await item({ status: 'FAILED', reasons: ['FILE_UNREADABLE'], store: false });
    const a = await link(gone.cvFileId);
    ok('getCvFileLink', 200, a.body);
    expect(a.body).toMatchObject({ url: null, expiresAt: null, previewable: false });
    const bad = await item({ status: 'FAILED', reasons: ['FILE_UNREADABLE'] });
    expect((await link(bad.cvFileId)).body).toMatchObject({
      previewable: false,
      url: expect.any(String),
    });
    const docx = await item({
      status: 'PARSED',
      draft: DRAFT,
      pages: [1, 1],
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect((await link(docx.cvFileId)).body.previewable).toBe(false);
    expect((await link(randomUUID())).status).toBe(404);
  });
});
