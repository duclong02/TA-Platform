#!/usr/bin/env node
// pnpm stack:up [-- --no-build] [--compose|--local]   (T-011)
// Prepares everything the E2E run needs that is not started by Playwright itself:
//   1. Postgres: an already-running server is used as is. Otherwise `--local` (default when
//      `pg_ctlcluster` exists) starts the host cluster, and `--compose` (default otherwise, the CI
//      path of T-009) runs `docker compose up` for postgres + mailpit from infra/docker-compose.yml.
//   2. A fresh database E2E_DB_NAME (default tahub_e2e) with every migration applied in order.
//   3. Mail: with E2E_MAIL_SOURCE=mailpit, Mailpit is reported as running or not (a warning, not
//      an error: the health smoke needs no mail). The default source, the backend's test inbox,
//      and capture-dir need nothing here (src/env.ts MAIL_SOURCE).
//   4. The two build outputs the servers run: apps/backend/dist/main.js and apps/frontend/out/.
// The backend and the Worker (`wrangler dev`) are started by `pnpm e2e` (playwright webServer).
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import {
  E2E_DB_NAME,
  MAIL_DIR,
  MAIL_SOURCE,
  MAILPIT_URL,
  PG_ADMIN_URL,
  REPO_ROOT,
  databaseUrl,
} from '../env.ts';
import { MailpitClient } from '../mailpit.ts';

const MIGRATIONS_DIR = join(REPO_ROOT, 'apps/backend/prisma/migrations');
const COMPOSE_FILE = join(REPO_ROOT, 'infra/docker-compose.yml');

const log = (msg: string): void => console.log(`stack:up: ${msg}`);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function has(cmd: string): boolean {
  return spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }).status === 0;
}

async function pgReachable(): Promise<boolean> {
  const c = new pg.Client({ connectionString: PG_ADMIN_URL, connectionTimeoutMillis: 2000 });
  try {
    await c.connect();
    await c.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}

async function waitForPg(timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await pgReachable()) return;
    await sleep(500);
  }
  throw new Error(`Postgres not reachable at ${redact(PG_ADMIN_URL)} after ${timeoutMs} ms`);
}

/** Never print the password part of a URL. */
function redact(url: string): string {
  const u = new URL(url);
  if (u.password) u.password = '***';
  return u.toString();
}

function startLocalCluster(): void {
  const out = execFileSync('pg_lsclusters', ['--no-header'], { encoding: 'utf8' });
  const first = out.split('\n').find((l) => l.trim() !== '');
  if (!first) throw new Error('pg_lsclusters lists no cluster');
  const [version, name] = first.trim().split(/\s+/);
  log(`starting local cluster ${version}/${name} (pg_ctlcluster)`);
  execFileSync('pg_ctlcluster', [version as string, name as string, 'start'], { stdio: 'inherit' });
}

function composeUp(): void {
  log('starting postgres + mailpit with docker compose');
  execFileSync(
    'docker',
    ['compose', '-f', COMPOSE_FILE, 'up', '-d', '--wait', 'postgres', 'mailpit'],
    {
      stdio: 'inherit',
    },
  );
}

async function freshDatabase(): Promise<number> {
  if (!/^[a-z_][a-z0-9_]*$/.test(E2E_DB_NAME)) throw new Error('E2E_DB_NAME: [a-z0-9_] only');
  const admin = new pg.Client({ connectionString: PG_ADMIN_URL });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${E2E_DB_NAME}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${E2E_DB_NAME}"`);
  } finally {
    await admin.end();
  }
  const migrations = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const db = new pg.Client({ connectionString: databaseUrl() });
  await db.connect();
  try {
    for (const name of migrations) {
      const sql = readFileSync(join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8');
      await db.query('BEGIN');
      try {
        await db.query(sql);
        await db.query('COMMIT');
      } catch (e) {
        await db.query('ROLLBACK');
        throw new Error(`migration ${name} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await db.end();
  }
  return migrations.length;
}

function build(filter: string): void {
  log(`building ${filter}`);
  execFileSync('pnpm', ['--filter', filter, 'build'], { cwd: REPO_ROOT, stdio: 'inherit' });
}

async function main(argv: string[]): Promise<number> {
  const args = argv.filter((a, i) => !(a === '--' && i === 0));
  let mode: 'auto' | 'local' | 'compose' = 'auto';
  let doBuild = true;
  for (const a of args) {
    if (a === '--local') mode = 'local';
    else if (a === '--compose') mode = 'compose';
    else if (a === '--no-build') doBuild = false;
    else {
      console.error(
        `stack:up: unknown argument ${a}\nusage: stack:up [--local|--compose] [--no-build]`,
      );
      return 2;
    }
  }

  let usedCompose = false;
  if (await pgReachable()) {
    log(`Postgres already running at ${redact(PG_ADMIN_URL)}`);
  } else {
    const useLocal = mode === 'local' || (mode === 'auto' && has('pg_ctlcluster'));
    if (useLocal) startLocalCluster();
    else {
      composeUp();
      usedCompose = true;
    }
    await waitForPg(30_000);
    log(`Postgres reachable at ${redact(PG_ADMIN_URL)}`);
  }
  const n = await freshDatabase();
  log(`database ${E2E_DB_NAME} recreated, ${n} migration(s) applied`);

  const mail = new MailpitClient(MAILPIT_URL);
  if (MAIL_SOURCE === 'test-inbox') {
    log(`mail source test-inbox: the backend serves captured mail at ${MAILPIT_URL}`);
  } else if (MAIL_SOURCE === 'capture-dir') {
    log(`mail source capture-dir: the backend writes captured mail to ${MAIL_DIR}`);
  } else if (await mail.isAvailable()) log(`Mailpit running at ${MAILPIT_URL}`);
  else {
    log(
      `WARNING Mailpit not reachable at ${MAILPIT_URL}${usedCompose ? '' : ' (not started: no compose stack)'}; ` +
        'tests that read mail will fail, the @smoke health test does not need it',
    );
  }

  if (doBuild) {
    build('@tahub/backend');
    build('@tahub/frontend');
  } else log('--no-build: using the existing apps/backend/dist and apps/frontend/out');
  log('ready; run `pnpm e2e` (it starts the backend and `wrangler dev`)');
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`stack:up: ${(e as Error).message}`);
    process.exit(1);
  },
);
