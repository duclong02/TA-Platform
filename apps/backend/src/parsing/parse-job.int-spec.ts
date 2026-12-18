// T-035 runParseJob, queue retries and the read-time sweep on real Postgres (ADR-0009):
// TC-071 (outcomes feed PARSED / FAILED), TC-069 (idempotent, 3 attempts), TC-067 (5-minute stuck
// rule with an injected clock, late result ignored, nothing partial), TC-142 (limit hit →
// FILE_UNREADABLE, no retry; transient error retried), TC-141 storage part (total_pages and
// pages_read in the result transaction), worker killed mid-job → retried. The parser is a scripted
// double here; the real one is T-038. All data is synthetic.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { Clock, TestClock } from '../clock/clock.js';
import { InProcessQueue } from '../queue/in-process-queue.js';
import { TaskQueue } from '../queue/task-queue.js';
import { ObjectStorage, cvKey } from '../storage/object-storage.js';
import { boot, type Booted } from '../testing/boot.js';
import {
  CvParser,
  budgetMs,
  FileTooLongError,
  FileUnreadableError,
  type ParseContext,
  type ParseResult,
} from './cv-parser.js';
import { ParseItemSweep } from './parse-sweep.js';
import { ParseJobService } from './parse-job.service.js';

const url = process.env.INT_DATABASE_URL as string;
const T0 = new Date('2026-12-16T02:00:00Z');
const MIN = 60_000;

type Step = (ctx: ParseContext) => Promise<ParseResult>;

/** A parser double whose behaviour per call is scripted by the test. */
class ScriptedParser extends CvParser {
  readonly name = 'scripted';
  steps: Step[] = [];
  calls = 0;
  parse(_f: unknown, ctx: ParseContext): Promise<ParseResult> {
    this.calls += 1;
    const step = this.steps.shift();
    if (!step) return Promise.reject(new Error('no step scripted'));
    return step(ctx);
  }
}

const parsed =
  (over: Partial<Extract<ParseResult, { status: 'PARSED' }>> = {}): Step =>
  () =>
    Promise.resolve({
      status: 'PARSED',
      draft: {
        fullName: 'Nguyễn Văn Thử',
        contacts: [{ type: 'phone', value: '0900000001', isPrimary: true }],
      },
      provenance: { fullName: 'page1:line1' },
      totalPages: 2,
      pagesRead: 2,
      hasTextLayer: true,
      ...over,
    } as ParseResult);
const crash: Step = () => Promise.reject(new TypeError('boom'));

let b: Booted;
let w: Booted;
let pgc: pg.Client;
let parser: ScriptedParser;
let clock: TestClock;
let queue: InProcessQueue;
let jobs: ParseJobService;
let dir: string;

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-parse-it-'));
  parser = new ScriptedParser();
  const env = {
    ENABLE_TEST_HOOKS: 'true',
    QUEUE_ADAPTER: 'memory',
    QUEUE_MIN_BACKOFF_MS: '0',
    QUEUE_MAX_BACKOFF_MS: '0',
    STORAGE_LOCAL_DIR: dir,
  };
  b = await boot({
    env,
    secrets: { databaseUrl: url },
    overrides: [{ provide: CvParser, useValue: parser }],
  });
  w = await boot({
    env: { ...env, ROLE: 'worker' },
    secrets: { databaseUrl: url },
    overrides: [{ provide: CvParser, useValue: parser }],
  });
  clock = b.app.get(Clock) as TestClock;
  queue = b.app.get(TaskQueue) as InProcessQueue;
  jobs = b.app.get(ParseJobService);
});
afterAll(async () => {
  await b.close();
  await w.close();
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  clock.set(T0);
  (w.app.get(Clock) as TestClock).set(T0);
  parser.steps = [];
  parser.calls = 0;
});

/** A CV file in storage and a PROCESSING item, as completeCvUpload (T-034) will create them. */
async function newItem(startedAt = clock.now()): Promise<string> {
  const bytes = Buffer.from(`%PDF-1.4\n% SYNTHETIC TEST DATA ${randomUUID()}\n%%EOF\n`);
  const sha = createHash('sha256').update(bytes).digest('hex');
  await b.app.get(ObjectStorage).put(cvKey(sha, 'pdf'), bytes, 'application/pdf');
  const f = await pgc.query(
    `INSERT INTO cv_files (sha256, storage_key, mime_type, size_bytes) VALUES ($1, $2, 'application/pdf', $3) RETURNING id`,
    [sha, cvKey(sha, 'pdf'), bytes.length],
  );
  const i = await pgc.query(
    `INSERT INTO parse_items (cv_file_id, status, processing_started_at) VALUES ($1, 'PROCESSING', $2) RETURNING id`,
    [f.rows[0].id, startedAt],
  );
  return i.rows[0].id as string;
}

