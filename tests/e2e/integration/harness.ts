// What the job specs stand on (T-048): scratch databases with the real migrations, synthetic rows,
// the local storage layout, captured mail, and HTTP stubs for Neon, Cloud Monitoring, the metadata
// server and Cloudflare. No real service is called and every value is synthetic.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PG_ADMIN_URL, REPO_ROOT } from '../src/env.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = join(REPO_ROOT, 'apps/backend/prisma/migrations');

export const BACKUP_BUCKET = 'tahub-ci-backups';
export const OPS_BUCKET = 'tahub-ci-ops';
/** Large enough that the size of a scratch dump never moves a percentage. */
export const EGRESS_LIMIT = 100_000_000_000;

export const ADMINS = ['admin.one', 'admin.two', 'admin.three'].map((n) => `${n}@example.test`);
/** Users who must never get an alert (TC-124, Q-049). */
export const OTHERS = [
  ['invited.admin', 'ADMIN', 'invited'],
  ['former.admin', 'ADMIN', 'deactivated'],
  ['recruiter.one', 'RECRUITER', 'active'],
  ['recruiter.two', 'RECRUITER', 'active'],
] as const;

export const url = (database: string): string => {
  const u = new URL(PG_ADMIN_URL);
  u.pathname = `/${database}`;
  return u.toString();
};
/** A database URL nothing listens on: any query fails the job. */
export const UNREACHABLE_DB = 'postgresql://nobody:x@127.0.0.1:1/none';

async function admin(sql: string): Promise<pg.QueryResult> {
  const c = new pg.Client({ connectionString: PG_ADMIN_URL });
  await c.connect();
  try {
    return await c.query(sql);
  } finally {
    await c.end();
  }
}

export async function databaseNames(): Promise<string[]> {
  const r = await admin('SELECT datname FROM pg_database ORDER BY datname');
  return r.rows.map((x: { datname: string }) => x.datname);
}

