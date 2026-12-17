// T-062: the test parsers and the fault-injecting queue, selected by configuration only (TC-061),
// driving the real parse job on Postgres: TC-069 (duplicate delivery → one result; two crashes
// then success; three crashes → PARSER_ERROR after exactly 3 deliveries), lost deliveries retried,
// TC-067 (hang + clock → FAILED / PARSER_ERROR at read), and the deliveries test hook.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { Clock, TestClock } from '../clock/clock.js';
import { loadConfig } from '../config/config.js';
import { CvParser } from '../parsing/cv-parser.js';
import { ParseItemSweep } from '../parsing/parse-sweep.js';
import { CrashParser, FixedParser, HangParser } from '../parsing/test-parsers.js';
import { ObjectStorage, cvKey } from '../storage/object-storage.js';
import { boot, type Booted } from '../testing/boot.js';
import { buildPdf } from '../testing/pdf.js';
import { FaultyQueue, type DeliveryRecord } from './in-process-queue.js';
import { TaskQueue } from './task-queue.js';

const url = process.env.INT_DATABASE_URL as string;
let pgc: pg.Client;
let dir: string;

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-faulty-it-'));
});
afterAll(async () => {
  await pgc.query(`DELETE FROM parse_items; DELETE FROM cv_files;`);
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});

async function withApp(
  env: Record<string, string>,
  fn: (b: Booted) => Promise<void>,
): Promise<void> {
  const b = await boot({
    env: {
      ENABLE_TEST_HOOKS: 'true',
      QUEUE_ADAPTER: 'faulty',
      QUEUE_MIN_BACKOFF_MS: '0',
      QUEUE_MAX_BACKOFF_MS: '0',
      STORAGE_LOCAL_DIR: dir,
      ...env,
    },
    secrets: { databaseUrl: url },
  });
  try {
    await fn(b);
  } finally {
    await b.close();
  }
}

async function newItem(b: Booted): Promise<string> {
  const bytes = buildPdf([{ text: `SYNTHETIC TEST DATA ${randomUUID()}` }]);
  const sha = createHash('sha256').update(bytes).digest('hex');
  await b.app.get(ObjectStorage).put(cvKey(sha, 'pdf'), bytes, 'application/pdf');
  const f = await pgc.query(
    `INSERT INTO cv_files (sha256, storage_key, mime_type, size_bytes) VALUES ($1, $2, 'application/pdf', $3) RETURNING id`,
    [sha, cvKey(sha, 'pdf'), bytes.length],
  );
  const i = await pgc.query(
    `INSERT INTO parse_items (cv_file_id, status, processing_started_at) VALUES ($1, 'PROCESSING', $2) RETURNING id`,
    [f.rows[0].id, b.app.get(Clock).now()],
  );
  return i.rows[0].id as string;
}

async function run(b: Booted, id: string) {
  const q = b.app.get(TaskQueue) as FaultyQueue;
  await q.enqueueParse({ parseItemId: id, generation: 0 });
  await q.drain();
  const r = await pgc.query(
    `SELECT status, reasons, attempt, draft FROM parse_items WHERE id = $1`,
    [id],
  );
  const hook = await request(b.server).get('/__test/queue');
  return {
    row: r.rows[0],
    deliveries: (hook.body.deliveries as DeliveryRecord[]).filter((d) => d.parseItemId === id),
  };
}

