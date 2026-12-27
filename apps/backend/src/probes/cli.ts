// Probe entry point of the backend image (T-010; TEST_PLAN section 11.3 item 11): wires the worker
// (TC-149) and ops (TC-150) boundary probes to the metadata server, the mounted secret and the
// database. Used only by the staging jobs `tahub-probe-<runtime>-stg`; no traffic and no route.
// Exit 0 = every check passed, 1 = a check failed, 2 = wrong usage or configuration (nothing ran).
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { METADATA_TOKEN_URL } from '../users/ops-refresh.js';
import { runOpsBoundaryProbe } from './ops-boundary.js';
import {
  runWorkerBoundaryProbe,
  type CheckResult,
  type ProbeDeps,
  type ProbeInput,
} from './worker-boundary.js';

/** The probes that exist, by `--probe=` value, with the test case their lines name. */
const PROBES = {
  worker: { id: 'tc149', run: runWorkerBoundaryProbe },
  ops: { id: 'tc150', run: runOpsBoundaryProbe },
} as const;

export type ProbeName = keyof typeof PROBES;

export interface CliIo {
  print(line: string): void;
  run(
    probe: ProbeName,
    input: ProbeInput,
    env: Record<string, string | undefined>,
  ): Promise<CheckResult[]>;
}

const REQUIRED = [
  'SECRETS_FILE',
  'R2_ACCOUNT_ID',
  'STORAGE_BUCKET',
  'PROBE_PROJECT_ID',
  'PROBE_REGION',
  'PROBE_BILLING_ACCOUNT',
  'PROBE_NEON_PROJECT_ID',
  'PROBE_BACKUPS_BUCKET',
  'PROBE_OPS_BUCKET',
] as const;

function probeInput(env: Record<string, string | undefined>): ProbeInput {
  const get = (k: (typeof REQUIRED)[number]) => env[k] as string;
  return {
    env: 'stg',
    projectId: get('PROBE_PROJECT_ID'),
    region: get('PROBE_REGION'),
    billingAccount: get('PROBE_BILLING_ACCOUNT'),
    neonProjectId: get('PROBE_NEON_PROJECT_ID'),
    r2Endpoint: `https://${get('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
    buckets: {
      cv: get('STORAGE_BUCKET'),
      backups: get('PROBE_BACKUPS_BUCKET'),
      ops: get('PROBE_OPS_BUCKET'),
    },
  };
}

export async function runProbeCli(
  args: readonly string[],
  env: Record<string, string | undefined>,
  io: CliIo,
): Promise<number> {
  // The api and backup probe jobs exist too; their checks come with TC-148.
  const name = args.length === 1 ? /^--probe=(worker|ops)$/.exec(args[0] as string)?.[1] : null;
  const probe = name ? PROBES[name as ProbeName].id : 'probe';
  const usage = (problem: string) => {
    io.print(JSON.stringify({ probe, error: problem }));
    return 2;
  };
  if (!name) return usage('usage: --probe=worker or --probe=ops');
  if (env.APP_ENV !== 'staging') return usage('staging only (APP_ENV)');
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length > 0) return usage(`missing ${missing.join(', ')}`);

  const results = await io.run(name as ProbeName, probeInput(env), env);
  for (const { id, expected, got, pass } of results)
    io.print(JSON.stringify({ probe, id, expected, got, pass }));
  const failed = results.filter((r) => !r.pass).length;
  io.print(JSON.stringify({ probe, checks: results.length, failed }));
  return failed === 0 && results.length > 0 ? 0 : 1;
}

/** The secret file first, then every other file mounted beside it. */
export function readMountedFiles(secretsFile: string): string[] {
  const out = [readFileSync(secretsFile, 'utf8')];
  const walk = (dir: string, depth: number) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      // Secret volumes are symlinks into hidden `..data` directories: follow the visible names only.
      if (name.startsWith('..') || path === secretsFile) continue;
      const s = statSync(path);
      if (s.isDirectory() && depth < 3) walk(path, depth + 1);
      else if (s.isFile() && s.size <= 65_536) out.push(readFileSync(path, 'utf8'));
    }
  };
  walk(dirname(secretsFile), 0);
  return out;
}

/** One statement in its own transaction, always rolled back; returns its SQLSTATE if it failed. */
export function sqlStateRunner(client: pg.Client): ProbeDeps['sqlState'] {
  return async (sql) => {
    await client.query('BEGIN');
    try {
      // DROP and ALTER take exclusive locks: give up rather than queue behind the application.
      await client.query("SET LOCAL lock_timeout = '3s'");
      await client.query(sql);
      return undefined;
    } catch (e) {
      return (e as { code?: string }).code ?? 'unknown';
    } finally {
      await client.query('ROLLBACK');
    }
  };
}

/** The real dependencies: metadata server, mounted files, the database URL of the secret. */
export async function runOnCloud(
  probe: ProbeName,
  input: ProbeInput,
  env: Record<string, string | undefined>,
): Promise<CheckResult[]> {
  const files = readMountedFiles(env.SECRETS_FILE as string);
  const { databaseUrl } = JSON.parse(files[0] as string) as { databaseUrl?: string };
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 15_000 });
  let connected = false;
  try {
    await client.connect();
    connected = true;
  } catch {
    // Every database check then reports "no connection" and fails.
  }
  try {
    return await PROBES[probe].run(input, {
      fetch: (url, init) => fetch(url, init),
      accessToken: async () => {
        const res = await fetch(METADATA_TOKEN_URL, {
          headers: { 'Metadata-Flavor': 'Google' },
          signal: AbortSignal.timeout(5_000),
        });
        const body = (await res.json()) as { access_token?: string };
        return body.access_token ?? '';
      },
      mountedFiles: async () => files,
      environment: env,
      sqlState: connected
        ? sqlStateRunner(client)
        : async () => {
            throw new Error('not connected');
          },
      now: () => new Date(),
      newId: () => randomUUID(),
    });
  } finally {
    if (connected) await client.end();
  }
}
