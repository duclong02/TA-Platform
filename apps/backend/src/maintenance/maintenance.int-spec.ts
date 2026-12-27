// T-041 runMaintenance on real Postgres and the storage stand-in, with the injected clock:
// TC-052 (an abandoned upload is kept at 23:59, gone after 24 h, within 25 h; idempotent; a
// completed CV file is never touched), TC-131 (api refuses /internal/*; an `auto` run outside the
// daily window opens no database connection), TC-067 daily sweep, purges, outbox retries, sizes.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { Clock, TestClock } from '../clock/clock.js';
import { ObjectStorage, cvKey, incomingKey } from '../storage/object-storage.js';
import { boot, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { hourInVietnam } from './maintenance.service.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
const HOUR = 3_600_000;
// 02:00 Asia/Ho_Chi_Minh = 19:00 UTC the day before (the default MAINTENANCE_DB_HOUR).
const IN_WINDOW = new Date('2026-12-16T19:10:00Z');
const OUTSIDE = new Date('2026-12-17T03:10:00Z'); // 10:10 ICT

let worker: Booted;
let api: Booted;
let pgc: pg.Client;
let dir: string;
let clock: TestClock;
let storage: ObjectStorage;

const run = (scope?: string, b: Booted = worker) =>
  request(b.server)
    .post('/internal/maintenance')
    .send(scope ? { scope } : {});

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-maint-it-'));
  const env = { ENABLE_TEST_HOOKS: 'true', STORAGE_LOCAL_DIR: dir };
  worker = await boot({ env: { ...env, ROLE: 'worker' }, secrets: { databaseUrl: url } });
  api = await boot({ env, secrets: { databaseUrl: url } });
  clock = worker.app.get(Clock) as TestClock;
  storage = worker.app.get(ObjectStorage);
});
afterAll(async () => {
  await worker.close();
  await api.close();
  await pgc.query(
    `DELETE FROM usage_counters; DELETE FROM storage_delete_outbox; DELETE FROM parse_items; DELETE FROM uploads; DELETE FROM cv_files;`,
  );
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});

describe('TC-052: incoming objects older than 24 h are swept hourly (storage part)', () => {
  it('kept at 23 h 59 min, gone at the first run after 24 h; idempotent; CV files untouched', async () => {
    clock.set(OUTSIDE);
    const abandoned = incomingKey(randomUUID(), 0);
    const cv = cvKey('e'.repeat(64), 'pdf');
    await storage.put(abandoned, Buffer.from('%PDF-1.4 SYNTHETIC'), 'application/pdf');
    await storage.put(cv, Buffer.from('%PDF-1.4 SYNTHETIC'), 'application/pdf');

    clock.set(new Date(OUTSIDE.getTime() + 23 * HOUR + 59 * 60_000));
    const early = await run('storage');
    expect(early.status).toBe(200);
    expect(contract.validateResponse('runMaintenance', 200, early.body).errors).toEqual([]);
    expect(early.body).toEqual({ databasePartRan: false, incomingDeleted: 0 });
    expect(await storage.head(abandoned)).not.toBeNull();

    clock.set(new Date(OUTSIDE.getTime() + 24 * HOUR + 60_000));
    expect((await run('storage')).body.incomingDeleted).toBe(1);
    expect(await storage.head(abandoned)).toBeNull();
    expect((await run('storage')).body.incomingDeleted).toBe(0);
    expect(await storage.head(cv)).not.toBeNull();
  });
});

describe('TC-131: the database part only in the daily window; never through the api', () => {
  it('an auto run outside the window opens no database connection at all', async () => {
    // A worker whose database is unreachable: any query would fail the run.
    const w = await boot({
      env: { ENABLE_TEST_HOOKS: 'true', ROLE: 'worker', STORAGE_LOCAL_DIR: dir },
      secrets: { databaseUrl: 'postgresql://nobody:x@127.0.0.1:1/none' },
    });
    try {
      (w.app.get(Clock) as TestClock).set(OUTSIDE);
      expect(hourInVietnam(OUTSIDE)).toBe(10);
      const r = await request(w.server).post('/internal/maintenance').send({});
      expect([r.status, r.body.databasePartRan]).toEqual([200, false]);
      (w.app.get(Clock) as TestClock).set(IN_WINDOW);
      expect(hourInVietnam(IN_WINDOW)).toBe(2);
      // In the window the same worker does try the database: without one the run fails (500, the
      // contract's transient failure; the next scheduled run repeats it).
      expect(
        (await request(w.server).post('/internal/maintenance').send({ scope: 'auto' })).status,
      ).toBe(500);
    } finally {
      await w.close();
    }
  });

  it('the api answers 403 to /internal/maintenance; the test hook runs the same service', async () => {
    expect(
      (await request(api.server).post('/internal/maintenance').send({ scope: 'full' })).status,
    ).toBe(403);
    expect((await request(api.server).post('/internal/anything')).status).toBe(403);
    (api.app.get(Clock) as TestClock).set(OUTSIDE);
    const hook = await request(api.server).post('/__test/maintenance').send({ scope: 'storage' });
    expect([hook.status, hook.body.databasePartRan]).toEqual([200, false]);
  });

  it('a bad scope is 400; no body means auto', async () => {
    expect((await run('weekly')).status).toBe(400);
    clock.set(OUTSIDE);
    expect((await request(worker.server).post('/internal/maintenance')).body.databasePartRan).toBe(
      false,
    );
  });
});

