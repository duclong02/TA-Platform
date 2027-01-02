#!/usr/bin/env node
// pnpm perf:db-size -- --env local|stg [--dump]                    (T-055, TC-102, P-04)
// Database, table and index sizes; size of a dump made as the backup job makes it; projection of
// the Neon Free limits. Limits come from the backend's own configuration (the values of the usage
// indicator), never from a constant here. local always dumps; stg only with --dump (a dump costs
// Neon egress), otherwise the last backup run's recorded size is used.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from '../env.ts';
import { machine, parseArgs, perfDatabaseUrl, report, round, table, withDb } from './lib.ts';
import {
  ADR_APP_BYTES_PER_REQUEST,
  ADR_APP_REQUESTS_PER_DAY,
  ALERT_SHARE,
  project,
} from './projection.ts';

const P04_SHARE = 0.8;
const COMPUTE_UNITS = 0.25; // ADR-0009: production runs at a fixed 0.25 CU on Free

const args = parseArgs(process.argv.slice(2), ['dump']);
const url = perfDatabaseUrl(args.env);

/** The limits, read as the backend reads them (same environment variables and defaults). */
async function limits(): Promise<{ db: number; egress: number; cu: number }> {
  const module = pathToFileURL(join(REPO_ROOT, 'apps/backend/dist/config/config.js')).href;
  const { loadConfig } = (await import(module)) as {
    loadConfig: (env: NodeJS.ProcessEnv) => {
      freeDbLimitBytes: number;
      neonEgressLimitBytes: number;
      neonCuHoursLimit: number;
    };
  };
  const c = loadConfig({ ...process.env, APP_ENV: 'ci' });
  return { db: c.freeDbLimitBytes, egress: c.neonEgressLimitBytes, cu: c.neonCuHoursLimit };
}

/** pg_dump to stdout, only counted. */
function dumpBytes(format: string[]): Promise<number> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const child = spawn('pg_dump', [...format, '--no-owner'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        PATH: process.env.PATH,
        PGHOST: u.hostname,
        PGPORT: u.port || '5432',
        PGUSER: decodeURIComponent(u.username),
        PGPASSWORD: decodeURIComponent(u.password),
        PGDATABASE: u.pathname.slice(1),
        ...(u.searchParams.get('sslmode')
          ? { PGSSLMODE: u.searchParams.get('sslmode') as string, PGSSLROOTCERT: 'system' }
          : {}),
      },
    });
    let n = 0;
    child.stdout.on('data', (c: Buffer) => (n += c.length));
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve(n) : reject(new Error(`pg_dump exit ${code}`)),
    );
  });
}

const limit = await limits();
const mib = (b: number): number => round(b / 2 ** 20, 1);
const pct = (share: number): string => `${round(share * 100, 1)}%`;

const measured = await withDb(url, async (db) => {
  const one = async (sql: string): Promise<number> =>
    Number((await db.query<{ v: string | null }>(sql)).rows[0]?.v ?? 0);
  const tables = await db.query<{ name: string; rows: string; heap: string; indexes: string }>(
    `SELECT c.relname AS name, c.reltuples::bigint AS rows,
            pg_table_size(c.oid) AS heap, pg_indexes_size(c.oid) AS indexes
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND n.nspname = 'public'
     ORDER BY pg_total_relation_size(c.oid) DESC`,
  );
  const indexes = await db.query<{ name: string; bytes: string }>(
    `SELECT indexrelname AS name, pg_relation_size(indexrelid) AS bytes
     FROM pg_stat_user_indexes ORDER BY pg_relation_size(indexrelid) DESC LIMIT 8`,
  );
  return {
    talents: await one('SELECT count(*) AS v FROM talents'),
    database: await one('SELECT pg_database_size(current_database()) AS v'),
    lastRaw: await one(
      `SELECT raw_bytes AS v FROM backup_runs WHERE kind = 'dump' AND result = 'ok'
       ORDER BY id DESC LIMIT 1`,
    ),
    tables: tables.rows,
    indexes: indexes.rows,
  };
});
if (measured.talents === 0) throw new Error('no talents: run perf:seed first');

