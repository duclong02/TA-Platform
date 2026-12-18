// Decision #28 (BE-034 AC2, BE-030 AC2, BE-044; INT-006.5, INT-007.3): the parse job stores the PDF
// it converted a DOC/DOCX to as the file's preview rendition (cv/<sha256>.rendition.pdf), records it
// on the CV file in the result transaction, and getCvFileLink serves it inline with previewable=true;
// the original stays in storage unchanged (downloadable). Clean-up: a dropped (late) result deletes
// its rendition, a failed delete goes to storage_delete_outbox, a storage failure only costs the
// preview, and the daily usage counts rendition bytes. Real LibreOffice, Postgres and the storage
// stand-in over HTTP; synthetic CVs only.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { Clock, TestClock } from '../clock/clock.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { CvParser, type ParseContext, type ParseResult } from '../parsing/cv-parser.js';
import { DOC_MIME, DOCX_MIME } from '../parsing/document-reader.js';
import { ParseItemSweep } from '../parsing/parse-sweep.js';
import { ParseJobService } from '../parsing/parse-job.service.js';
import { RulesParser } from '../parsing/rules-parser.js';
import { ObjectStorage, cvKey, renditionKey } from '../storage/object-storage.js';
import { cvFileObjectKeys, deleteOrQueue } from '../storage/storage-cleanup.js';
import { boot, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { sessionCookieFor } from '../testing/sessions.js';
import { cvFixtures, truth } from '../testing/synthdata.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
const T0 = new Date('2026-12-18T03:00:00Z');
const MIN = 60_000;

/** The real RulesParser, or one scripted step (for the late-result cases). */
class SwitchParser extends CvParser {
  readonly name = 'switch';
  readonly real = new RulesParser({ list: () => Promise.resolve([]) });
  step:
    ((f: { bytes: Buffer; mimeType: string }, ctx: ParseContext) => Promise<ParseResult>) | null =
    null;
  parse(f: { bytes: Buffer; mimeType: string }, ctx: ParseContext): Promise<ParseResult> {
    return this.step ? this.step(f, ctx) : this.real.parse(f, ctx);
  }
}

let b: Booted;
let pgc: pg.Client;
let clock: TestClock;
let storage: ObjectStorage;
let jobs: ParseJobService;
let parser: SwitchParser;
let dir: string;
let cvs: string;
let me: { cookie: { Cookie: string } };

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => resolve(typeof a === 'object' && a ? a.port : 0));
    });
  });
}

beforeAll(async () => {
  cvs = cvFixtures();
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-rendition-it-'));
  parser = new SwitchParser();
  const port = await freePort();
  b = await boot({
    env: {
      ENABLE_TEST_HOOKS: 'true',
      QUEUE_ADAPTER: 'memory',
      PORT: String(port),
      STORAGE_LOCAL_DIR: dir,
      STORAGE_PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
    },
    secrets: { databaseUrl: url },
    overrides: [{ provide: CvParser, useValue: parser }],
  });
  await b.app.listen(port, '127.0.0.1');
  clock = b.app.get(Clock) as TestClock;
  storage = b.app.get(ObjectStorage);
  jobs = b.app.get(ParseJobService);
  const u = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ('rendition.reader@example.test', 'Người Xem Thử', 'RECRUITER', 'active') RETURNING id`,
  );
  me = { cookie: await sessionCookieFor(pgc, u.rows[0].id, new Date('2027-06-01T00:00:00Z')) };
}, 300_000);
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM users WHERE email = 'rendition.reader@example.test'`);
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  clock.set(T0);
  parser.step = null;
  for (const undo of restores.splice(0)) undo();
});

const restores: (() => void)[] = [];
/** Storage fault injection: `fail(key)` true → the call rejects; `times` limits how often. */
function failStorage(
  method: 'put' | 'delete',
  fail: (key: string) => boolean,
  times = Number.POSITIVE_INFINITY,
): () => void {
  const s = storage as unknown as Record<string, (key: string, ...a: unknown[]) => Promise<void>>;
  const original = s[method] as (key: string, ...a: unknown[]) => Promise<void>;
  let left = times;
  s[method] = (key: string, ...a: unknown[]) => {
    if (left > 0 && fail(key)) {
      left -= 1;
      return Promise.reject(new Error('storage down (injected)'));
    }
    return original.call(storage, key, ...a);
  };
  const undo = () => {
    s[method] = original;
  };
  restores.push(undo);
  return undo;
}

const MIME = { pdf: 'application/pdf', doc: DOC_MIME, docx: DOCX_MIME } as const;

