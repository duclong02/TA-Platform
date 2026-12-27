// Shared parts of the performance scripts (T-055, also T-072/T-073 runs): targets (`--env
// local|stg`), a backend of their own for local runs, a session, percentiles and the report file.
// Synthetic data only. Local numbers are never the release gate.
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { BACKEND_MAIN, REPO_ROOT, databaseUrl, gitSha } from '../env.ts';

export type EnvName = 'local' | 'stg';

export interface Args {
  env: EnvName;
  get: (name: string) => string | undefined;
  has: (name: string) => boolean;
  num: (name: string, fallback: number) => number;
  /** "90s", "5m" or plain seconds. */
  seconds: (name: string, fallback: number) => number;
}

export function parseArgs(argv: string[], known: readonly string[]): Args {
  const flags = new Map<string, string>();
  const list = argv.filter((a) => a !== '--');
  for (let i = 0; i < list.length; i++) {
    const a = list[i] as string;
    if (!a.startsWith('--') || !['env', ...known].includes(a.slice(2))) {
      throw new Error(
        `unknown argument ${a}; known: --env ${known.map((k) => `--${k}`).join(' ')}`,
      );
    }
    const next = list[i + 1];
    if (next === undefined || next.startsWith('--')) flags.set(a.slice(2), 'true');
    else flags.set(a.slice(2), list[++i] as string);
  }
  const env = flags.get('env') ?? 'local';
  if (env !== 'local' && env !== 'stg') throw new Error('--env must be local or stg');
  const num = (name: string, fallback: number): number => {
    const v = flags.get(name);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a number`);
    return n;
  };
  return {
    env,
    get: (n) => flags.get(n),
    has: (n) => flags.has(n),
    num,
    seconds: (name, fallback) => {
      const v = flags.get(name);
      if (v === undefined) return fallback;
      const m = /^(\d+(?:\.\d+)?)(s|m)?$/.exec(v);
      if (!m) throw new Error(`--${name} must look like 90s or 5m`);
      return Number(m[1]) * (m[2] === 'm' ? 60 : 1);
    },
  };
}

export const PERF_DB_NAME = process.env.PERF_DB_NAME ?? 'tahub_perf';

/** local: the database `tahub_perf` on the local server; stg: PERF_DATABASE_URL (direct URL). */
export function perfDatabaseUrl(env: EnvName): string {
  if (env === 'local') return databaseUrl(PERF_DB_NAME);
  const url = process.env.PERF_DATABASE_URL;
  if (!url) throw new Error('--env stg needs PERF_DATABASE_URL (the direct Neon URL of staging)');
  if (/prod/i.test(url)) throw new Error('PERF_DATABASE_URL looks like production: refused');
  return url;
}

export async function withDb<T>(url: string, fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

export interface Api {
  /** Origin that serves /api/v1. */
  base: string;
  /** Sent with every call (Origin, and the proxy secret when calling the backend directly). */
  headers: Record<string, string>;
  /** local only: time from process start to the first answered getHealth. */
  startMs?: number;
  stop: () => Promise<void>;
}

const RESULTS = join(REPO_ROOT, 'test-results', 'perf');
export const BACKEND_LOG = join(RESULTS, 'backend.log');

/**
 * local: starts apps/backend/dist (built by `pnpm stack:up`) on its own port with the perf
 * database. stg: PERF_BASE_URL (the app origin, through the Worker), or the run.app address with
 * PERF_PROXY_AUTH.
 */
export async function openApi(env: EnvName): Promise<Api> {
  if (env === 'stg') {
    const base = process.env.PERF_BASE_URL?.replace(/\/$/, '');
    if (!base) throw new Error('--env stg needs PERF_BASE_URL (the staging app origin)');
    const headers: Record<string, string> = {
      Origin: process.env.PERF_ORIGIN ?? new URL(base).origin,
    };
    if (process.env.PERF_PROXY_AUTH) headers['X-Proxy-Auth'] = process.env.PERF_PROXY_AUTH;
    return { base, headers, stop: () => Promise.resolve() };
  }
  if (!existsSync(BACKEND_MAIN)) throw new Error('backend not built: run `pnpm stack:up` first');
  const port = Number(process.env.PERF_PORT ?? 18090);
  const base = `http://127.0.0.1:${port}`;
  const origin = 'https://perf.localhost';
  const proxy = `perf-${randomBytes(24).toString('hex')}`;
  const dir = mkdtempSync(join(tmpdir(), 'tahub-perf-'));
  const secretsFile = join(dir, 'secrets.json');
  writeFileSync(
    secretsFile,
    JSON.stringify({ proxyAuthKeys: [proxy], databaseUrl: perfDatabaseUrl('local') }),
    { mode: 0o600 },
  );
  mkdirSync(RESULTS, { recursive: true });
  const log = openSync(BACKEND_LOG, 'a');
  const started = performance.now();
  const child: ChildProcess = spawn(process.execPath, [BACKEND_MAIN], {
    stdio: ['ignore', log, log],
    env: {
      PATH: process.env.PATH,
      APP_ENV: 'ci',
      ROLE: 'api',
      PORT: String(port),
      SECRETS_FILE: secretsFile,
      FRONTEND_ORIGIN: origin,
      GIT_SHA: gitSha(),
      EMAIL_ADAPTER: 'capture',
      STORAGE_LOCAL_DIR: join(RESULTS, 'storage'),
      STORAGE_PUBLIC_ORIGIN: base,
      LOG_LEVEL: 'info',
      ...(process.env.PHOTO_TOOLS ? { PHOTO_TOOLS: process.env.PHOTO_TOOLS } : {}),
    },
  });
  const stop = async (): Promise<void> => {
    if (child.exitCode === null) {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill('SIGTERM');
      await gone;
    }
    rmSync(dir, { recursive: true, force: true });
  };
  const headers = { Origin: origin, 'X-Proxy-Auth': proxy };
  for (;;) {
    if (child.exitCode !== null) throw new Error(`backend exited: see ${RESULTS}/backend.log`);
    try {
      if ((await fetch(`${base}/api/v1/health`, { headers })).status === 200) break;
    } catch {
      // not listening yet
    }
    if (performance.now() - started > 60_000) {
      await stop();
      throw new Error('backend did not start within 60 s');
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return { base, headers, startMs: performance.now() - started, stop };
}

export const PERF_USER = 'perf-load@example.test';

/**
 * A session cookie for the load user, written straight into the database (no mail needed, also on
 * staging). PERF_SESSION_COOKIE overrides it.
 */
export async function sessionCookie(url: string): Promise<string> {
  if (process.env.PERF_SESSION_COOKIE) return process.env.PERF_SESSION_COOKIE;
  const value = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(value, 'utf8').digest();
  await withDb(url, async (db) => {
    const user = await db.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, status, updated_at)
       VALUES ($1, 'Perf Load (synthetic)', 'RECRUITER', 'active', now())
       ON CONFLICT (email) DO UPDATE SET status = 'active'
       RETURNING id`,
      [PERF_USER],
    );
    await db.query(
      `INSERT INTO sessions (id_hash, user_id, expires_at)
       VALUES ($1, $2, now() + interval '3 hours')`,
      [hash, user.rows[0]!.id],
    );
  });
  return `__Host-tahub_session=${value}`;
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] as number;
}

/** How many of `n` uploads are text PDF, DOC/DOCX, scanned PDF and photo capture (P-02). */
export function mixOf(n: number): { text: number; office: number; scan: number; photo: number } {
  const office = Math.round(n * 0.05);
  const image = Math.round(n * 0.15);
  const photo = Math.floor(image / 2);
  return { text: n - office - image, office, scan: image - photo, photo };
}

export const round = (n: number, digits = 0): number => Number(n.toFixed(digits));

export function table(head: string[], rows: (string | number)[][]): string {
  const line = (cells: (string | number)[]): string => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

/** Appends a section to docs/test/perf/<env>-<date>.md (created with its header). */
export function report(env: EnvName, title: string, body: string): string {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(),
  );
  const dir = join(REPO_ROOT, 'docs', 'test', 'perf');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${env}-${date}.md`);
  if (!existsSync(file) || readFileSync(file, 'utf8') === '') {
    const banner =
      env === 'local'
        ? '**LOCAL run. Not the release gate.** The gate of TC-104, TC-102, TC-068 and TC-070 is the staging run (Cloud Run, Neon, R2, Cloud Tasks).'
        : '**STAGING run.**';
    writeFileSync(file, `# Performance raw numbers, ${env}, ${date}\n\n${banner}\n`);
  }
  appendFileSync(
    file,
    `\n## ${title}\n\nRun at ${new Date().toISOString()}, commit ${gitSha()}.\n\n${body}\n`,
  );
  return file;
}

export function machine(dbUrl: string): Promise<string> {
  return withDb(dbUrl, async (db) => {
    const v = await db.query<{ server_version: string }>('SHOW server_version');
    let node = process.version;
    try {
      node += `, ${execFileSync('uname', ['-sr'], { encoding: 'utf8' }).trim()}`;
    } catch {
      // no uname
    }
    return `Machine: ${cpus().length} CPU (${cpus()[0]?.model.trim()}), ${round(totalmem() / 2 ** 30, 1)} GiB RAM; PostgreSQL ${v.rows[0]?.server_version}; Node ${node}.`;
  });
}