describe('R1-05 storage drift over days', () => {
  const ORPHAN_BYTES = 8 * 1024 ** 2;

  it('is reported from the second consecutive day, not after a day without it', async () => {
    const orphan = cvKey('f'.repeat(64), 'pdf');
    const persisting = () =>
      worker.logs.filter((l) => l.includes('"msg":"storage_drift_persisting"')).length;
    const day = async (n: number) => {
      clock.set(new Date(IN_WINDOW.getTime() + n * 24 * HOUR));
      const before = persisting();
      expect((await run('auto')).status).toBe(200);
      const row = await pgc.query(
        `SELECT storage_drift_bytes FROM usage_counters ORDER BY measured_at DESC, id DESC LIMIT 1`,
      );
      return {
        reported: persisting() - before,
        drift: Number(row.rows[0].storage_drift_bytes),
      };
    };
    await pgc.query(`DELETE FROM usage_counters`);
    const start = await day(0);
    // Other suites may leave files in the shared stand-in: the orphan adds to whatever is there.
    // Well above the 1 MiB of decision #48, whatever small files are there.
    await storage.put(orphan, Buffer.alloc(ORPHAN_BYTES), 'application/pdf');
    await pgc.query(`UPDATE usage_counters SET storage_drift_bytes = 0`);
    try {
      expect(await day(1)).toEqual({ reported: 0, drift: start.drift + ORPHAN_BYTES });
      expect(await day(2)).toEqual({ reported: 1, drift: start.drift + ORPHAN_BYTES });
      // A second run of the same day compares with the day before, not with itself.
      expect((await day(2)).reported).toBe(1);
      // A day without a measurement breaks the row of days.
      expect((await day(4)).reported).toBe(0);
    } finally {
      await storage.delete(orphan);
      await pgc.query(`DELETE FROM usage_counters`);
    }
  });
});

describe('database part (daily window or scope=full)', () => {
  it('fails stale items (TC-067 daily), expires uploads, purges sessions/links/old rate events, retries deletes, records sizes', async () => {
    clock.set(IN_WINDOW);
    const now = IN_WINDOW.getTime();
    const f = await pgc.query(
      `INSERT INTO cv_files (sha256, storage_key, mime_type, size_bytes) VALUES ($1, $2, 'application/pdf', 1000) RETURNING id`,
      ['d'.repeat(64), cvKey('d'.repeat(64), 'pdf')],
    );
    const stale = await pgc.query(
      `INSERT INTO parse_items (cv_file_id, status, processing_started_at) VALUES ($1, 'PROCESSING', $2) RETURNING id`,
      [f.rows[0].id, new Date(now - 10 * 60_000)],
    );
    const u = await pgc.query(
      `INSERT INTO users (email, display_name, role, status) VALUES ('maint.user@example.test', 'Người Bảo Trì', 'RECRUITER', 'active') RETURNING id`,
    );
    await pgc.query(
      `INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ('\\x01', $1, $2), ('\\x02', $1, $3)`,
      [u.rows[0].id, new Date(now - HOUR), new Date(now + HOUR)],
    );
    await pgc.query(`INSERT INTO uploads (kind, expires_at) VALUES ('document', $1)`, [
      new Date(now - 1),
    ]);
    await pgc.query(
      `INSERT INTO rate_limit_events (kind, key_hash, created_at) VALUES ('ip', '\\x00', $1)`,
      [new Date(now - 2 * 24 * HOUR)],
    );
    const outboxKey = cvKey('c'.repeat(64), 'pdf');
    await storage.put(outboxKey, Buffer.from('x'), 'application/pdf');
    await pgc.query(`INSERT INTO storage_delete_outbox (storage_key) VALUES ($1)`, [outboxKey]);

    const r = await run('auto');
    expect(r.status).toBe(200);
    expect(contract.validateResponse('runMaintenance', 200, r.body).errors).toEqual([]);
    // Other suites share this database, so the counts are at least ours; the rows below are exact.
    expect(r.body.databasePartRan).toBe(true);
    expect(r.body.staleParseItemsFailed).toBeGreaterThanOrEqual(1);
    expect(r.body.sessionsPurged).toBeGreaterThanOrEqual(1);
    expect(r.body.storageDeletesRetried).toBe(1);
    expect(
      (await pgc.query(`SELECT status, reasons FROM parse_items WHERE id = $1`, [stale.rows[0].id]))
        .rows[0],
    ).toEqual({
      status: 'FAILED',
      reasons: ['PARSER_ERROR'],
    });
    expect(
      (
        await pgc.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1`, [
          u.rows[0].id,
        ])
      ).rows[0].n,
    ).toBe(1);
    expect(
      (
        await pgc.query(
          `SELECT count(*)::int AS n FROM uploads WHERE status = 'PENDING' AND expires_at < $1`,
          [IN_WINDOW],
        )
      ).rows[0].n,
    ).toBe(0);
    expect(
      (
        await pgc.query(`SELECT count(*)::int AS n FROM rate_limit_events WHERE created_at < $1`, [
          new Date(now - 24 * HOUR),
        ])
      ).rows[0].n,
    ).toBe(0);
    expect(await storage.head(outboxKey)).toBeNull();
    expect(
      (await pgc.query(`SELECT count(*)::int AS n FROM storage_delete_outbox`)).rows[0].n,
    ).toBe(0);
    const usage = await pgc.query(
      `SELECT db_bytes, storage_bytes FROM usage_counters ORDER BY id DESC LIMIT 1`,
    );
    expect(Number(usage.rows[0].db_bytes)).toBeGreaterThan(0);
    expect(Number(usage.rows[0].storage_bytes)).toBeGreaterThanOrEqual(1000);
    // Idempotent.
    expect((await run('full')).body).toMatchObject({
      staleParseItemsFailed: 0,
      sessionsPurged: 0,
      storageDeletesRetried: 0,
    });
    await pgc.query(`DELETE FROM sessions WHERE user_id = $1`, [u.rows[0].id]);
    await pgc.query(`DELETE FROM users WHERE id = $1`, [u.rows[0].id]);
  });
});
