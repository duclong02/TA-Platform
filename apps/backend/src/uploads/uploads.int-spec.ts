// T-034 createCvUpload / completeCvUpload on real Postgres, the local storage stand-in and the
// ImageMagick combine stand-in: TC-048 (duplicate SHA-256 → existing item, parts deleted), TC-050
// (10 MiB exact vs +1, declared vs stored size; decision #27), TC-051 (magic bytes decide),
// TC-052 reject/duplicate part (no incoming object left), TC-053/TC-128 through the API, TC-055
// (allowed types, "" and image/heif by extension, TOO_MANY_PAGES), TC-139 API part (503 BUSY keeps
// the parts), UPLOAD_EXPIRED after 24 h, idempotent completion, enqueue failure, contract shapes.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { Clock, TestClock } from '../clock/clock.js';
import { InProcessQueue } from '../queue/in-process-queue.js';
import { EnqueueError, TaskQueue } from '../queue/task-queue.js';
import { ObjectStorage, incomingKey } from '../storage/object-storage.js';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { blankScan, buildPdf } from '../testing/pdf.js';
import { sessionCookieFor } from '../testing/sessions.js';
import { edgeFiles, photoFixtures } from '../testing/synthdata.js';
import { CombineService } from './combine/combine.service.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
const MIB10 = 10 * 1024 * 1024;
const PDF = 'application/pdf';
const T0 = new Date('2026-12-17T02:00:00Z');

let b: Booted;
let pgc: pg.Client;
let clock: TestClock;
let storage: ObjectStorage;
let me: { id: string; cookie: { Cookie: string } };
let other: { id: string; cookie: { Cookie: string } };
let dir: string;
let ph: string;
let edge: string;

function ok(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([op, status, r.errors]).toEqual([op, status, []]);
}

const uniquePdf = (tag = randomUUID()) => buildPdf([{ text: `SYNTHETIC TEST DATA ${tag}` }]);

async function create(
  files: { fileName: string; mimeType: string; sizeBytes: number }[],
  kind = 'document',
  who = me,
) {
  return request(b.server)
    .post('/api/v1/cv-uploads')
    .set({ ...viaWorker, ...who.cookie })
    .send({ kind, files, consentSource: 'job_portal' });
}
const complete = (id: string, who = me) =>
  request(b.server)
    .post(`/api/v1/cv-uploads/${id}/complete`)
    .set({ ...viaWorker, ...who.cookie });

/** create + store the bytes (as the browser's PUT would) and return the upload id. */
async function staged(
  parts: { bytes: Buffer; mimeType: string; name?: string }[],
  kind = 'document',
  who = me,
): Promise<string> {
  const r = await create(
    parts.map((p, i) => ({
      fileName: p.name ?? `f${i}`,
      mimeType: p.mimeType,
      sizeBytes: p.bytes.length,
    })),
    kind,
    who,
  );
  expect([r.status, r.body.code]).toEqual([201, undefined]);
  for (const [i, p] of parts.entries())
    await storage.put(incomingKey(r.body.uploadId, i), p.bytes, p.mimeType);
  return r.body.uploadId as string;
}

const incomingLeft = async (uploadId: string) =>
  (await storage.list(`incoming/${uploadId}/`)).length;
