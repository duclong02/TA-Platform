// T-006 integration (real Postgres, migration 0001 applied by the global setup).
// Covers: BE-040 AC1 / TC-094 (append-only audit log enforced in the database), ADR-0014
// (f_unaccent), ADR-0012 round 2 (db_write_marker), BE-001 (users), and with a real Prisma client:
// TC-130 (getHealth opens no database connection) and TC-136 (real outage errors -> 503).
// All data is synthetic.
import { Controller, Inject } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { createValidator } from '@tahub/contracts/validator';
import { Operation } from '../common/auth/operation.decorator.js';
import { boot, PROXY_KEY, viaWorker } from '../testing/boot.js';
import { createDatabase, DATABASE, type Database } from './database.module.js';

const url = process.env.INT_DATABASE_URL as string;
const dbName = process.env.INT_DATABASE_NAME as string;
const errorSchema = createValidator().schema('Error');

let client: pg.Client;
beforeAll(async () => {
  expect(url).toBeDefined();
  client = new pg.Client({ connectionString: url });
  await client.connect();
});
afterAll(async () => client.end());

const q = (sql: string, params: unknown[] = []) => client.query(sql, params);
async function sqlState(sql: string, params: unknown[] = []): Promise<string | undefined> {
  try {
    await q(sql, params);
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  }
}
async function insertUser(email: string): Promise<string> {
  const r = await q(
    `INSERT INTO users (email, display_name, role) VALUES ($1, 'Người Dùng Thử', 'RECRUITER') RETURNING id`,
    [email],
  );
  return r.rows[0].id as string;
}