async function item(id: string) {
  const r = await pgc.query(
    `SELECT p.status, p.reasons, p.draft, p.attempt, p.version, p.total_pages, p.pages_read,
            p.finished_at, f.pages, f.has_text_layer
       FROM parse_items p JOIN cv_files f ON f.id = p.cv_file_id WHERE p.id = $1`,
    [id],
  );
  return r.rows[0] as {
    status: string;
    reasons: string[];
    draft: unknown;
    attempt: number;
    version: number;
    total_pages: number | null;
    pages_read: number | null;
    pages: number | null;
    has_text_layer: boolean | null;
  };
}

const talentCount = async () =>
  Number(
    (
      await pgc.query(
        `SELECT (SELECT count(*) FROM talents) + (SELECT count(*) FROM talent_contacts) + (SELECT count(*) FROM applications) AS n`,
      )
    ).rows[0].n,
  );

async function enqueue(id: string): Promise<void> {
  await queue.enqueueParse({ parseItemId: id, generation: 0 });
  await queue.drain();
}

describe('migration 0005', () => {
  it('is applied after 0004 and creates uploads, upload_parts, cv_files and parse_items', async () => {
    const m = await pgc.query(`SELECT migration_name FROM "_prisma_migrations" ORDER BY 1`);
    expect(m.rows.map((r) => r.migration_name)).toContain('0005_uploads_parsing');
    const t = await pgc.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = t.rows.map((r) => r.table_name as string);
    for (const n of ['uploads', 'upload_parts', 'cv_files', 'parse_items'])
      expect(names).toContain(n);
  });

  it('a FAILED item needs a reason and only contract reason codes are stored', async () => {
    const id = await newItem();
    await expect(
      pgc.query(`UPDATE parse_items SET status = 'FAILED' WHERE id = $1`, [id]),
    ).rejects.toThrow(/parse_items_failed_reasons_check/);
    await expect(
      pgc.query(`UPDATE parse_items SET status = 'FAILED', reasons = '{TIMEOUT}' WHERE id = $1`, [
        id,
      ]),
    ).rejects.toThrow(/parse_items_reasons_check/);
  });
});

describe('TC-071: outcomes feed PARSED and FAILED', () => {
  it('a good CV → PARSED with draft and page counts; a bad one → FAILED with reasons', async () => {
    const before = await talentCount();
    const good = await newItem();
    const bad = await newItem();
    parser.steps = [
      parsed(),
      () =>
        Promise.resolve({
          status: 'FAILED',
          reasons: ['NAME_MISSING', 'CONTACT_MISSING'],
          totalPages: 1,
          pagesRead: 1,
          hasTextLayer: true,
        }),
    ];
    await enqueue(good);
    await enqueue(bad);
    expect(await item(good)).toMatchObject({
      status: 'PARSED',
      reasons: [],
      draft: { fullName: 'Nguyễn Văn Thử' },
      attempt: 1,
      version: 2,
      total_pages: 2,
      pages_read: 2,
      pages: 2,
      has_text_layer: true,
    });
    expect(await item(bad)).toMatchObject({
      status: 'FAILED',
      reasons: ['NAME_MISSING', 'CONTACT_MISSING'],
      draft: null,
      total_pages: 1,
      pages_read: 1,
    });
    // A draft is not talent data (BE-033 AC1): nothing was created.
    expect(await talentCount()).toBe(before);
  });
});

