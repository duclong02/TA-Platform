// T-010 integration (real Postgres, migration 0010): the runtime database roles of ADR-0012 round 3.
// Covers: TC-148 (e) (what each role may and may not do) and the database part of TC-149 (f).
// Roles are cluster-wide and need CREATEROLE to create. CI and docker compose run as a superuser.
// A local role without CREATEROLE skips this file (global-setup says which); CI never skips it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { sqlStateRunner } from '../probes/cli.js';
import { opsDatabaseChecks } from '../probes/ops-boundary.js';
import { databaseChecks } from '../probes/worker-boundary.js';

const url = process.env.INT_DATABASE_URL as string;
const available = process.env.INT_RUNTIME_ROLES === 'true' || process.env.CI === 'true';
const suite = available ? describe : describe.skip;

suite('runtime database roles (migration 0010, TC-148 e, TC-149 f)', () => {
  let client: pg.Client;
  let tables: string[];

  beforeAll(async () => {
    client = new pg.Client({ connectionString: url });
    await client.connect();
    const r = await client.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`,
    );
    tables = r.rows.map((x) => x.tablename as string);
  });
  afterAll(async () => client.end());

  /** Runs one statement as `role` in a transaction that is always rolled back; returns the SQLSTATE. */
  async function as(role: string, sql: string): Promise<string | undefined> {
    await client.query('BEGIN');
    try {
      await client.query(`SET LOCAL ROLE ${role}`);
      await client.query(sql);
      return undefined;
    } catch (e) {
      return (e as { code?: string }).code;
    } finally {
      await client.query('ROLLBACK');
    }
  }

  async function privileges(role: string, table: string): Promise<string[]> {
    const out: string[] = [];
    for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
      const r = await client.query('SELECT has_table_privilege($1, $2, $3) AS ok', [
        role,
        `public."${table}"`,
        p,
      ]);
      if (r.rows[0].ok) out.push(p);
    }
    return out;
  }

  it('creates the three roles without superuser, createrole, createdb or other memberships', async () => {
    const r = await client.query(
      `SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls,
              (SELECT count(*)::int FROM pg_auth_members m WHERE m.member = pg_roles.oid) AS memberships,
              (SELECT count(*)::int FROM pg_class c WHERE c.relowner = pg_roles.oid) AS owned
         FROM pg_roles WHERE rolname IN ('tahub_app', 'tahub_ops_ro', 'tahub_backup') ORDER BY 1`,
    );
    const none = {
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolbypassrls: false,
      memberships: 0,
      owned: 0,
    };
    expect(r.rows).toEqual([
      { rolname: 'tahub_app', ...none },
      { rolname: 'tahub_backup', ...none },
      { rolname: 'tahub_ops_ro', ...none },
    ]);
  });

  it('tahub_app has exactly DML on every business table and nothing on the migration table', async () => {
    expect(tables.length).toBeGreaterThan(20);
    for (const t of tables) {
      // backup_runs is the jobs' record (migration 0012): the api reads it, nothing more.
      const expected = t === 'backup_runs' ? ['SELECT'] : ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
      expect([t, await privileges('tahub_app', t)]).toEqual([t, expected]);
    }
    expect(await privileges('tahub_app', '_prisma_migrations')).toEqual([]);
  });

  it('tahub_app can write (triggers included) but every DDL, role and grant statement is refused', async () => {
    expect(
      await as(
        'tahub_app',
        `INSERT INTO users (email, display_name, role) VALUES ('roles@example.test', 'Synthetic', 'RECRUITER')`,
      ),
    ).toBeUndefined();
    expect(
      await as(
        'tahub_app',
        `INSERT INTO rate_limit_events (kind, key_hash) VALUES ('ip', '\\x00')`,
      ),
    ).toBeUndefined();
    for (const sql of [
      'CREATE TABLE probe_tc149 (x int)',
      'ALTER TABLE talents ADD COLUMN probe_tc149 int',
      'DROP TABLE talents',
      'CREATE INDEX probe_tc149_idx ON talents (id)',
      'CREATE ROLE probe_tc149',
      // A table GRANT without grant option only warns in Postgres; a role grant is refused.
      'GRANT tahub_ops_ro TO tahub_app',
      'TRUNCATE users',
      `SELECT * FROM "_prisma_migrations"`,
    ]) {
      expect([sql, await as('tahub_app', sql)]).toEqual([sql, '42501']);
    }
  });

  it('passes the database part of the worker probe as tahub_app, and fails it as the owner (TC-149 f)', async () => {
    const probeAs = async (role: string | undefined) => {
      const c = new pg.Client({ connectionString: url, options: role ? `-c role=${role}` : '' });
      await c.connect();
      try {
        return await databaseChecks({ sqlState: sqlStateRunner(c) });
      } finally {
        await c.end();
      }
    };
    expect((await probeAs('tahub_app')).filter((r) => !r.pass)).toEqual([]);
    const owner = await probeAs(undefined);
    expect(owner.filter((r) => !r.pass).map((r) => r.id)).toEqual(
      expect.arrayContaining(['f.create-table', 'f.drop-table', 'f.create-role']),
    );
    // Rolled back: the owner's run changed nothing.
    const left = await client.query(`SELECT to_regclass('public.probe_tc149') AS t`);
    expect(left.rows[0].t).toBeNull();
    expect((await client.query(`SELECT count(*)::int AS n FROM talents`)).rows[0].n).toBe(0);
  });

  it('passes the database part of the ops probe as tahub_ops_ro, and fails it as tahub_app (TC-150 e)', async () => {
    const probeAs = async (role: string) => {
      const c = new pg.Client({ connectionString: url, options: `-c role=${role}` });
      await c.connect();
      try {
        return await opsDatabaseChecks({ sqlState: sqlStateRunner(c) });
      } finally {
        await c.end();
      }
    };
    expect((await probeAs('tahub_ops_ro')).filter((r) => !r.pass)).toEqual([]);
    expect((await probeAs('tahub_app')).filter((r) => !r.pass).map((r) => r.id)).toEqual(
      expect.arrayContaining(['e.select-talents', 'e.insert', 'e.delete']),
    );
  });

  it('tahub_ops_ro reads users and usage_counters only', async () => {
    for (const t of [...tables, '_prisma_migrations']) {
      const expected = t === 'users' || t === 'usage_counters' ? ['SELECT'] : [];
      expect([t, await privileges('tahub_ops_ro', t)]).toEqual([t, expected]);
    }
    expect(await as('tahub_ops_ro', 'SELECT count(*) FROM users')).toBeUndefined();
    expect(await as('tahub_ops_ro', 'SELECT count(*) FROM talents')).toBe('42501');
    expect(await as('tahub_ops_ro', 'DELETE FROM users')).toBe('42501');
    expect(await as('tahub_ops_ro', 'CREATE TABLE probe_tc150 (x int)')).toBe('42501');
  });

  it('tahub_backup reads everything pg_dump dumps and only adds rows to backup_runs', async () => {
    for (const t of [...tables, '_prisma_migrations']) {
      const expected = t === 'backup_runs' ? ['SELECT', 'INSERT'] : ['SELECT'];
      expect([t, await privileges('tahub_backup', t)]).toEqual([t, expected]);
    }
    expect(
      await as(
        'tahub_backup',
        `INSERT INTO backup_runs (run_date, kind, result, started_at, duration_ms)
         VALUES ('2026-12-01', 'dump', 'ok', now(), 1)`,
      ),
    ).toBeUndefined();
    expect(await as('tahub_backup', `UPDATE backup_runs SET result = 'ok'`)).toBe('42501');
    expect(await as('tahub_backup', 'DELETE FROM backup_runs')).toBe('42501');
    const seq = await client.query(
      `SELECT count(*)::int AS n FROM pg_sequences
        WHERE schemaname = 'public' AND NOT has_sequence_privilege('tahub_backup', 'public.' || quote_ident(sequencename), 'SELECT')`,
    );
    expect(seq.rows[0].n).toBe(0);
  });

  it('gives tables of later migrations the same rights by default', async () => {
    await client.query('CREATE TABLE later_table (id bigserial PRIMARY KEY)');
    try {
      expect(await privileges('tahub_app', 'later_table')).toEqual([
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
      ]);
      expect(await privileges('tahub_backup', 'later_table')).toEqual(['SELECT']);
      expect(await privileges('tahub_ops_ro', 'later_table')).toEqual([]);
      expect(await as('tahub_app', 'INSERT INTO later_table DEFAULT VALUES')).toBeUndefined();
    } finally {
      await client.query('DROP TABLE later_table');
    }
  });

  it('passes the grant check that infra/neon/setup.sh runs, and only with the grants in place', async () => {
    // The very text the setup sends to Neon after giving the roles their passwords.
    const check = readFileSync(
      join(process.cwd(), '..', '..', 'infra', 'neon', 'check-grants.sql'),
      'utf8',
    );
    await expect(client.query(check)).resolves.toBeDefined();
    await client.query('BEGIN');
    try {
      await client.query('REVOKE SELECT ON TABLE users FROM tahub_ops_ro');
      await expect(client.query(check)).rejects.toThrow(/grant check failed/);
    } finally {
      await client.query('ROLLBACK');
    }
  });
});
