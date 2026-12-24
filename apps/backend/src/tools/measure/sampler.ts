// Peak memory of the isolated children of this process (T-036, R2-07). Every child of
// spawnIsolated() leads its own process group, so "the child" is every process whose group is led
// by a direct child of ours. VmPeak (virtual, what `prlimit --as` limits, per process) and VmHWM
// (resident high-water mark) are read from /proc/<pid>/status every 50 ms. Both are high-water
// marks, so only what a process did after its last sample can be missed.
import { readFile, readdir } from 'node:fs/promises';

export const SAMPLE_MS = 50;

// The stages spawnIsolated() execs through before the tool, all in the leader's pid.
const WRAPPER_STAGE = /^Name:\s+(bash|env|prlimit)$/m;

export interface Peaks {
  /** Samples in which a child was running. 0 = the child was too short to be seen. */
  samples: number;
  /** Largest VmPeak of one process: the figure `prlimit --as` (per process) is compared with. */
  maxProcessVmPeakBytes: number;
  /** Largest sum of VmPeak over the processes of the group. */
  groupVmPeakBytes: number;
  /** Largest sum of VmHWM over the processes of the group (an upper bound of the group's RSS). */
  groupVmHwmBytes: number;
}

async function stat(pid: string): Promise<{ ppid: number; pgrp: number } | null> {
  try {
    const s = await readFile(`/proc/${pid}/stat`, 'utf8');
    const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return { ppid: Number(f[1]), pgrp: Number(f[2]) };
  } catch {
    return null; // ended meanwhile
  }
}

function kib(status: string, key: 'VmPeak' | 'VmHWM'): number {
  const m = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(status);
  return m ? Number(m[1]) * 1024 : 0;
}

async function sampleOnce(peaks: Peaks): Promise<void> {
  const pids = (await readdir('/proc')).filter((p) => /^\d+$/.test(p));
  const all = await Promise.all(pids.map(async (pid) => ({ pid, s: await stat(pid) })));
  const leaders = new Set(
    all
      .filter((p) => p.s !== null && p.s.ppid === process.pid && p.s.pgrp === Number(p.pid))
      .map((p) => Number(p.pid)),
  );
  let vmPeak = 0;
  let hwm = 0;
  let largest = 0;
  for (const p of all) {
    if (p.s === null || !leaders.has(p.s.pgrp)) continue;
    const status = await readFile(`/proc/${p.pid}/status`, 'utf8').catch(() => '');
    if (leaders.has(Number(p.pid)) && WRAPPER_STAGE.test(status)) continue;
    const v = kib(status, 'VmPeak');
    vmPeak += v;
    hwm += kib(status, 'VmHWM');
    largest = Math.max(largest, v);
  }
  if (vmPeak === 0) return;
  peaks.samples += 1;
  peaks.maxProcessVmPeakBytes = Math.max(peaks.maxProcessVmPeakBytes, largest);
  peaks.groupVmPeakBytes = Math.max(peaks.groupVmPeakBytes, vmPeak);
  peaks.groupVmHwmBytes = Math.max(peaks.groupVmHwmBytes, hwm);
}

/** Runs `run` and samples its isolated children until it settles. */
export async function sampleChildren<T>(
  run: () => Promise<T>,
): Promise<{ result: T; peaks: Peaks }> {
  const peaks: Peaks = {
    samples: 0,
    maxProcessVmPeakBytes: 0,
    groupVmPeakBytes: 0,
    groupVmHwmBytes: 0,
  };
  let done = false;
  const loop = (async () => {
    while (!done) {
      const next = new Promise((r) => setTimeout(r, SAMPLE_MS));
      await sampleOnce(peaks);
      await next;
    }
  })();
  try {
    return { result: await run(), peaks };
  } finally {
    done = true;
    await loop;
  }
}