describe('TC-069: idempotent, retried up to 2 times', () => {
  it('a job delivered twice gives one result', async () => {
    const id = await newItem();
    parser.steps = [parsed(), parsed()];
    expect(await jobs.run(id)).toBe('parsed');
    expect(await jobs.run(id)).toBe('not_processing');
    expect(parser.calls).toBe(1);
    expect(await item(id)).toMatchObject({ status: 'PARSED', version: 2, attempt: 1 });
  });

  it('two concurrent deliveries: one result, the other is ignored', async () => {
    const id = await newItem();
    // The first delivery is held inside the parser until the second one has written its result.
    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => (open = r));
    const one = parsed({ pagesRead: 1, totalPages: 1 });
    parser.steps = [(ctx) => gate.then(() => one(ctx)), one];
    const first = jobs.run(id);
    while (parser.calls < 1) await new Promise((r) => setTimeout(r, 5));
    const second = await jobs.run(id);
    open();
    const outcomes = [await first, second].sort();
    expect(outcomes).toEqual(['late_result_ignored', 'parsed']);
    expect(await item(id)).toMatchObject({ status: 'PARSED', version: 2, attempt: 2 });
  });

  it('two crashes then success → PARSED on the third attempt', async () => {
    const id = await newItem();
    parser.steps = [crash, crash, parsed()];
    await enqueue(id);
    expect(parser.calls).toBe(3);
    expect(await item(id)).toMatchObject({ status: 'PARSED', attempt: 3 });
  });

  it('three crashes → FAILED / PARSER_ERROR after exactly 3 attempts, nothing partial', async () => {
    const before = await talentCount();
    const id = await newItem();
    parser.steps = [crash, crash, crash, parsed()];
    await enqueue(id);
    expect(parser.calls).toBe(3);
    expect(await item(id)).toMatchObject({
      status: 'FAILED',
      reasons: ['PARSER_ERROR'],
      attempt: 3,
      draft: null,
      total_pages: null,
      pages_read: null,
    });
    expect(await talentCount()).toBe(before);
  });

  it('a worker killed mid-job (delivery dropped after the claim) is retried and finishes', async () => {
    const id = await newItem();
    parser.steps = [
      () => Promise.reject(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })),
      parsed(),
    ];
    await enqueue(id);
    expect(await item(id)).toMatchObject({ status: 'PARSED', attempt: 2 });
  });
});

describe('TC-142: limit hits end FILE_UNREADABLE with no retry; transient errors are retried', () => {
  it.each([
    ['time limit', new FileUnreadableError('limit_time')],
    ['memory limit', new FileUnreadableError('limit_memory')],
    ['bomb limit', new FileUnreadableError('bomb', 3)],
  ])('(a-c) %s → FAILED / FILE_UNREADABLE on the first attempt', async (_l, err) => {
    const id = await newItem();
    parser.steps = [() => Promise.reject(err), parsed()];
    await enqueue(id);
    expect(parser.calls).toBe(1);
    const r = await item(id);
    expect(r).toMatchObject({ status: 'FAILED', reasons: ['FILE_UNREADABLE'], attempt: 1 });
    expect(r.pages_read).toBe(r.total_pages === null ? null : 0);
  });

  it('(d) a transient failure once, then success → retried and PARSED', async () => {
    const id = await newItem();
    parser.steps = [crash, parsed()];
    await enqueue(id);
    expect(await item(id)).toMatchObject({ status: 'PARSED', attempt: 2 });
  });

  it('more than 20 pages → FAILED / FILE_TOO_LONG with the page count, not retried', async () => {
    const id = await newItem();
    parser.steps = [() => Promise.reject(new FileTooLongError(21))];
    await enqueue(id);
    expect(await item(id)).toMatchObject({
      status: 'FAILED',
      reasons: ['FILE_TOO_LONG'],
      attempt: 1,
      total_pages: 21,
      pages_read: 0,
      pages: 21,
    });
  });
});

describe('TC-141 storage part: pagesRead and totalPages are written with the result', () => {
  it('OCR stopped at the budget: pagesRead = min(totalPages, floor((budget − t0) / tPage)) = 11 of 20, PARSED, both counts stored in the same write', async () => {
    const id = await newItem();
    const totalPages = 20;
    const tPage = 10_000; // the slow fixture of TC-141: 10 s a page
    let budget: ParseContext['budget'] | undefined;
    let derived: number | undefined;
    parser.steps = [
      (ctx) => {
        budget = ctx.budget;
        // t0: the time the backend has already used before OCR starts, on the injected clock.
        const t0 = ctx.clock.now().getTime() - ctx.startedAt.getTime();
        derived = Math.min(totalPages, Math.floor((budgetMs(ctx.budget, totalPages) - t0) / tPage));
        return parsed({ totalPages, pagesRead: derived, hasTextLayer: false })(ctx);
      },
    ];
    expect((await item(id)).total_pages).toBeNull();
    await enqueue(id);
    expect(budget).toEqual({ baseMs: 30_000, perPageMs: 6_000, maxMs: 110_000 });
    expect(derived).toBe(11);
    expect(await item(id)).toMatchObject({
      status: 'PARSED',
      total_pages: 20,
      pages_read: 11,
      pages: 20,
    });
  });

  it('the database refuses pagesRead > totalPages or one without the other', async () => {
    const id = await newItem();
    await expect(
      pgc.query(`UPDATE parse_items SET total_pages = 3, pages_read = 4 WHERE id = $1`, [id]),
    ).rejects.toThrow(/parse_items_pages_check/);
    await expect(
      pgc.query(`UPDATE parse_items SET total_pages = 3 WHERE id = $1`, [id]),
    ).rejects.toThrow(/parse_items_pages_check/);
  });
});