describe('TC-061: implementations by configuration only', () => {
  it.each([
    ['fixed', FixedParser],
    ['hang', HangParser],
    ['crash', CrashParser],
  ])(
    'PARSER_IMPL=%s with ENABLE_TEST_HOOKS selects %p; staging and production refuse it',
    async (impl, cls) => {
      await withApp({ PARSER_IMPL: impl }, async (b) => {
        expect(b.app.get(CvParser)).toBeInstanceOf(cls);
        expect(b.app.get(TaskQueue)).toBeInstanceOf(FaultyQueue);
      });
      for (const env of ['staging', 'production'])
        expect(() => loadConfig({ APP_ENV: env, PARSER_IMPL: impl })).toThrow(/PARSER_IMPL/);
    },
  );

  it('faulty and QUEUE_FAULTS need the test hooks; bad faults name the setting', () => {
    expect(() => loadConfig({ APP_ENV: 'ci', QUEUE_ADAPTER: 'faulty' })).toThrow(/QUEUE_ADAPTER/);
    expect(() => loadConfig({ APP_ENV: 'ci', QUEUE_FAULTS: 'redeliver=1' })).toThrow(
      /QUEUE_FAULTS/,
    );
    expect(() =>
      loadConfig({
        APP_ENV: 'ci',
        ENABLE_TEST_HOOKS: 'true',
        QUEUE_ADAPTER: 'faulty',
        QUEUE_FAULTS: 'explode',
      }),
    ).toThrow(/QUEUE_FAULTS/);
  });
});

describe('TC-069: idempotent, retried up to 2 times (faulty queue + test parsers)', () => {
  it('a task delivered twice at once gives one result and one draft', async () => {
    await withApp({ PARSER_IMPL: 'fixed', QUEUE_FAULTS: 'redeliver=1' }, async (b) => {
      const { row, deliveries } = await run(b, await newItem(b));
      expect(deliveries).toHaveLength(2);
      expect(row).toMatchObject({ status: 'PARSED', draft: { fullName: 'Ứng Viên Cố Định' } });
    });
  });

  it('two crashes, then success → PARSED on the third attempt', async () => {
    await withApp({ PARSER_IMPL: 'crash', PARSER_CRASH_TIMES: '2' }, async (b) => {
      const { row, deliveries } = await run(b, await newItem(b));
      expect(deliveries.map((d) => d.retryCount)).toEqual([0, 1, 2]);
      expect(row).toMatchObject({ status: 'PARSED', attempt: 3 });
    });
  });

  it('three crashes → FAILED / PARSER_ERROR after exactly 3 deliveries', async () => {
    await withApp({ PARSER_IMPL: 'crash' }, async (b) => {
      const { row, deliveries } = await run(b, await newItem(b));
      expect(deliveries).toHaveLength(3);
      expect(row).toMatchObject({
        status: 'FAILED',
        reasons: ['PARSER_ERROR'],
        attempt: 3,
        draft: null,
      });
    });
  });

  it('a delivery lost before the worker (crash=0) is retried and the item finishes', async () => {
    await withApp({ PARSER_IMPL: 'fixed', QUEUE_FAULTS: 'crash=0' }, async (b) => {
      const { row, deliveries } = await run(b, await newItem(b));
      expect(deliveries.map((d) => d.outcome)).toEqual(['dropped', 'done']);
      expect(row).toMatchObject({ status: 'PARSED', attempt: 1 });
    });
  });
});

describe('TC-067 with the hanging parser and the injected clock', () => {
  it('stays PROCESSING until 5 minutes, then FAILED / PARSER_ERROR at read', async () => {
    await withApp({ PARSER_IMPL: 'hang' }, async (b) => {
      const clock = b.app.get(Clock) as TestClock;
      clock.set(new Date('2026-12-17T05:00:00Z'));
      const id = await newItem(b);
      await (b.app.get(TaskQueue) as FaultyQueue).enqueueParse({ parseItemId: id, generation: 0 });
      await new Promise((r) => setTimeout(r, 100));
      clock.advance(5 * 60_000 - 1000);
      await b.app.get(ParseItemSweep).sweep(id);
      expect(
        (await pgc.query(`SELECT status FROM parse_items WHERE id = $1`, [id])).rows[0].status,
      ).toBe('PROCESSING');
      clock.advance(2000);
      await b.app.get(ParseItemSweep).sweep(id);
      expect(
        (await pgc.query(`SELECT status, reasons FROM parse_items WHERE id = $1`, [id])).rows[0],
      ).toEqual({
        status: 'FAILED',
        reasons: ['PARSER_ERROR'],
      });
    });
  });
});