describe('migration 0001 (prisma migrate deploy on an empty database)', () => {
  it('is recorded as applied and created every baseline table', async () => {
    const m = await q(
      `SELECT migration_name, finished_at IS NOT NULL AS done, rolled_back_at FROM "_prisma_migrations" WHERE migration_name = '0001_baseline'`,
    );
    expect(m.rows).toEqual([{ migration_name: '0001_baseline', done: true, rolled_back_at: null }]);
    const t = await q(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`,
    );
    // Later migrations add more tables (0002 talents: talents/schema.int-spec.ts).
    expect(t.rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining([
        '_prisma_migrations',
        'audit_log',
        'db_write_marker',
        'rate_limit_events',
        'sessions',
        'sign_in_links',
        'users',
      ]),
    );
  });

  it('installs unaccent and pg_trgm', async () => {
    const r = await q(
      `SELECT extname FROM pg_extension WHERE extname IN ('unaccent', 'pg_trgm') ORDER BY 1`,
    );
    expect(r.rows.map((x) => x.extname)).toEqual(['pg_trgm', 'unaccent']);
    const sim = await q(`SELECT similarity('nguyen van a', 'nguyen van an') > 0.5 AS ok`);
    expect(sim.rows[0].ok).toBe(true);
  });
});

describe('f_unaccent (ADR-0014)', () => {
  it("f_unaccent('Đức') = 'Duc', and Vietnamese vowels lose their marks", async () => {
    const r = await q(
      `SELECT f_unaccent('Đức') AS a, f_unaccent('đặng thị ơ ư ễ') AS b, f_unaccent('Nguyễn Văn Ánh') AS c`,
    );
    expect(r.rows[0]).toEqual({ a: 'Duc', b: 'dang thi o u e', c: 'Nguyen Van Anh' });
  });

  it('is IMMUTABLE, so it can back a generated column and a trigram index', async () => {
    const r = await q(`SELECT provolatile FROM pg_proc WHERE proname = 'f_unaccent'`);
    expect(r.rows).toEqual([{ provolatile: 'i' }]);
    await q(
      `CREATE TEMP TABLE probe (n text, s text GENERATED ALWAYS AS (lower(f_unaccent(n))) STORED)`,
    );
    await q(`CREATE INDEX ON probe USING gin (s gin_trgm_ops)`);
    await q(`INSERT INTO probe (n) VALUES ('Trần Đức')`);
    expect((await q(`SELECT s FROM probe`)).rows[0].s).toBe('tran duc');
  });
});

describe('audit_log is append-only in the database (BE-040 AC1, TC-094)', () => {
  let id: string;
  beforeAll(async () => {
    const r = await q(
      `INSERT INTO audit_log (action, entity_type, entity_id, details) VALUES ('talent.delete', 'talent', gen_random_uuid(), '{"reason":"test"}') RETURNING id`,
    );
    id = String(r.rows[0].id);
  });

  it('accepts INSERT', async () => {
    expect(
      (await q(`SELECT count(*)::int AS n FROM audit_log WHERE id = $1`, [id])).rows[0].n,
    ).toBe(1);
  });

  it.each([
    ['UPDATE', `UPDATE audit_log SET action = 'x' WHERE id = $1`, true],
    ['DELETE', `DELETE FROM audit_log WHERE id = $1`, true],
    ['TRUNCATE', `TRUNCATE audit_log`, false],
  ])('refuses %s, even for the table owner (SQLSTATE 42501)', async (_op, sql, withId) => {
    expect(await sqlState(sql, withId ? [id] : [])).toBe('42501');
    expect((await q(`SELECT action FROM audit_log WHERE id = $1`, [id])).rows[0].action).toBe(
      'talent.delete',
    );
  });

  it('refuses updates and deletes made through the Prisma client too', async () => {
    const db = createDatabase(url, 'tahub-int');
    try {
      await expect(
        db.auditLog.update({ where: { id: BigInt(id) }, data: { action: 'x' } }),
      ).rejects.toThrow(/append-only/);
      await expect(db.auditLog.deleteMany({})).rejects.toThrow(/append-only/);
      expect(await db.auditLog.count()).toBeGreaterThanOrEqual(1);
    } finally {
      await db.$disconnect();
    }
  });
});

describe('db_write_marker (ADR-0012 round 2)', () => {
  // Microseconds since the epoch: every digit Postgres holds (a JS Date stops at milliseconds).
  const marker = async () =>
    BigInt(
      (
        await q(
          `SELECT (extract(epoch FROM last_write_at) * 1000000)::bigint::text AS us FROM db_write_marker WHERE id = 1`,
        )
      ).rows[0].us as string,
    );

  it('has exactly one row and refuses a second', async () => {
    expect((await q(`SELECT count(*)::int AS n FROM db_write_marker`)).rows[0].n).toBe(1);
    expect(await sqlState(`INSERT INTO db_write_marker VALUES (2, now())`)).toBe('23514');
  });

  it('is bumped by every write statement on users (insert, update, delete)', async () => {
    const t0 = await marker();
    const id = await insertUser('marker.user@example.test');
    const t1 = await marker();
    expect(t1).toBeGreaterThan(t0);
    await q(`UPDATE users SET display_name = 'Tên Mới' WHERE id = $1`, [id]);
    const t2 = await marker();
    expect(t2).toBeGreaterThan(t1);
    await q(`DELETE FROM users WHERE id = $1`, [id]);
    expect(await marker()).toBeGreaterThan(t2);
  });

  // The column keeps milliseconds, so two writes within one millisecond (or a clock stepped back)
  // would repeat a value and the backup job would see "nothing changed". A marker set ahead of the
  // clock makes that case deterministic.
  it('moves forward on every write, even when the clock has not passed the stored value', async () => {
    await q(`UPDATE db_write_marker SET last_write_at = now() + interval '1 hour' WHERE id = 1`);
    try {
      const t0 = await marker();
      const id = await insertUser('marker.ahead@example.test');
      const t1 = await marker();
      expect(t1).toBeGreaterThan(t0);
      await q(`DELETE FROM users WHERE id = $1`, [id]);
      expect(await marker()).toBeGreaterThan(t1);
    } finally {
      await q(`UPDATE db_write_marker SET last_write_at = clock_timestamp() WHERE id = 1`);
    }
  });

  it('is not bumped by reads or by writes to non-business tables', async () => {
    const t0 = await marker();
    await q(`SELECT count(*) FROM users`);
    await q(`INSERT INTO rate_limit_events (kind, key_hash) VALUES ('ip', '\\x00')`);
    expect(await marker()).toBe(t0);
  });
});

describe('users, sessions and sign-in links (BE-001, ADR-0015)', () => {
  it('defaults new users to invited / vi / version 1 and stores emails lower-cased only', async () => {
    const id = await insertUser('lower.case@example.test');
    const r = await q(`SELECT status, language, version FROM users WHERE id = $1`, [id]);
    expect(r.rows[0]).toEqual({ status: 'invited', language: 'vi', version: 1 });
    expect(
      await sqlState(
        `INSERT INTO users (email, display_name, role) VALUES ('Upper@example.test', 'A', 'ADMIN')`,
      ),
    ).toBe('23514');
    expect(
      await sqlState(
        `INSERT INTO users (email, display_name, role) VALUES ('lower.case@example.test', 'B', 'ADMIN')`,
      ),
    ).toBe('23505');
    expect(
      await sqlState(
        `INSERT INTO users (email, display_name, role) VALUES ('r@example.test', 'C', 'OWNER')`,
      ),
    ).toBe('22P02');
  });

  it('keeps only hashes of tokens, unique, and drops them with the user', async () => {
    const id = await insertUser('tokens.user@example.test');
    await q(
      `INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (sha256('s1'), $1, now() + interval '1 hour')`,
      [id],
    );
    await q(
      `INSERT INTO sign_in_links (token_hash, user_id, expires_at) VALUES (sha256('t1'), $1, now() + interval '1 hour')`,
      [id],
    );
    expect(
      await sqlState(
        `INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (sha256('s1'), $1, now())`,
        [id],
      ),
    ).toBe('23505');
    await q(`DELETE FROM users WHERE id = $1`, [id]);
    expect(
      (await q(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1`, [id])).rows[0].n,
    ).toBe(0);
    expect(
      (await q(`SELECT count(*)::int AS n FROM sign_in_links WHERE user_id = $1`, [id])).rows[0].n,
    ).toBe(0);
  });
});