let raw = measured.lastRaw;
let compressed: number | null = null;
let dumpNote = 'raw size of the last successful backup run (backup_runs.raw_bytes)';
if (args.env === 'local' || args.has('dump')) {
  compressed = await dumpBytes(['--format=custom', '--compress=9']);
  // As run-backup.ts counts it: the uncompressed script stands for what crossed the network.
  raw = await dumpBytes(['--format=plain']);
  dumpNote = 'measured now with pg_dump (custom, compress 9; raw = uncompressed plain script)';
}
if (raw === 0) throw new Error('no dump size: run with --dump');

const p = project({
  dumpRawBytes: raw,
  egressLimitBytes: limit.egress,
  cuHoursLimit: limit.cu,
  computeUnits: COMPUTE_UNITS,
});
const dbShare = measured.database / limit.db;
const failed = dbShare > P04_SHARE;
const findings: string[] = [];
if (failed) findings.push(`database size is above ${pct(P04_SHARE)} of the limit (P-04)`);
if (p.share30 >= ALERT_SHARE)
  findings.push(
    `egress projection (dump x 30) is ${pct(p.share30)}, at or above the ${pct(ALERT_SHARE)} alert level: upgrade decision for the user (Q-047)`,
  );
else if (p.share22 >= ALERT_SHARE)
  findings.push(`egress projection (dump x 22) is ${pct(p.share22)}, above the alert level`);

const body = [
  await machine(url),
  `Talents: ${measured.talents}. Database ${mib(measured.database)} MiB = **${pct(dbShare)}** of the configured limit ${mib(limit.db)} MiB (P-04: at most ${pct(P04_SHARE)}); ${round(measured.database / measured.talents / 1024, 1)} KiB per talent including the empty schema.`,
  table(
    ['table', 'rows (estimate)', 'table MiB', 'index MiB'],
    measured.tables
      .filter((t) => Number(t.heap) + Number(t.indexes) > 256 * 1024)
      .map((t) => [t.name, t.rows, mib(Number(t.heap)), mib(Number(t.indexes))]),
  ),
  table(
    ['largest index', 'MiB'],
    measured.indexes.map((i) => [i.name, mib(Number(i.bytes))]),
  ),
  `Dump: ${dumpNote}: raw **${mib(raw)} MiB**${compressed === null ? '' : `, stored ${mib(compressed)} MiB`}; ${round(raw / measured.talents / 1024, 1)} KiB raw per talent.`,
  table(
    ['projected monthly egress', 'MiB', `share of ${mib(limit.egress)} MiB`],
    [
      [
        `dump every day (x 30) + application ${mib(p.appBytes)} MiB`,
        mib(p.dumps30 + p.appBytes),
        pct(p.share30),
      ],
      [
        'dump on 22 changed days (ADR-0012) + application',
        mib(p.dumps22 + p.appBytes),
        pct(p.share22),
      ],
    ],
  ),
  `Application traffic is the ADR-0012 assumption (${ADR_APP_REQUESTS_PER_DAY} requests a day of ${ADR_APP_BYTES_PER_REQUEST} B), not a measurement.`,
  `CU-hours: at ${COMPUTE_UNITS} CU the limit of ${limit.cu} CU-hours is reached by ${round(p.hoursPerDayAtLimit, 1)} active hours a day over 30 days, the ${pct(ALERT_SHARE)} alert by ${round(p.hoursPerDayAtAlert, 1)}. Active hours are not measured here; only the Neon consumption API on staging gives them.`,
  args.env === 'local'
    ? 'Local sizes are not Neon storage: Neon also counts history (WAL) and its own overhead.'
    : '',
  findings.length === 0 ? 'Findings: none.' : `Findings: ${findings.join('; ')}.`,
]
  .filter(Boolean)
  .join('\n\n');
const file = report(args.env, `TC-102 size and projection, ${measured.talents} talents`, body);
console.log(body);
console.log(`perf:db-size: written to ${file}`);
process.exit(failed ? 1 : 0);