describe('TC-067: stuck in PROCESSING for 5 minutes → FAILED / PARSER_ERROR', () => {
  it('4:59 still PROCESSING, 5:01 FAILED on read; the late result of the hung job is ignored', async () => {
    const before = await talentCount();
    const id = await newItem();
    let release: (r: ParseResult) => void = () => undefined;
    parser.steps = [() => new Promise<ParseResult>((r) => (release = r))];
    const hung = jobs.run(id);
    await new Promise((r) => setTimeout(r, 50));
    const sweep = b.app.get(ParseItemSweep);

    clock.set(new Date(T0.getTime() + 5 * MIN - 1_000));
    expect(await sweep.sweep(id)).toBe(0);
    expect((await item(id)).status).toBe('PROCESSING');

    clock.set(new Date(T0.getTime() + 5 * MIN + 1_000));
    expect(await sweep.sweep(id)).toBe(1);
    expect(await item(id)).toMatchObject({
      status: 'FAILED',
      reasons: ['PARSER_ERROR'],
      draft: null,
      total_pages: null,
      pages_read: null,
    });

    void parsed()({} as ParseContext).then(release);
    expect(await hung).toBe('late_result_ignored');
    expect(await item(id)).toMatchObject({
      status: 'FAILED',
      reasons: ['PARSER_ERROR'],
      draft: null,
    });
    expect(await talentCount()).toBe(before);
  });

  it('exactly 5:00 is not yet stuck; the sweep without an id covers every stale item', async () => {
    const a = await newItem(new Date(T0.getTime() - 5 * MIN));
    const c = await newItem(new Date(T0.getTime() - 6 * MIN));
    expect(await b.app.get(ParseItemSweep).sweep()).toBeGreaterThanOrEqual(1);
    expect((await item(a)).status).toBe('PROCESSING');
    expect((await item(c)).status).toBe('FAILED');
  });

  it('a late retry cannot resurrect a stale item: the worker refuses it and fails it', async () => {
    const id = await newItem(new Date(T0.getTime() - 6 * MIN));
    parser.steps = [parsed()];
    expect(await jobs.run(id)).toBe('not_processing');
    expect(parser.calls).toBe(0);
    expect(await item(id)).toMatchObject({ status: 'FAILED', reasons: ['PARSER_ERROR'] });
  });
});

describe('POST /internal/parse-jobs (runParseJob)', () => {
  it('worker: 200 when done, 500 to ask for a retry (third attempt then fails the item)', async () => {
    const id = await newItem();
    parser.steps = [crash, crash, crash];
    const post = (rc: string) =>
      request(w.server)
        .post('/internal/parse-jobs')
        .set('X-CloudTasks-TaskRetryCount', rc)
        .send({ parseItemId: id });
    expect((await post('0')).status).toBe(500);
    expect((await post('1')).status).toBe(500);
    expect((await post('2')).status).toBe(200);
    expect(await item(id)).toMatchObject({
      status: 'FAILED',
      reasons: ['PARSER_ERROR'],
      attempt: 3,
    });
    // Already finished: nothing to do, 200.
    expect((await post('0')).status).toBe(200);
  });

  it('worker: a bad body is 400 VALIDATION_FAILED; an unknown id is 200 (nothing to do)', async () => {
    const bad = await request(w.server).post('/internal/parse-jobs').send({ parseItemId: 'x' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
    const extra = await request(w.server)
      .post('/internal/parse-jobs')
      .send({ parseItemId: randomUUID(), name: 'x' });
    expect(extra.status).toBe(400);
    const unknown = await request(w.server)
      .post('/internal/parse-jobs')
      .send({ parseItemId: randomUUID() });
    expect(unknown.status).toBe(200);
  });

  it('the api never serves it: /internal/* is 403 there (T-041, TC-131)', async () => {
    const res = await request(b.server)
      .post('/internal/parse-jobs')
      .send({ parseItemId: randomUUID() });
    expect(res.status).toBe(403);
  });

  it('the parse_job metric carries counts and codes only', async () => {
    const id = await newItem();
    parser.steps = [parsed()];
    await jobs.run(id);
    const line = b.logs.filter((l) => l.includes('"parse_job"')).pop() ?? '';
    expect(JSON.parse(line)).toMatchObject({
      outcome: 'parsed',
      attempt: 1,
      totalPages: 2,
      pagesRead: 2,
    });
    expect(line).not.toContain('Nguyễn');
    expect(line).not.toContain('0900000001');
  });
});
