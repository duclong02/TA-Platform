// The throw-away database a dump is restored into (T-053; ADR-0012 "Monthly restore test"). In
// staging and production it is a PostgreSQL server started inside the job container: a private data
// directory, no TCP port, a socket only this user can open; all of it is removed afterwards, so
// the dump's data never leaves the job. Tests give an existing server instead
// (RESTORE_SCRATCH_ADMIN_URL, a test hook: initdb refuses to run as root).
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { pgEnv, pgServerBinDir, runTool, toolFailureReason, type PgEnv } from '../pg-tools.js';

export interface ScratchDatabase {
  name: string;
  /** For pg_restore. */
  env: PgEnv;
  connect(): Promise<pg.Client>;
  /** Removes the database (and the server, when the job started it). */
  drop(): Promise<void>;
}

const databaseName = (): string => `restore_test_${randomBytes(8).toString('hex')}`;

async function open(config: pg.ClientConfig): Promise<pg.Client> {
  const client = new pg.Client(config);
  client.on('error', () => undefined);
  await client.connect();
  return client;
}

async function statement(config: pg.ClientConfig, sql: string): Promise<void> {
  const client = await open(config);
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export async function scratchOnServer(adminUrl: string): Promise<ScratchDatabase> {
  const name = databaseName();
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  // The name is generated above (hex only).
  await statement({ connectionString: adminUrl }, `CREATE DATABASE ${name}`);
  return {
    name,
    env: pgEnv(url.toString()),
    connect: () => open({ connectionString: url.toString() }),
    drop: () => statement({ connectionString: adminUrl }, `DROP DATABASE ${name} WITH (FORCE)`),
  };
}

const USER = 'restore';

async function must(bin: string, args: string[], step: string): Promise<void> {
  const run = await runTool(bin, args);
  if (run.code !== 0) throw new Error(`${step} failed: ${toolFailureReason(run.stderr)}`);
}

export async function scratchInContainer(): Promise<ScratchDatabase> {
  const bin = pgServerBinDir();
  // mkdtemp makes the directory 0700: only this user reaches the socket.
  const dir = await mkdtemp(join(tmpdir(), 'tahub-pg-'));
  const data = join(dir, 'data');
  const stop = async (): Promise<void> => {
    await runTool(join(bin, 'pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop']);
    await rm(dir, { recursive: true, force: true });
  };
  const at = (database: string): pg.ClientConfig => ({ host: dir, user: USER, database });
  const name = databaseName();
  try {
    await must(
      join(bin, 'initdb'),
      [
        '-D',
        data,
        '-U',
        USER,
        '--auth-local=trust',
        '--auth-host=reject',
        '--encoding=UTF8',
        '--locale=C.UTF-8',
      ],
      'initdb',
    );
    await must(
      join(bin, 'pg_ctl'),
      [
        '-D',
        data,
        '-l',
        join(dir, 'server.log'),
        '-w',
        '-t',
        '120',
        // Durability is pointless for a database that is deleted in a few minutes, and the job's
        // file system is memory: keep the write-ahead log small.
        '-o',
        [
          "-c listen_addresses=''",
          `-c unix_socket_directories=${dir}`,
          '-c fsync=off -c full_page_writes=off',
          '-c wal_level=minimal -c max_wal_senders=0 -c max_wal_size=256MB',
        ].join(' '),
        'start',
      ],
      'pg_ctl start',
    );
    await statement(at('postgres'), `CREATE DATABASE ${name}`);
  } catch (e) {
    await stop();
    throw e;
  }
  return {
    name,
    env: { PGHOST: dir, PGUSER: USER, PGDATABASE: name },
    connect: () => open(at(name)),
    drop: stop,
  };
}
