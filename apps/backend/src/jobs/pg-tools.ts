// How the jobs run the PostgreSQL programs (T-053). The image has Debian's postgresql-17 packages,
// the major version of the Neon server; a machine without them (local, CI) uses what it has.
// The connection goes to libpq through PG* variables, so no password is on a command line, and a
// program gets nothing else of this process's environment.
// https://www.postgresql.org/docs/17/libpq-envars.html
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const PG_MAJOR = 17;
const DEBIAN_ROOT = '/usr/lib/postgresql';

export type PgEnv = Record<string, string>;

/** pg_dump or pg_restore: the pinned version where it exists, else the one on PATH. */
export function pgClientBinary(name: 'pg_dump' | 'pg_restore'): string {
  const pinned = join(DEBIAN_ROOT, String(PG_MAJOR), 'bin', name);
  return existsSync(pinned) ? pinned : name;
}

/** Directory of the server programs (initdb, pg_ctl), which Debian does not put on PATH. */
export function pgServerBinDir(root: string = DEBIAN_ROOT): string {
  const has = (v: string): boolean => existsSync(join(root, v, 'bin', 'initdb'));
  if (has(String(PG_MAJOR))) return join(root, String(PG_MAJOR), 'bin');
  const newest = (existsSync(root) ? readdirSync(root) : [])
    .filter(has)
    .sort((a, b) => Number(b) - Number(a))[0];
  if (newest === undefined) throw new Error('no PostgreSQL server programs found');
  return join(root, newest, 'bin');
}

/**
 * libpq settings of a postgresql:// URL. `sslmode=verify-full` needs `sslrootcert=system` to check
 * against the system's CA store (libpq otherwise wants ~/.postgresql/root.crt):
 * https://www.postgresql.org/docs/17/libpq-connect.html#LIBPQ-CONNECT-SSLROOTCERT
 */
export function pgEnv(databaseUrl: string): PgEnv {
  const u = new URL(databaseUrl);
  const env: PgEnv = {
    PGHOST: u.searchParams.get('host') ?? decodeURIComponent(u.hostname).replace(/^\[|\]$/g, ''),
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
  };
  if (u.password !== '') env.PGPASSWORD = decodeURIComponent(u.password);
  for (const [param, name] of [
    ['sslmode', 'PGSSLMODE'],
    ['sslrootcert', 'PGSSLROOTCERT'],
    ['channel_binding', 'PGCHANNELBINDING'],
    ['options', 'PGOPTIONS'],
  ] as const) {
    const v = u.searchParams.get(param);
    if (v !== null) env[name] = v;
  }
  if (env.PGSSLMODE === 'verify-full') env.PGSSLROOTCERT ??= 'system';
  return env;
}

export interface ToolRun {
  code: number;
  /** For classification only: it can quote data, so it is never logged. */
  stderr: string;
  stdoutBytes: number;
}

export function runTool(bin: string, args: readonly string[], env: PgEnv = {}): Promise<ToolRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: process.env.HOME ?? '/tmp',
        LC_ALL: 'C.UTF-8',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let stdoutBytes = 0;
    child.stdout.on('data', (d: Buffer) => (stdoutBytes += d.length));
    child.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-4_000)));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? -1, stderr, stdoutBytes }));
  });
}

/** A code for the log, instead of the program's message. */
export function toolFailureReason(stderr: string): string {
  if (/server version mismatch/i.test(stderr)) return 'server_version_mismatch';
  if (/certificate|SSL/.test(stderr)) return 'tls';
  if (/permission denied/i.test(stderr)) return 'permission_denied';
  if (/No space left|out of memory/i.test(stderr)) return 'out_of_space';
  if (/connection|could not connect|password authentication/i.test(stderr)) return 'connection';
  return 'other';
}