/** A synthetic corpus file stored as completeCvUpload stores it, with a PROCESSING item. */
async function newItem(
  id: string,
  startedAt = clock.now(),
): Promise<{
  itemId: string;
  cvFileId: string;
  sha: string;
  original: Buffer;
  ext: 'pdf' | 'doc' | 'docx';
}> {
  const t = truth(cvs, id);
  const ext = t.format as 'pdf' | 'doc' | 'docx';
  const original = readFileSync(join(cvs, t.file));
  // cv_files.sha256 is unique: a random salt keeps each test's row (and storage key) its own.
  const sha = createHash('sha256').update(original).update(randomUUID()).digest('hex');
  await storage.put(cvKey(sha, ext), original, MIME[ext]);
  const f = await pgc.query(
    `INSERT INTO cv_files (sha256, storage_key, mime_type, size_bytes, original_file_name) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [sha, cvKey(sha, ext), MIME[ext], original.length, `cv-mau.${ext}`],
  );
  const i = await pgc.query(
    `INSERT INTO parse_items (cv_file_id, status, processing_started_at) VALUES ($1, 'PROCESSING', $2) RETURNING id`,
    [f.rows[0].id, startedAt],
  );
  return { itemId: i.rows[0].id, cvFileId: f.rows[0].id, sha, original, ext };
}

const fileRow = async (id: string) =>
  (
    await pgc.query(
      `SELECT storage_key, rendition_key, rendition_size_bytes FROM cv_files WHERE id = $1`,
      [id],
    )
  ).rows[0] as {
    storage_key: string;
    rendition_key: string | null;
    rendition_size_bytes: number | null;
  };

const link = (cvFileId: string) =>
  request(b.server)
    .get(`/api/v1/cv-files/${cvFileId}/link`)
    .set({ ...viaWorker, ...me.cookie });

function ok(op: string, status: number, body: unknown): void {
  const r = contract.validateResponse(op, status, body);
  expect([op, status, r.errors]).toEqual([op, status, []]);
}

describe('decision #28: a DOC/DOCX gets a stored PDF rendition that getCvFileLink previews', () => {
  it.each(['cv-0005', 'cv-0003'])(
    '%s (DOCX / DOC): PARSED, rendition stored and recorded in the result write; link previewable inline; original unchanged',
    async (id) => {
      const it = await newItem(id);
      expect(it.ext).not.toBe('pdf');
      expect(await jobs.run(it.itemId)).toBe('parsed');

      const row = await fileRow(it.cvFileId);
      expect(row.rendition_key).toBe(renditionKey(it.sha));
      const pdf = await storage.get(renditionKey(it.sha));
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(row.rendition_size_bytes).toBe(pdf.length);
      // The original is kept as uploaded (downloadable), next to the rendition.
      expect((await storage.get(row.storage_key)).equals(it.original)).toBe(true);

      const r = await link(it.cvFileId);
      expect(r.status).toBe(200);
      ok('getCvFileLink', 200, r.body);
      expect(r.body).toMatchObject({
        rendition: 'pdf',
        mimeType: 'application/pdf',
        previewable: true,
        url: expect.stringContaining(`.rendition.pdf`),
      });
      const got = await fetch(r.body.url);
      expect(got.status).toBe(200);
      expect(got.headers.get('content-disposition')).toBe('inline');
      expect(Buffer.from(await got.arrayBuffer()).equals(pdf)).toBe(true);
    },
    120_000,
  );

  it('a PDF gets no rendition: the original is served (rendition original, previewable)', async () => {
    const it = await newItem('cv-0001');
    expect(await jobs.run(it.itemId)).toBe('parsed');
    expect(await fileRow(it.cvFileId)).toMatchObject({
      rendition_key: null,
      rendition_size_bytes: null,
    });
    expect(await storage.head(renditionKey(it.sha))).toBeNull();
    expect((await link(it.cvFileId)).body).toMatchObject({
      rendition: 'original',
      mimeType: 'application/pdf',
      previewable: true,
    });
  }, 120_000);

  it('the database refuses a rendition key without its size (and the reverse)', async () => {
    const it = await newItem('cv-0001');
    await expect(
      pgc.query(`UPDATE cv_files SET rendition_key = $2 WHERE id = $1`, [
        it.cvFileId,
        renditionKey(it.sha),
      ]),
    ).rejects.toThrow(/cv_files_rendition_check/);
    await expect(
      pgc.query(`UPDATE cv_files SET rendition_size_bytes = 10 WHERE id = $1`, [it.cvFileId]),
    ).rejects.toThrow(/cv_files_rendition_check/);
  });

  it('rendition storage fails → still PARSED, no rendition recorded; the DOCX link is a download (previewable false)', async () => {
    const it = await newItem('cv-0005');
    failStorage('put', (key) => key.endsWith('.rendition.pdf'));
    expect(await jobs.run(it.itemId)).toBe('parsed');
    expect(await fileRow(it.cvFileId)).toMatchObject({ rendition_key: null });
    expect(b.logs.some((l) => l.includes('"metric":"rendition_store_failed"'))).toBe(true);
    const r = await link(it.cvFileId);
    ok('getCvFileLink', 200, r.body);
    expect(r.body).toMatchObject({
      rendition: 'original',
      mimeType: DOCX_MIME,
      previewable: false,
    });
    expect(r.body.url).toEqual(expect.any(String));
  }, 120_000);
});

describe('decision #28 clean-up: orphans, the outbox and usage', () => {
  /** A parse whose result is held until the item has been swept (TC-067), with a rendition. */
  async function lateResult(it: { itemId: string }): Promise<string> {
    let release: () => void = () => undefined;
    let converted: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    const parsed = new Promise<void>((r) => (converted = r));
    parser.step = async (f, ctx) => {
      const r = await parser.real.parse(f, ctx);
      converted();
      await held;
      return r;
    };
    const job = jobs.run(it.itemId);
    await parsed;
    clock.set(new Date(T0.getTime() + 5 * MIN + 1_000));
    expect(await b.app.get(ParseItemSweep).sweep(it.itemId)).toBe(1);
    release();
    return job;
  }

  it('a late result (item swept meanwhile) is dropped and its rendition deleted', async () => {
    const it = await newItem('cv-0005');
    expect(await lateResult(it)).toBe('late_result_ignored');
    expect(await fileRow(it.cvFileId)).toMatchObject({ rendition_key: null });
    expect(await storage.head(renditionKey(it.sha))).toBeNull();
    expect(await storage.head(cvKey(it.sha, 'docx'))).not.toBeNull();
  }, 120_000);

  it('a late result whose rendition delete fails → the key is queued in storage_delete_outbox, retried by maintenance', async () => {
    const it = await newItem('cv-0005');
    const undo = failStorage('delete', () => true);
    expect(await lateResult(it)).toBe('late_result_ignored');
    undo();
    const q = await pgc.query(`SELECT attempts FROM storage_delete_outbox WHERE storage_key = $1`, [
      renditionKey(it.sha),
    ]);
    expect(q.rows).toEqual([{ attempts: 0 }]);
    expect(await storage.head(renditionKey(it.sha))).not.toBeNull();

    await b.app.get(MaintenanceService).run('full');
    expect(await storage.head(renditionKey(it.sha))).toBeNull();
    expect(
      (
        await pgc.query(`SELECT 1 FROM storage_delete_outbox WHERE storage_key = $1`, [
          renditionKey(it.sha),
        ])
      ).rows,
    ).toEqual([]);
  }, 120_000);

  it("a CV file's objects are the original and its rendition; deleteOrQueue removes both or queues them", async () => {
    const it = await newItem('cv-0011');
    expect(await jobs.run(it.itemId)).toBe('parsed');
    const row = await fileRow(it.cvFileId);
    const keys = cvFileObjectKeys({ storageKey: row.storage_key, renditionKey: row.rendition_key });
    expect(keys).toEqual([cvKey(it.sha, 'docx'), renditionKey(it.sha)]);
    const db = b.app.get<Database>(DATABASE);

    failStorage('delete', () => true, 1);
    expect(await deleteOrQueue(db, storage, keys)).toBe(1);
    expect(await storage.head(keys[1] as string)).toBeNull();
    expect(
      (
        await pgc.query(`SELECT storage_key FROM storage_delete_outbox WHERE storage_key = $1`, [
          keys[0],
        ])
      ).rows,
    ).toHaveLength(1);
    // Queuing the same key twice keeps one row.
    failStorage('delete', () => true, 1);
    expect(await deleteOrQueue(db, storage, [keys[0] as string])).toBe(1);
    expect(
      (
        await pgc.query(
          `SELECT count(*)::int AS n FROM storage_delete_outbox WHERE storage_key = $1`,
          [keys[0]],
        )
      ).rows[0].n,
    ).toBe(1);
    await pgc.query(`DELETE FROM storage_delete_outbox WHERE storage_key = $1`, [keys[0]]);
  }, 120_000);

  it('the daily usage counts rendition bytes with the originals (BE-044)', async () => {
    const it = await newItem('cv-0009');
    expect(await jobs.run(it.itemId)).toBe('parsed');
    expect((await fileRow(it.cvFileId)).rendition_size_bytes).toBeGreaterThan(0);
    await b.app.get(MaintenanceService).run('full');
    const u = (
      await pgc.query(
        `SELECT storage_bytes, incoming_bytes FROM usage_counters ORDER BY id DESC LIMIT 1`,
      )
    ).rows[0] as { storage_bytes: string; incoming_bytes: string };
    const s = (
      await pgc.query(
        `SELECT (COALESCE(sum(size_bytes), 0) + COALESCE(sum(rendition_size_bytes), 0))::bigint AS n FROM cv_files`,
      )
    ).rows[0] as { n: string };
    expect(BigInt(u.storage_bytes)).toBe(BigInt(s.n) + BigInt(u.incoming_bytes));
  }, 120_000);
});