/** A migrated database to clone per case (same SQL, same order as `prisma migrate deploy`). */
export async function createTemplate(): Promise<string> {
  const name = `tahub_jobs_tpl_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  await admin(`CREATE DATABASE "${name}"`);
  const c = new pg.Client({ connectionString: url(name) });
  await c.connect();
  try {
    const dirs = readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    for (const d of dirs) await c.query(readFileSync(join(MIGRATIONS, d, 'migration.sql'), 'utf8'));
  } finally {
    await c.end();
  }
  return name;
}

export async function dropDatabase(name: string): Promise<void> {
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
}

/** The night of day `n` of December 2026: 02:05 Asia/Ho_Chi_Minh, when backup-daily fires. */
export const night = (n: number): string =>
  new Date(Date.UTC(2026, 11, n - 1, 19, 5)).toISOString();
/** `hour`:00 ICT on day `n` of December 2026. */
export const at = (n: number, hour: number): string =>
  new Date(Date.UTC(2026, 11, n, hour - 7, 0)).toISOString();
export const day = (n: number): string => `2026-12-${String(n).padStart(2, '0')}`;
export const dumpKey = (n: number): string => `daily/${day(n)}.dump`;
export const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

export interface Mail {
  to: string[];
  subject: string;
  text: string;
}

export interface NeonReading {
  status: number;
  dataTransferBytes: number;
  computeTimeSeconds: number;
  periodStart: string;
  periodEnd: string;
}

export interface Call {
  method: string;
  path: string;
  body: string;
  authorization: string;
}

export interface Stubs {
  url: string;
  neon: NeonReading;
  calls: Call[];
  close(): Promise<void>;
}

/** One server for the four external APIs (paths do not overlap). */
export async function startStubs(): Promise<Stubs> {
  const stubs: Stubs = {
    url: '',
    calls: [],
    neon: {
      status: 200,
      dataTransferBytes: 0,
      computeTimeSeconds: 0,
      periodStart: '2026-12-01T00:00:00Z',
      periodEnd: '2027-01-01T00:00:00Z',
    },
    close: async () => undefined,
  };
  const slots = Array.from({ length: 10 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return {
      name: `projects/tahub-ci/notificationChannels/${1000 + i}`,
      type: 'email',
      displayName: `tahub-admin-${n}`,
      labels: { email_address: `slot${n}@example.test` },
      userLabels: { tahub: 'admin' },
      enabled: false,
    };
  });
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d.toString()));
    req.on('end', () => {
      const path = (req.url ?? '/').split('?')[0] as string;
      stubs.calls.push({
        method: req.method ?? '',
        path,
        body,
        authorization: req.headers.authorization ?? '',
      });
      const send = (status: number, json: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (/\/projects\/[^/]+$/.test(path) && path.startsWith('/neon/')) {
        const n = stubs.neon;
        return send(n.status, {
          project: {
            id: 'tahub-ci',
            data_transfer_bytes: n.dataTransferBytes,
            compute_time_seconds: n.computeTimeSeconds,
            consumption_period_start: n.periodStart,
            consumption_period_end: n.periodEnd,
          },
        });
      }
      if (path.startsWith('/computeMetadata/'))
        return send(200, { access_token: 'stub-token', expires_in: 3600, token_type: 'Bearer' });
      if (path.startsWith('/client/v4/graphql'))
        return send(200, {
          data: {
            viewer: { accounts: [{ workersInvocationsAdaptive: [{ sum: { requests: 12 } }] }] },
          },
        });
      if (path.endsWith('/notificationChannels')) return send(200, { notificationChannels: slots });
      if (path.includes('/notificationChannels/'))
        return send(200, slots.find((s) => path.endsWith(s.name)) ?? {});
      if (path.endsWith('/timeSeries')) return send(200, { timeSeries: [] });
      return send(404, { error: 'unknown stub path' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  stubs.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stubs.close = () => new Promise<void>((r) => server.close(() => r()));
  return stubs;
}

export interface Stored {
  key: string;
  bytes: number;
  sha256: string;
}

export const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** One case: its own database, storage folder, mail folder, pg_dump double and stubs. */
export class World {
  readonly database: string;
  readonly dir: string;
  readonly db: pg.Client;
  readonly stubs: Stubs;
  private readonly seenMail = new Set<string>();

  private constructor(database: string, dir: string, db: pg.Client, stubs: Stubs) {
    this.database = database;
    this.dir = dir;
    this.db = db;
    this.stubs = stubs;
  }

  static async create(template: string): Promise<World> {
    const database = `tahub_jobs_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    await admin(`CREATE DATABASE "${database}" TEMPLATE "${template}"`);
    const db = new pg.Client({ connectionString: url(database) });
    await db.connect();
    const dir = mkdtempSync(join(tmpdir(), 'tahub-jobs-'));
    for (const d of ['storage', 'mail', 'pgdump']) mkdirSync(join(dir, d));
    const real = execFileSync('sh', ['-c', 'command -v pg_dump'], { encoding: 'utf8' }).trim();
    writeFileSync(
      join(dir, 'pg_dump'),
      `#!/bin/sh\nexec '${process.execPath}' '${join(HERE, 'pg-dump-wrapper.mjs')}' ` +
        `'${join(dir, 'pgdump')}' '${real}' "$@"\n`,
    );
    chmodSync(join(dir, 'pg_dump'), 0o755);
    const world = new World(database, dir, db, await startStubs());
    await world.seedUsers();
    return world;
  }

  async destroy(): Promise<void> {
    await this.db.end();
    await this.stubs.close();
    await dropDatabase(this.database);
    rmSync(this.dir, { recursive: true, force: true });
  }

  // ------------------------------------------------------------------- rows

  ownerId = '';

  private async user(email: string, role: string, status: string): Promise<string> {
    const r = await this.db.query(
      `INSERT INTO users (email, display_name, role, status) VALUES ($1, $2, $3, $4) RETURNING id`,
      [email, `Người Dùng ${email.split('@')[0]}`, role, status],
    );
    return (r.rows[0] as { id: string }).id;
  }

  private async seedUsers(): Promise<void> {
    for (const email of ADMINS) this.ownerId = await this.user(email, 'ADMIN', 'active');
    for (const [name, role, status] of OTHERS)
      await this.user(`${name}@example.test`, role, status);
  }

  /** A talent whose name is the canary the dumps are scanned for. */
  async addTalent(canary: string): Promise<string> {
    const r = await this.db.query(
      `INSERT INTO talents (full_name, owner_id, consent_status) VALUES ($1, $2, 'given') RETURNING id`,
      [canary, this.ownerId],
    );
    return (r.rows[0] as { id: string }).id;
  }

  private writes = 0;

  /** A business write, so the next night is a real dump (db_write_marker). */
  async write(): Promise<void> {
    this.writes += 1;
    await this.db.query(`UPDATE users SET display_name = $1 WHERE id = $2`, [
      `Người Dùng ${this.writes}`,
      this.ownerId,
    ]);
  }

  /** What deleteTalent leaves behind: no talent row, one ID-only audit entry at `when`. */
  async deleteTalent(id: string, when: string): Promise<void> {
    await this.db.query(`DELETE FROM talents WHERE id = $1`, [id]);
    await this.db.query(
      `INSERT INTO audit_log (occurred_at, actor_id, action, entity_type, entity_id)
       VALUES ($1, $2, 'talent.delete', 'talent', $3)`,
      [when, this.ownerId, id],
    );
  }

  async runs(): Promise<
    {
      run_date: string;
      kind: string;
      forced: boolean;
      result: string;
      bytes: number;
      sha256: string;
    }[]
  > {
    const r = await this.db.query(
      `SELECT run_date::text AS run_date, kind::text AS kind, forced, result::text AS result,
              bytes::float8 AS bytes, sha256
         FROM backup_runs ORDER BY started_at, run_date`,
    );
    return r.rows as never;
  }

  // ------------------------------------------------------------------- storage

  private path(bucket: string, key: string): string {
    return join(this.dir, 'storage', bucket, ...key.split('/'));
  }

  put(bucket: string, key: string, body: Buffer | string): void {
    const file = this.path(bucket, key);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    writeFileSync(
      `${file}.meta.json`,
      JSON.stringify({
        contentType: 'application/octet-stream',
        size: Buffer.byteLength(body),
        lastModified: new Date().toISOString(),
      }),
    );
  }

  read(bucket: string, key: string): Buffer {
    return readFileSync(this.path(bucket, key));
  }

  private keys(bucket: string, prefix: string): string[] {
    try {
      return readdirSync(this.path(bucket, prefix))
        .filter((f) => !f.endsWith('.meta.json') && !f.endsWith('.tmp'))
        .map((f) => `${prefix}/${f}`)
        .sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  /** The dump files, oldest first, with size and hash (two listings compare with deepEqual). */
  dumps(): Stored[] {
    return this.keys(BACKUP_BUCKET, 'daily').map((key) => {
      const b = this.read(BACKUP_BUCKET, key);
      return { key, bytes: b.length, sha256: sha256(b) };
    });
  }

  dumpKeys(): string[] {
    return this.keys(BACKUP_BUCKET, 'daily');
  }

  opsKeys(): string[] {
    return this.keys(OPS_BUCKET, 'ops');
  }

  /** The SQL text of a custom-format dump. */
  restoreSql(key: string): string {
    return execFileSync('pg_restore', ['-f', '-', this.path(BACKUP_BUCKET, key)], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  }

  dumpsHolding(canary: string): string[] {
    return this.dumpKeys().filter((k) => this.restoreSql(k).includes(canary));
  }

  // ------------------------------------------------------------------- pg_dump double

  pgDumpMode(mode: 'ok' | 'exit' | 'empty'): void {
    writeFileSync(join(this.dir, 'pgdump', 'mode'), mode);
  }

  pgDumpCalls(): number {
    try {
      return readFileSync(join(this.dir, 'pgdump', 'calls.log'), 'utf8').split('\n').length - 1;
    } catch {
      return 0;
    }
  }

  // ------------------------------------------------------------------- mail

  /** Messages captured since the last call. */
  newMail(): Mail[] {
    const dir = join(this.dir, 'mail');
    const out: Mail[] = [];
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith('.json') || this.seenMail.has(f)) continue;
      this.seenMail.add(f);
      out.push(JSON.parse(readFileSync(join(dir, f), 'utf8')) as Mail);
    }
    return out;
  }

  // ------------------------------------------------------------------- job environment

  private secrets(job: string, databaseUrl: string): string {
    const file = join(this.dir, `secrets-${job}.json`);
    writeFileSync(
      file,
      JSON.stringify({
        databaseUrl,
        resendApiKey: 'test-resend-key-aaaaaaaaaaaaaaaa',
        ...(job === 'ops'
          ? { neonApiKey: 'test-neon-key-bbbbbbbbbbbbbbbb', cloudflareApiToken: 'test-cf-token' }
          : {}),
      }),
    );
    return file;
  }

  env(job: string, now: string, databaseUrl = url(this.database)): Record<string, string> {
    return {
      APP_ENV: 'ci',
      ENABLE_TEST_HOOKS: 'true',
      LOG_LEVEL: 'info',
      TEST_NOW: now,
      SECRETS_FILE: this.secrets(job, databaseUrl),
      STORAGE_ADAPTER: 'local',
      STORAGE_LOCAL_DIR: join(this.dir, 'storage'),
      BACKUP_BUCKET,
      OPS_BUCKET,
      EMAIL_ADAPTER: 'capture',
      EMAIL_CAPTURE_DIR: join(this.dir, 'mail'),
      EMAIL_FROM: 'TA Talent Hub <no-reply@example.test>',
    };
  }
}

/** How often each address was written to across `mails`. */
export function recipients(mails: Mail[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of mails) for (const to of m.to) out[to] = (out[to] ?? 0) + 1;
  return out;
}

/** Exactly one message to each active Admin and none to anyone else. */
export const ONE_EACH: Record<string, number> = Object.fromEntries(ADMINS.map((a) => [a, 1]));
