// Shared by the integration global setup/teardown. Synthetic local credentials only.
import { URL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import pg from 'pg';

/** A Postgres role that may create databases (the compose default; override for other servers). */
export const adminUrl =
  process.env.INT_DATABASE_ADMIN_URL ?? 'postgresql://tahub:tahub@127.0.0.1:5432/postgres';

export const migrationsDir = fileURLToPath(new URL('../prisma/migrations', import.meta.url));

export function testDatabaseUrl(name) {
  const u = new URL(adminUrl);
  u.pathname = `/${name}`;
  return u.toString();
}

export function newDatabaseName() {
  return `tahub_it_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

export function migrationFiles() {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .map((name) => ({
      name,
      sql: readFileSync(join(migrationsDir, name, 'migration.sql'), 'utf8'),
    }));
}

export const checksum = (sql) => createHash('sha256').update(sql).digest('hex');

export async function dropDatabase(name) {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}
