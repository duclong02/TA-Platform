// spawnIsolated() (ADR-0011 round 3, R2-04 d; TC-147): the only way the backend starts a tool on
// an untrusted file. Each child:
// - gets an EMPTY environment plus the allow-list CHILD_ENV_KEYS (no secret can be inherited: the
//   parent's secrets are in a mounted file, never in its environment, ADR-0012 round 3);
// - runs in its own private temp dir (cwd, HOME, TMPDIR), as the leader of its own process group,
//   with stdin closed and no inherited descriptor beyond 0, 1 and 2: Node marks its own fds
//   close-on-exec, but a parent can hold others without it (the CI runner did: fds 142 and 145
//   reached the child), so every child starts through FD_CLOSER, which closes all fds >= 3;
// - runs under `prlimit` (address space, CPU seconds, open files, file size) and a wall-clock
//   timeout; on timeout the whole process group gets SIGKILL. Optionally an RSS watchdog (ADR-0011
//   round 3 fallback) kills the group above a resident-memory limit;
// - never gets a secret on its command line (callers pass file paths only).
// Which memory mechanism each tool uses follows T-036's measurement inside the image (R2-07):
// `prlimit --as` where valid inputs stay below 70% of it, else the RSS watchdog (photo tools).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** ADR-0011 round 3: the only environment keys a child ever gets. Read by the TC-147 test. */
export const CHILD_ENV_KEYS = [
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'VIPS_CONCURRENCY',
  'VIPS_BLOCK_UNTRUSTED',
  'OMP_THREAD_LIMIT',
  'TESSDATA_PREFIX',
  'MALLOC_ARENA_MAX',
] as const;

/** Fixed PATH: no directory the parent's environment could add. */
export const CHILD_PATH = '/usr/local/bin:/usr/bin:/bin';

const TESSDATA_CANDIDATES = [
  '/usr/share/tesseract-ocr/5/tessdata',
  '/usr/share/tesseract-ocr/4.00/tessdata',
  '/usr/share/tessdata',
  '/usr/local/share/tessdata',
];
/** Where vie/eng traineddata live (Debian/Ubuntu tesseract-ocr 5 by default). */
export const TESSDATA_PREFIX =
  TESSDATA_CANDIDATES.find((d) => existsSync(join(d, 'eng.traineddata'))) ??
  (TESSDATA_CANDIDATES[0] as string);

export function childEnv(dir: string): Record<(typeof CHILD_ENV_KEYS)[number], string> {
  return {
    PATH: CHILD_PATH,
    HOME: dir,
    TMPDIR: dir,
    LANG: 'C.UTF-8',
    VIPS_CONCURRENCY: '1',
    // libvips refuses the loaders it marks untrusted (OpenEXR, ImageMagick, PDF, SVG, ...).
    // Uploads are only JPEG, PNG or HEIC, whose loaders stay.
    VIPS_BLOCK_UNTRUSTED: '1',
    OMP_THREAD_LIMIT: '1',
    TESSDATA_PREFIX,
    MALLOC_ARENA_MAX: '2',
  };
}

export interface ChildLimits {
  /** prlimit --as (virtual memory). */
  asBytes?: number;
  /** prlimit --cpu (CPU seconds; SIGXCPU/SIGKILL). */
  cpuSeconds?: number;
  /** prlimit --nofile. */
  nofile?: number;
  /** prlimit --fsize (largest file the child may write). */
  fsizeBytes?: number;
}

export interface IsolatedOptions {
  /** The private temp dir from withPrivateDir(): cwd, HOME and TMPDIR of the child. */
  dir: string;
  timeoutMs: number;
  limits: ChildLimits;
  /** RSS watchdog (ADR-0011 round 3 fallback): SIGKILL the group above this resident size. */
  rssLimitBytes?: number;
  /** stdout kept at most (the rest is dropped and `outputTruncated` set). Default 32 MiB. */
  maxOutputBytes?: number;
}

export interface IsolatedResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: Buffer;
  /** Last 4 KiB of stderr, for classification only; never logged (it could quote file content). */
  stderr: string;
  timedOut: boolean;
  memoryKilled: boolean;
  outputTruncated: boolean;
}

/** Thrown when the tool itself cannot be started (missing binary): an infrastructure error, retried. */
export class ToolStartError extends Error {
  constructor(readonly tool: string) {
    super(`cannot start ${tool}`);
    this.name = 'ToolStartError';
  }
}

/** A private 0700 temp dir for one job, always removed afterwards. */
export async function withPrivateDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'tahub-child-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The closer every child is exec'd through (fixes the descriptor leak seen on the first CI run).
 * `/bin/bash -c FD_CLOSER tahub-isolate KEY=VALUE… prlimit <limits> -- tool args…`:
 * 1. closes every descriptor >= 3 listed in /proc/self/fd (bash, because dash cannot close fds
 *    above 9; Node has no fcntl and util-linux in Debian bookworm has no close_range tool). Without
 *    /proc it fails closed (exit 126, reported as ToolStartError);
 * 2. execs `/usr/bin/env -i KEY=VALUE…`, so the tool gets exactly the allow-list (env -i also drops
 *    the PWD/SHLVL/_ that bash itself would export), and env execs prlimit, which execs the tool.
 * The pid (and so the process group, the RSS watchdog and the kill) stays the same through every
 * exec. /bin/bash and /usr/bin/env are Essential packages in Debian (node:24-bookworm-slim, ADR-0011)
 * and present on Ubuntu runners.
 */