// ---------------------------------------------------------------- app + real database

let mode: 'count' | 'quota' = 'count';

@Controller()
class DbProbeController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  // getHealth is PUBLIC, so the guard lets the probe through; stands in for a DB-backed operation.
  @Operation('getHealth')
  async probe(): Promise<{ status: 'ok'; version: string }> {
    if (mode === 'quota') {
      // A real SQLSTATE 53000 raised by the server, as Neon does when the Free quota is used up.
      await this.db.$executeRawUnsafe(
        `DO $$ BEGIN RAISE EXCEPTION 'project quota exceeded' USING ERRCODE = '53000'; END $$`,
      );
    }
    await this.db.user.count();
    return { status: 'ok', version: 'probe' };
  }
}

async function connectionsTo(name: string): Promise<number> {
  const r = await q(
    `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [name],
  );
  return r.rows[0].n as number;
}

describe('getHealth makes no database call (TC-130)', () => {
  it('opens zero connections to the configured database', async () => {
    const b = await boot({ secrets: { databaseUrl: url } });
    try {
      expect(await connectionsTo(dbName)).toBe(0);
      for (let i = 0; i < 5; i++) {
        const res = await request(b.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY);
        expect(res.status).toBe(200);
      }
      expect(await connectionsTo(dbName)).toBe(0);
    } finally {
      await b.close();
    }
  });
});

describe('real database errors become 503 SERVICE_UNAVAILABLE (TC-136 mapping)', () => {
  it('unreachable database -> DATABASE_UNAVAILABLE, Retry-After 60', async () => {
    const b = await boot({
      controllers: [DbProbeController],
      secrets: { databaseUrl: 'postgresql://tahub:tahub@127.0.0.1:1/none?connect_timeout=2' },
    });
    try {
      mode = 'count';
      const res = await request(b.server).get('/api/v1/health').set(viaWorker);
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBe('60');
      expect(res.body).toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        details: { retryable: true, reason: 'DATABASE_UNAVAILABLE' },
      });
      expect(errorSchema(res.body)).toBe(true);
    } finally {
      await b.close();
    }
  });

  it('SQLSTATE 53000 -> DATABASE_QUOTA; the next call succeeds without a restart', async () => {
    const b = await boot({ controllers: [DbProbeController], secrets: { databaseUrl: url } });
    try {
      mode = 'quota';
      const res = await request(b.server).get('/api/v1/health').set(viaWorker);
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBe('60');
      expect(res.body).toMatchObject({ details: { retryable: true, reason: 'DATABASE_QUOTA' } });
      expect(errorSchema(res.body)).toBe(true);
      mode = 'count';
      const ok = await request(b.server).get('/api/v1/health').set(viaWorker);
      expect(ok.status).toBe(200);
    } finally {
      await b.close();
    }
  });

  it('no database configured -> DATABASE_UNAVAILABLE', async () => {
    const b = await boot({ controllers: [DbProbeController], secrets: { databaseUrl: undefined } });
    try {
      mode = 'count';
      const res = await request(b.server).get('/api/v1/health').set(viaWorker);
      expect(res.status).toBe(503);
      expect(res.body.details.reason).toBe('DATABASE_UNAVAILABLE');
    } finally {
      await b.close();
    }
  });
});
