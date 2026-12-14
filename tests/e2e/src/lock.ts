// Cross-worker mutex (T-013). Playwright runs the three projects in parallel worker processes
// against one backend. Two workers that sign in as the same address at the same time would each
// read "the newest link for that address" and could take the other's link, so every sign-in that
// reads mail for a shared address (the bootstrap Admin) runs inside `withLock(<address>)`.
// `mkdir` is atomic on every file system the suite runs on; a lock older than `staleMs` (a worker
// that died) is taken over.
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { LOCK_DIR } from './env.ts';

export interface LockOptions {
  dir?: string;
  timeoutMs?: number;
  staleMs?: number;
  pollMs?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function withLock<T>(
  name: string,
  fn: () => Promise<T>,
  opts: LockOptions = {},
): Promise<T> {
  const dir = opts.dir ?? LOCK_DIR;
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const staleMs = opts.staleMs ?? 60_000;
  const pollMs = opts.pollMs ?? 50;
  // The name may be an address: only its hash goes on disk.
  const path = join(dir, `${createHash('sha256').update(name).digest('hex').slice(0, 16)}.lock`);
  mkdirSync(dir, { recursive: true });
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      mkdirSync(path);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      try {
        if (Date.now() - statSync(path).mtimeMs > staleMs) rmSync(path, { recursive: true });
      } catch {
        // released meanwhile
      }
      if (Date.now() >= until) throw new Error(`withLock: timed out after ${timeoutMs} ms`);
      await sleep(pollMs);
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
}