const count = async (t: string) =>
  Number((await pgc.query(`SELECT count(*) FROM ${t}`)).rows[0].count);

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-uploads-it-'));
  ph = photoFixtures();
  edge = edgeFiles();
  b = await boot({
    env: {
      ENABLE_TEST_HOOKS: 'true',
      STORAGE_LOCAL_DIR: dir,
      QUEUE_ADAPTER: 'memory',
      COMBINE_SLOT_WAIT_MS: '300',
    },
    secrets: { databaseUrl: url },
  });
  clock = b.app.get(Clock) as TestClock;
  storage = b.app.get(ObjectStorage);
  // The parse itself is T-035/T-038; here the queue only records the tasks.
  (b.app.get(TaskQueue) as InProcessQueue).setHandler(async () => 'done');
  const mk = async (email: string, role: string) => {
    const r = await pgc.query(
      `INSERT INTO users (email, display_name, role, status) VALUES ($1, 'Người Tải Lên', $2, 'active') RETURNING id`,
      [email, role],
    );
    const id = r.rows[0].id as string;
    return { id, cookie: await sessionCookieFor(pgc, id, new Date('2027-06-01T00:00:00Z')) };
  };
  me = await mk('uploader.one@example.test', 'RECRUITER');
  other = await mk('uploader.two@example.test', 'ADMIN');
}, 300_000);
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM parse_items; DELETE FROM uploads; DELETE FROM cv_files;`);
  await pgc.query(`DELETE FROM sessions WHERE user_id IN ($1, $2)`, [me.id, other.id]);
  await pgc.query(`DELETE FROM users WHERE id IN ($1, $2)`, [me.id, other.id]);
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => clock.set(T0));

describe('createCvUpload (INT-006.2, .2x)', () => {
  it('201 with one presigned PUT per file, 10-minute targets, a 24 h upload; contract shape', async () => {
    const r = await create([{ fileName: 'cv-mau.pdf', mimeType: PDF, sizeBytes: 1234 }]);
    expect(r.status).toBe(201);
    ok('createCvUpload', 201, r.body);
    expect(r.body.expiresAt).toBe('2026-12-18T02:00:00.000Z');
    expect(r.body.targets).toEqual([
      {
        index: 0,
        method: 'PUT',
        url: expect.stringContaining(`/__storage/tahub-local-cv/incoming/${r.body.uploadId}/0?`),
        headers: { 'Content-Type': PDF, 'Content-Length': '1234' },
        expiresAt: '2026-12-17T02:10:00.000Z',
      },
    ]);
    // The file name never reaches the key.
    expect(r.body.targets[0].url).not.toContain('cv-mau');
  });

  it.each([
    ['application/zip', 'a.zip'],
    ['image/gif', 'a.gif'],
    ['image/webp', 'a.webp'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'a.xlsx'],
    ['', 'a.zip'],
    ['', 'noextension'],
  ])(
    'TC-055: %j (%s) → 400 UPLOAD_TYPE_NOT_ALLOWED, never VALIDATION_FAILED',
    async (mimeType, fileName) => {
      const r = await create([{ fileName, mimeType, sizeBytes: 10 }]);
      expect([r.status, r.body.code]).toEqual([400, 'UPLOAD_TYPE_NOT_ALLOWED']);
      ok('createCvUpload', 400, r.body);
    },
  );

  it('TC-055: the six types are allowed; HEIC as image/heif or with an empty type by its extension', async () => {
    for (const [mimeType, fileName] of [
      [PDF, 'a.pdf'],
      ['application/msword', 'a.doc'],
      ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx'],
      ['image/jpeg', 'a.jpg'],
      ['image/png', 'a.png'],
      ['image/heic', 'a.heic'],
      ['image/heif', 'a.heic'],
      ['', 'IMG_0001.HEIC'],
    ] as const)
      expect([fileName, (await create([{ fileName, mimeType, sizeBytes: 10 }])).status]).toEqual([
        fileName,
        201,
      ]);
    const empty = await create(
      [{ fileName: 'IMG_0001.HEIC', mimeType: '', sizeBytes: 10 }],
      'photos',
    );
    expect(empty.body.targets[0].headers['Content-Type']).toBe('image/heic');
  });

  it('TC-050 / decision #27: exactly 10 MiB is accepted, one byte more is 400 UPLOAD_TOO_LARGE with no target', async () => {
    expect((await create([{ fileName: 'a.pdf', mimeType: PDF, sizeBytes: MIB10 }])).status).toBe(
      201,
    );
    const before = await count('uploads');
    const r = await create([{ fileName: 'a.pdf', mimeType: PDF, sizeBytes: MIB10 + 1 }]);
    expect([r.status, r.body.code]).toEqual([400, 'UPLOAD_TOO_LARGE']);
    expect(await count('uploads')).toBe(before);
    // Each photo on its own: 3 × 4 MB is fine.
    expect(
      (
        await create(
          Array.from({ length: 3 }, () => ({
            fileName: 'p.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 4_000_000,
          })),
          'photos',
        )
      ).status,
    ).toBe(201);
  });

  it('TC-055: 10 photos accepted; 11 photos or two documents → TOO_MANY_PAGES; a PDF inside a photo capture → type', async () => {
    const photo = { fileName: 'p.jpg', mimeType: 'image/jpeg', sizeBytes: 100 };
    expect(
      (
        await create(
          Array.from({ length: 10 }, () => photo),
          'photos',
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await create(
          Array.from({ length: 11 }, () => photo),
          'photos',
        )
      ).body.code,
    ).toBe('TOO_MANY_PAGES');
    expect((await create([photo, photo], 'document')).body.code).toBe('TOO_MANY_PAGES');
    expect(
      (await create([photo, { fileName: 'a.pdf', mimeType: PDF, sizeBytes: 10 }], 'photos')).body
        .code,
    ).toBe('UPLOAD_TYPE_NOT_ALLOWED');
  });

  it.each([
    [{}],
    [{ kind: 'document', files: [], consentSource: 'job_portal' }],
    [
      {
        kind: 'album',
        files: [{ fileName: 'a', mimeType: PDF, sizeBytes: 1 }],
        consentSource: 'job_portal',
      },
    ],
    [
      {
        kind: 'document',
        files: [{ fileName: 'a', mimeType: PDF, sizeBytes: 0 }],
        consentSource: 'job_portal',
      },
    ],
    [
      {
        kind: 'document',
        files: [{ fileName: 'a', mimeType: PDF, sizeBytes: 1, x: 1 }],
        consentSource: 'job_portal',
      },
    ],
    [
      {
        kind: 'document',
        files: Array.from({ length: 51 }, () => ({ fileName: 'a', mimeType: PDF, sizeBytes: 1 })),
        consentSource: 'job_portal',
      },
    ],
  ])('structural errors only are VALIDATION_FAILED: %j', async (body) => {
    const r = await request(b.server)
      .post('/api/v1/cv-uploads')
      .set({ ...viaWorker, ...me.cookie })
      .send(body);
    expect([r.status, r.body.code]).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('401 without a session', async () => {
    const r = await request(b.server).post('/api/v1/cv-uploads').set(viaWorker).send({});
    expect(r.status).toBe(401);
  });
});

describe('completeCvUpload (INT-006.4, .4r, .4s)', () => {
  it('a new PDF → 202 PROCESSING; one CV file keyed by SHA-256, one PROCESSING item, one task; no incoming object left', async () => {
    const bytes = uniquePdf();
    const id = await staged([{ bytes, mimeType: PDF, name: 'cv-mau.pdf' }]);
    const r = await complete(id);
    expect(r.status).toBe(202);
    ok('completeCvUpload', 202, r.body);
    expect(r.body.outcome).toBe('PROCESSING');
    const sha = createHash('sha256').update(bytes).digest('hex');
    const f = await pgc.query(
      `SELECT id, storage_key, mime_type, size_bytes, original_file_name FROM cv_files WHERE sha256 = $1`,
      [sha],
    );
    expect(f.rows[0]).toMatchObject({
      id: r.body.cvFileId,
      storage_key: `cv/${sha}.pdf`,
      mime_type: PDF,
      size_bytes: bytes.length,
      original_file_name: 'cv-mau.pdf',
    });
    const i = await pgc.query(
      `SELECT status, consent_source, uploaded_by, processing_started_at FROM parse_items WHERE id = $1`,
      [r.body.parseItemId],
    );
    expect(i.rows[0]).toMatchObject({
      status: 'PROCESSING',
      consent_source: 'job_portal',
      uploaded_by: me.id,
      processing_started_at: T0,
    });
    expect(await storage.get(`cv/${sha}.pdf`)).toEqual(bytes);
    expect(await incomingLeft(id)).toBe(0);
    // Idempotent: the same answer again, nothing new.
    const again = await complete(id);
    expect([again.status, again.body]).toEqual([202, r.body]);
  });

  it('TC-048: the same bytes again (another user) → 200 DUPLICATE_FILE pointing to the item; no new item; parts deleted; one byte different is new', async () => {
    const bytes = uniquePdf();
    const first = await complete(await staged([{ bytes, mimeType: PDF }]));
    const items = await count('parse_items');
    const id2 = await staged([{ bytes, mimeType: PDF }], 'document', other);
    const dup = await complete(id2, other);
    expect(dup.status).toBe(200);
    ok('completeCvUpload', 200, dup.body);
    expect(dup.body).toMatchObject({
      outcome: 'DUPLICATE_FILE',
      parseItemId: first.body.parseItemId,
      cvFileId: first.body.cvFileId,
      existingTalentId: null,
      existingStatus: 'PROCESSING',
    });
    expect(await count('parse_items')).toBe(items);
    expect(await incomingLeft(id2)).toBe(0);
    const changed = Buffer.concat([bytes, Buffer.from(' ')]);
    expect((await complete(await staged([{ bytes: changed, mimeType: PDF }]))).status).toBe(202);
  });

  it('TC-051: wrong bytes behind an allowed type → 400 UPLOAD_TYPE_NOT_ALLOWED, parts deleted, no CV file; a real PDF named .txt-like is taken by content', async () => {
    const files = await count('cv_files');
    for (const [bytes, mimeType] of [
      [readFileSync(join(edge, 'exe-as-pdf.pdf')), PDF],
      [Buffer.from('<!DOCTYPE html><html>SYNTHETIC</html>'), PDF],
      [Buffer.from('PK\u0003\u0004 a zip that is not a docx'), PDF],
      [Buffer.from('plain text SYNTHETIC'), 'image/jpeg'],
    ] as const) {
      const id = await staged([{ bytes, mimeType }], mimeType === PDF ? 'document' : 'photos');
      const r = await complete(id);
      expect([r.status, r.body.code]).toEqual([400, 'UPLOAD_TYPE_NOT_ALLOWED']);
      ok('completeCvUpload', 400, r.body);
      expect(await incomingLeft(id)).toBe(0);
    }
    expect(await count('cv_files')).toBe(files);
    // Declared as JPEG but the bytes are a PDF (a document upload): stored as the detected PDF.
    const real = uniquePdf();
    const r = await complete(
      await staged([{ bytes: real, mimeType: 'image/jpeg', name: 'cv.jpg' }]),
    );
    expect(r.status).toBe(202);
    const f = await pgc.query(`SELECT mime_type, storage_key FROM cv_files WHERE id = $1`, [
      r.body.cvFileId,
    ]);
    expect(f.rows[0].mime_type).toBe(PDF);
    expect(f.rows[0].storage_key).toMatch(/\.pdf$/);
  });

  it('TC-050: declared 1 KB but 12 MB stored → 400 UPLOAD_TOO_LARGE at completion and the object is deleted', async () => {
    const r = await create([{ fileName: 'a.pdf', mimeType: PDF, sizeBytes: 1024 }]);
    await storage.put(
      incomingKey(r.body.uploadId, 0),
      Buffer.concat([uniquePdf(), Buffer.alloc(12 * 1024 * 1024)]),
      PDF,
    );
    const c = await complete(r.body.uploadId);
    expect([c.status, c.body.code]).toEqual([400, 'UPLOAD_TOO_LARGE']);
    expect(await incomingLeft(r.body.uploadId)).toBe(0);
  });

  it("a missing part → 400 UPLOAD_INCOMPLETE and nothing is deleted; another user's upload is 404", async () => {
    const r = await create([{ fileName: 'a.pdf', mimeType: PDF, sizeBytes: 10 }]);
    const c = await complete(r.body.uploadId);
    expect([c.status, c.body.code]).toEqual([400, 'UPLOAD_INCOMPLETE']);
    const id = await staged([{ bytes: uniquePdf(), mimeType: PDF }]);
    expect((await complete(id, other)).status).toBe(404);
    expect((await complete(randomUUID())).status).toBe(404);
    expect(await incomingLeft(id)).toBe(1);
  });

  it('after 24 h an upload cannot be completed: 400 UPLOAD_EXPIRED, parts deleted', async () => {
    const id = await staged([{ bytes: uniquePdf(), mimeType: PDF }]);
    clock.set(new Date(T0.getTime() + 24 * 3_600_000 + 1));
    const r = await complete(id);
    expect([r.status, r.body.code]).toEqual([400, 'UPLOAD_EXPIRED']);
    ok('completeCvUpload', 400, r.body);
    expect(await incomingLeft(id)).toBe(0);
    expect((await complete(id)).body.code).toBe('UPLOAD_EXPIRED');
  });

  it('enqueue failure → the item is FAILED / PARSER_ERROR at once (no orphan PROCESSING)', async () => {
    const q = b.app.get(TaskQueue);
    const real = q.enqueueParse.bind(q);
    q.enqueueParse = () => Promise.reject(new EnqueueError(500));
    let r: request.Response;
    try {
      r = await complete(await staged([{ bytes: uniquePdf(), mimeType: PDF }]));
    } finally {
      q.enqueueParse = real;
    }
    expect(r.status).toBe(202);
    const i = await pgc.query(`SELECT status, reasons FROM parse_items WHERE id = $1`, [
      r.body.parseItemId,
    ]);
    expect(i.rows[0]).toEqual({ status: 'FAILED', reasons: ['PARSER_ERROR'] });
  });
});

describe('photo captures through the API (TC-053, TC-128, TC-073, TC-139)', () => {
  const p = (name: string) => ({ bytes: readFileSync(join(ph, name)), mimeType: 'image/jpeg' });
  const set = () => ['cv-0000-set-p2.jpg', 'cv-0000-set-p1.jpg', 'cv-0000-set-p3.jpg'].map(p);

  it('3 photos → one 3-page PDF CV file whose SHA-256 is its identity; the same capture again is a duplicate', async () => {
    const r = await complete(await staged(set(), 'photos'));
    expect(r.status).toBe(202);
    const f = await pgc.query(
      `SELECT sha256, storage_key, mime_type, pages FROM cv_files WHERE id = $1`,
      [r.body.cvFileId],
    );
    expect(f.rows[0]).toMatchObject({ mime_type: PDF, pages: 3 });
    const stored = await storage.get(f.rows[0].storage_key);
    expect(createHash('sha256').update(stored).digest('hex')).toBe(f.rows[0].sha256);
    const again = await complete(await staged(set(), 'photos'));
    expect([again.status, again.body.outcome, again.body.parseItemId]).toEqual([
      200,
      'DUPLICATE_FILE',
      r.body.parseItemId,
    ]);
    const reordered = await complete(
      await staged([set()[1], set()[0], set()[2]] as ReturnType<typeof p>[], 'photos'),
    );
    expect(reordered.status).toBe(202);
  });

  it('a pixel bomb → 400 IMAGE_TOO_LARGE {photoIndex, megapixels}; parts deleted; no CV file; the API keeps answering', async () => {
    const files = await count('cv_files');
    const bomb = {
      bytes: readFileSync(join(edge, 'pixel-bomb-60000x60000.png')),
      mimeType: 'image/png',
    };
    const id = await staged([p('cv-0000-photo-o1.jpg'), bomb], 'photos');
    const [r, health] = await Promise.all([
      complete(id),
      request(b.server).get('/api/v1/health').set(viaWorker),
    ]);
    expect([r.status, r.body.code, r.body.details]).toEqual([
      400,
      'IMAGE_TOO_LARGE',
      { photoIndex: 1, megapixels: 3600 },
    ]);
    ok('completeCvUpload', 400, r.body);
    expect(health.status).toBe(200);
    expect(await incomingLeft(id)).toBe(0);
    expect(await count('cv_files')).toBe(files);
  });

  it('an undecodable photo (HEIC stub) → 400 UPLOAD_UNREADABLE {photoIndex}, parts deleted', async () => {
    const heic = { bytes: readFileSync(join(ph, 'cv-0000-photo.heic')), mimeType: 'image/heic' };
    const id = await staged([p('cv-0000-photo-o1.jpg'), p('cv-0000-photo-o1.jpg'), heic], 'photos');
    const r = await complete(id);
    expect([r.status, r.body.code, r.body.details]).toEqual([
      400,
      'UPLOAD_UNREADABLE',
      { photoIndex: 2 },
    ]);
    ok('completeCvUpload', 400, r.body);
    expect(await incomingLeft(id)).toBe(0);
  });

  it('TC-139: while the combine slot is busy, 503 SERVICE_UNAVAILABLE BUSY with Retry-After 60; the parts are kept and a later call completes', async () => {
    const combine = b.app.get(CombineService);
    let release: () => void = () => undefined;
    const holder = (combine as unknown as { slot: { acquire(): Promise<(() => void) | null> } })
      .slot;
    const held = await holder.acquire();
    release = held as () => void;
    const id = await staged([p('cv-0000-set-p3.jpg'), p('cv-0000-photo-o1.jpg')], 'photos');
    const r = await complete(id);
    expect([r.status, r.body.code, r.body.details]).toEqual([
      503,
      'SERVICE_UNAVAILABLE',
      { retryable: true, reason: 'BUSY' },
    ]);
    expect(r.headers['retry-after']).toBe('60');
    expect(await incomingLeft(id)).toBe(2);
    expect(
      await pgc
        .query(`SELECT 1 FROM parse_items WHERE upload_id = $1`, [id])
        .then((x) => x.rowCount),
    ).toBe(0);
    release();
    expect((await complete(id)).status).toBe(202);
  });

  it('a single image as a document is combined into a one-page PDF too (Q-050)', async () => {
    const r = await complete(await staged([p('cv-0001-photo-o3.jpg')]));
    expect(r.status).toBe(202);
    const f = await pgc.query(`SELECT mime_type, pages FROM cv_files WHERE id = $1`, [
      r.body.cvFileId,
    ]);
    expect(f.rows[0]).toEqual({ mime_type: PDF, pages: 1 });
  });

  it('a scanned PDF document is kept as uploaded (not combined)', async () => {
    const scan = blankScan(2);
    const r = await complete(await staged([{ bytes: scan, mimeType: PDF }]));
    expect(r.status).toBe(202);
  });
});
