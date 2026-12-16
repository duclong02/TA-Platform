// TC-147 (unit part, ADR-0011 round 3, R2-04 d): every child gets exactly the allow-listed
// environment, none of the parent's decoys or canary values, its own private cwd and process
// group, stdin closed, only the standard descriptors, and its limits; a timeout kills the group.
import { existsSync, readFileSync } from 'node:fs';
import {
  CHILD_ENV_KEYS,
  CHILD_PATH,
  ToolStartError,
  failureKind,
  spawnIsolated,
  withPrivateDir,
} from './spawn-isolated.js';

const DECOYS: Record<string, string> = {
  DATABASE_URL: 'postgresql://CANARY-DBURL-6f1c@h/db',
  R2_SECRET_ACCESS_KEY: 'CANARY-R2-91ab',
  RESEND_API_KEY: 'CANARY-RESEND-55aa',
  PROXY_SECRET: 'CANARY-PROXY-77cc',
  NEON_API_KEY: 'CANARY-NEON-12ef',
  GOOGLE_APPLICATION_CREDENTIALS: '/secrets/CANARY-GAC.json',
  NODE_OPTIONS: '--require /tmp/CANARY-evil.js',
  LD_PRELOAD: '/tmp/CANARY-evil.so',
  HTTPS_PROXY: 'http://CANARY-proxy:1',
};

const PROBE = [
  'env',
  'echo "CWD=$(pwd)"',
  'echo "PID=$$"',
  'echo "STAT=$(cat /proc/$$/stat)"',
  'echo "STDIN=$(readlink /proc/$$/fd/0)"',
  'echo "FDS=$(ls /proc/$$/fd | tr "\\n" " ")"',
  'echo "ULIMIT_V=$(ulimit -v)"',
  'echo "ULIMIT_T=$(ulimit -t)"',
  'echo "ULIMIT_N=$(ulimit -n)"',
  'echo "CMDLINE=$(tr "\\0" " " < /proc/$$/cmdline)"',
].join('; ');

describe('spawnIsolated (TC-147 unit part)', () => {
  const saved = { ...process.env };
  beforeAll(() => Object.assign(process.env, DECOYS));
  afterAll(() => {
    process.env = saved;
  });

  it('the child environment is exactly the allow-list; no decoy or canary reaches it', async () => {
    await withPrivateDir(async (dir) => {
      const r = await spawnIsolated('sh', ['-c', PROBE], {
        dir,
        timeoutMs: 10_000,
        limits: { asBytes: 512 * 1024 * 1024, cpuSeconds: 5, nofile: 64, fsizeBytes: 1024 * 1024 },
      });
      expect(r.code).toBe(0);
      const out = r.stdout.toString('utf8');
      const lines = out.split('\n');
      const envKeys = lines
        .filter(
          (l) => /^[A-Z_]+=/.test(l) && !/^(CWD|PID|STAT|STDIN|FDS|ULIMIT_[VTN]|CMDLINE)=/.test(l),
        )
        .map((l) => l.slice(0, l.indexOf('=')))
        // sh itself adds PWD (and some shells SHLVL/_); the tools do not see them as inherited.
        .filter((k) => !['PWD', 'SHLVL', '_', 'OLDPWD'].includes(k));
      expect(envKeys.sort()).toEqual([...CHILD_ENV_KEYS].sort());
      expect(out).not.toMatch(/CANARY/);
      for (const k of Object.keys(DECOYS)) expect(out).not.toContain(`${k}=`);
      const get = (k: string) =>
        lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1) ?? '';
      expect(get('PATH')).toBe(CHILD_PATH);
      expect(get('HOME')).toBe(dir);
      expect(get('TMPDIR')).toBe(dir);
      expect(get('MALLOC_ARENA_MAX')).toBe('2');
      expect(get('CWD')).toBe(dir);
      // Leader of its own process group: pgrp (field 5) == pid.
      const stat = get('STAT');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      expect(fields[2]).toBe(get('PID'));
      expect(get('STDIN')).toBe('/dev/null');
      // 0, 1, 2 and the shell's own descriptor for `ls` at most; nothing inherited from the parent.
      const fds = get('FDS').trim().split(/\s+/).map(Number);
      expect(fds.filter((f) => f > 3)).toEqual([]);
      expect(get('ULIMIT_V')).toBe(String(512 * 1024));
      expect(get('ULIMIT_T')).toBe('5');
      expect(get('ULIMIT_N')).toBe('64');
      expect(get('CMDLINE')).not.toMatch(/CANARY/);
    });
  });

  it('the private dir is removed afterwards', async () => {
    let seen = '';
    await withPrivateDir(async (dir) => {
      seen = dir;
      expect(existsSync(dir)).toBe(true);
    });
    expect(existsSync(seen)).toBe(false);
  });

  it('a timeout kills the whole process group (background grandchildren too)', async () => {
    await withPrivateDir(async (dir) => {
      const r = await spawnIsolated('sh', ['-c', 'sleep 30 & echo $!; sleep 30'], {
        dir,
        timeoutMs: 300,
        limits: {},
      });
      expect(r.timedOut).toBe(true);
      expect(failureKind(r)).toBe('limit_time');
      const grandchild = Number(r.stdout.toString().trim());
      await new Promise((res) => setTimeout(res, 100));
      const alive = existsSync(`/proc/${grandchild}`)
        ? !/^\S+ \S+ Z/.test(
            readFileSync(`/proc/${grandchild}/stat`, 'utf8').replace(/\(.*\)/, 'x'),
          )
        : false;
      expect(alive).toBe(false);
    });
  });

  it('the CPU limit ends a busy child (limit_time); the RSS watchdog ends a large one (limit_memory)', async () => {
    await withPrivateDir(async (dir) => {
      const cpu = await spawnIsolated('sh', ['-c', 'while :; do :; done'], {
        dir,
        timeoutMs: 15_000,
        limits: { cpuSeconds: 1 },
      });
      expect(failureKind(cpu)).toBe('limit_time');
      const mem = await spawnIsolated(
        'python3',
        [
          '-c',
          'import time\nx = bytearray(400 * 1024 * 1024)\nfor i in range(0, len(x), 4096): x[i] = 1\ntime.sleep(5)',
        ],
        { dir, timeoutMs: 15_000, limits: {}, rssLimitBytes: 100 * 1024 * 1024 },
      );
      expect(mem.memoryKilled).toBe(true);
      expect(failureKind(mem)).toBe('limit_memory');
    });
  });

  it('a tool that cannot be started is an infrastructure error (retried), not a file verdict', async () => {
    await withPrivateDir(async (dir) => {
      await expect(
        spawnIsolated('no-such-tool-tahub', [], { dir, timeoutMs: 5_000, limits: {} }),
      ).rejects.toBeInstanceOf(ToolStartError);
    });
  });
});