export const FD_CLOSER = [
  'shopt -s nullglob execfail',
  '[[ -d /proc/self/fd ]] || { echo "tahub-isolate: failed to execute: no /proc/self/fd" >&2; exit 126; }',
  'for p in /proc/self/fd/*; do n=${p##*/}; if (( n > 2 )); then { eval "exec $n>&-"; } 2>/dev/null; fi; done',
  'exec /usr/bin/env -i "$@"',
  'echo "tahub-isolate: failed to execute /usr/bin/env" >&2',
  'exit 127',
].join('\n');

function prlimitArgs(l: ChildLimits): string[] {
  const out: string[] = [];
  if (l.asBytes !== undefined) out.push(`--as=${l.asBytes}`);
  // soft:hard — SIGXCPU at the soft limit (classified as a time limit), SIGKILL a second later.
  if (l.cpuSeconds !== undefined) out.push(`--cpu=${l.cpuSeconds}:${l.cpuSeconds + 1}`);
  if (l.nofile !== undefined) out.push(`--nofile=${l.nofile}`);
  if (l.fsizeBytes !== undefined) out.push(`--fsize=${l.fsizeBytes}`);
  return out;
}

/** Resident memory of every process in the group (Linux /proc). */
async function groupRssBytes(pgid: number): Promise<number> {
  let total = 0;
  for (const p of await readdir('/proc').catch(() => [] as string[])) {
    if (!/^\d+$/.test(p)) continue;
    try {
      const stat = await readFile(`/proc/${p}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (Number(fields[2]) !== pgid) continue; // field 5 (pgrp)
      const status = await readFile(`/proc/${p}/status`, 'utf8');
      const m = /^VmRSS:\s+(\d+) kB/m.exec(status);
      if (m) total += Number(m[1]) * 1024;
    } catch {
      // process ended meanwhile
    }
  }
  return total;
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

/**
 * Runs `tool args…` isolated. Resolves with the outcome (non-zero exit, signal, timeout); rejects
 * only with ToolStartError when the tool cannot be started at all.
 */
export function spawnIsolated(
  tool: string,
  args: readonly string[],
  o: IsolatedOptions,
): Promise<IsolatedResult> {
  const maxOut = o.maxOutputBytes ?? 32 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const envPairs = Object.entries(childEnv(o.dir)).map(([k, v]) => `${k}=${v}`);
    const argv = [...envPairs, 'prlimit', ...prlimitArgs(o.limits), '--', tool, ...args];
    const child = spawn(
      '/bin/bash',
      ['--norc', '--noprofile', '-c', FD_CLOSER, 'tahub-isolate', ...argv],
      {
        cwd: o.dir,
        env: {}, // the closer itself needs nothing; the allow-list is set by env -i above
        detached: true, // own session and process group
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const out: Buffer[] = [];
    let outLen = 0;
    let truncated = false;
    let err = '';
    let timedOut = false;
    let memoryKilled = false;
    let watchdog: NodeJS.Timeout | undefined;

    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, o.timeoutMs);
    if (o.rssLimitBytes !== undefined && child.pid !== undefined) {
      const pgid = child.pid;
      const limit = o.rssLimitBytes;
      watchdog = setInterval(() => {
        void groupRssBytes(pgid).then((rss) => {
          if (rss > limit) {
            memoryKilled = true;
            killGroup(pgid);
          }
        });
      }, 100);
    }
    child.stdout.on('data', (d: Buffer) => {
      if (outLen + d.length > maxOut) {
        truncated = true;
        const room = maxOut - outLen;
        if (room > 0) out.push(d.subarray(0, room));
        outLen = maxOut;
        return;
      }
      out.push(d);
      outLen += d.length;
    });
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString('utf8')).slice(-4096);
    });
    child.on('error', () => {
      clearTimeout(timer);
      if (watchdog) clearInterval(watchdog);
      reject(new ToolStartError(tool));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (watchdog) clearInterval(watchdog);
      killGroup(child.pid); // stray grandchildren (soffice.bin, …)
      // prlimit says "failed to execute" (exit 126/127) when the tool is missing or not runnable;
      // env or the closer say so when prlimit or /usr/bin/env or /proc is missing.
      if (
        (code === 126 || code === 127) &&
        /^(prlimit: failed to execute|env: |tahub-isolate: failed to execute)/m.test(err)
      ) {
        reject(new ToolStartError(tool));
        return;
      }
      resolve({
        code,
        signal,
        stdout: Buffer.concat(out),
        stderr: err,
        timedOut,
        memoryKilled,
        outputTruncated: truncated,
      });
    });
  });
}

/**
 * How a failed child ended, for the reason code (Q-056): a time or memory limit hit, or a plain
 * failure on this input. Both are deterministic for the file, so both end FILE_UNREADABLE.
 */
export function failureKind(r: IsolatedResult): 'limit_time' | 'limit_memory' | 'failed' | null {
  if (r.timedOut || r.signal === 'SIGXCPU') return 'limit_time';
  if (r.memoryKilled) return 'limit_memory';
  if (
    r.signal === 'SIGKILL' ||
    r.signal === 'SIGSEGV' ||
    r.signal === 'SIGABRT' ||
    r.signal === 'SIGBUS'
  )
    return /alloc|memory/i.test(r.stderr) || r.signal === 'SIGKILL' ? 'limit_memory' : 'failed';
  if (r.code !== 0)
    return /cannot allocate|out of memory|bad_alloc/i.test(r.stderr) ? 'limit_memory' : 'failed';
  return null;
}
