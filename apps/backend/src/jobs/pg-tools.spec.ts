// T-053: how the jobs hand their connection to pg_dump and pg_restore.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pgEnv, pgServerBinDir, runTool, toolFailureReason } from './pg-tools.js';

describe('libpq environment from the database URL', () => {
  it('a Neon direct URL: verify-full checks against the system CA store', () => {
    expect(
      pgEnv('postgresql://tahub_backup:p%40ss@db.example.test/tahub?sslmode=verify-full'),
    ).toEqual({
      PGHOST: 'db.example.test',
      PGPORT: '5432',
      PGUSER: 'tahub_backup',
      PGPASSWORD: 'p@ss',
      PGDATABASE: 'tahub',
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: 'system',
    });
  });

  it('keeps a given root certificate, channel binding, options and a socket directory', () => {
    expect(
      pgEnv(
        'postgresql://u@localhost:6000/db?sslmode=verify-full&sslrootcert=/x.pem&channel_binding=require&options=-c%20role%3Dr&host=/var/run/pg',
      ),
    ).toEqual({
      PGHOST: '/var/run/pg',
      PGPORT: '6000',
      PGUSER: 'u',
      PGDATABASE: 'db',
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: '/x.pem',
      PGCHANNELBINDING: 'require',
      PGOPTIONS: '-c role=r',
    });
  });

  it('gives a program nothing of this process but PATH and HOME', async () => {
    process.env.TAHUB_CANARY = 'canary';
    try {
      const out = await runTool('sh', ['-c', 'test -z "$TAHUB_CANARY" && printf %s "$PGHOST"'], {
        PGHOST: 'abc',
      });
      expect(out).toMatchObject({ code: 0, stdoutBytes: 3 });
    } finally {
      delete process.env.TAHUB_CANARY;
    }
  });

  it('prefers the pinned server programs, else the newest installed', () => {
    const root = mkdtempSync(join(tmpdir(), 'pg-root-'));
    const install = (v: string): void => {
      mkdirSync(join(root, v, 'bin'), { recursive: true });
      writeFileSync(join(root, v, 'bin', 'initdb'), '');
    };
    try {
      expect(() => pgServerBinDir(root)).toThrow();
      install('9');
      install('16');
      expect(pgServerBinDir(root)).toBe(join(root, '16', 'bin'));
      install('17');
      install('18');
      expect(pgServerBinDir(root)).toBe(join(root, '17', 'bin'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('turns a program message into a code that can be logged', () => {
    expect(toolFailureReason('pg_dump: error: server version mismatch')).toBe(
      'server_version_mismatch',
    );
    expect(toolFailureReason('COPY talents: "Nguyễn Văn A"')).toBe('other');
  });
});
