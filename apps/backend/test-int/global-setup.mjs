// Creates a fresh database, applies prisma/migrations with `prisma migrate deploy` (the same
// command CI runs, ADR-0013) and hands its URL to the tests as INT_DATABASE_URL.
//
// INT_MIGRATOR=sql (sandbox fallback only, for machines that cannot download Prisma's schema
// engine): applies the same migration.sql files in order, one transaction each, and records them
// in _prisma_migrations exactly as `migrate deploy` does (name, sha256 checksum, finished_at,
// applied_steps_count), so a later `prisma migrate deploy` sees them as applied.
import { URL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  adminUrl,
  checksum,
  dropDatabase,
  migrationFiles,
  newDatabaseName,
  testDatabaseUrl,
} from './db.mjs';

const backendDir = fileURLToPath(new URL('..', import.meta.url));

async function applyWithSql(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      "id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL,
      "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT,
      "rolled_back_at" TIMESTAMPTZ, "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
    for (const m of migrationFiles()) {
      await client.query('BEGIN');
      await client.query(m.sql);
      await client.query(
        `INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
         VALUES (gen_random_uuid()::text, $1, now(), $2, 1)`,
        [checksum(m.sql), m.name],
      );
      await client.query('COMMIT');
    }
  } finally {
    await client.end();
  }
}

export default async function globalSetup() {
  const name = newDatabaseName();
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  // Every session of the test database uses UTC, as on Neon and in CI. A local cluster set to
  // another zone (e.g. Asia/Ho_Chi_Minh) otherwise shifts timestamps by the offset.
  await admin.query(`ALTER DATABASE "${name}" SET timezone TO 'UTC'`);
  await admin.end();
  const url = testDatabaseUrl(name);

  const migrator = process.env.INT_MIGRATOR ?? 'prisma';
  try {
    await migrate(migrator, url);
  } catch (e) {
    await dropDatabase(name); // jest skips the teardown when the setup fails
    throw e;
  }
  console.log(`\n[int] database ${name} migrated with ${migrator}`);
  process.env.INT_DATABASE_NAME = name;
  process.env.INT_DATABASE_URL = url;
  process.env.INT_MIGRATOR_USED = migrator;
  // Migration 0010 creates the runtime roles only if the migrating role may (see the migration).
  const check = new pg.Client({ connectionString: url });
  await check.connect();
  const roles = await check.query(
    `SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN ('tahub_app', 'tahub_ops_ro', 'tahub_backup')`,
  );
  await check.end();
  process.env.INT_RUNTIME_ROLES = String(roles.rows[0].n === 3);
  if (roles.rows[0].n !== 3)
    console.warn('[int] runtime roles absent (no CREATEROLE): runtime-roles.int-spec is skipped');
}

async function migrate(migrator, url) {
  if (migrator === 'sql') {
    await applyWithSql(url);
  } else {
    const r = spawnSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: backendDir,
      env: { ...process.env, DATABASE_URL_UNPOOLED: url },
      encoding: 'utf8',
    });
    if (r.status !== 0) {
      throw new Error(`prisma migrate deploy failed:\n${r.stdout}\n${r.stderr}`);
    }
  }
}
