// The /proc sampler of `measure-children` (T-036, R2-07): peak VmPeak and VmHWM of the process
// group of a child started by spawnIsolated() (each child leads its own group).
import { spawn } from 'node:child_process';
import { spawnIsolated, withPrivateDir } from '../../parsing/isolation/spawn-isolated.js';
import { sampleChildren } from './sampler.js';

const MIB = 1024 * 1024;

describe('sampleChildren', () => {
  it('records the peak resident and virtual memory of an isolated child, grandchildren included', async () => {
    const { result, peaks } = await sampleChildren(() =>
      withPrivateDir((dir) =>
        // a shell that keeps a 200 MiB node grandchild for 600 ms
        spawnIsolated(
          'sh',
          [
            '-c',
            `"${process.execPath}" -e "const b=Buffer.alloc(200*1024*1024,1);setTimeout(()=>process.exit(b[0]-1),600)"; exit $?`,
          ],
          { dir, timeoutMs: 20_000, limits: {} },
        ),
      ),
    );
    expect(result.code).toBe(0);
    expect(peaks.samples).toBeGreaterThan(3);
    expect(peaks.groupVmHwmBytes).toBeGreaterThan(200 * MIB);
    expect(peaks.maxProcessVmPeakBytes).toBeGreaterThan(200 * MIB);
    expect(peaks.groupVmPeakBytes).toBeGreaterThanOrEqual(peaks.maxProcessVmPeakBytes);
  });

  it('does not report a wrapper stage (bash, env, prlimit) as the tool', async () => {
    // spawnIsolated() execs bash -> env -> prlimit -> tool in ONE process. A sample taken before
    // the last exec would give a short tool the few MiB of its wrapper.
    const wrapper = spawn('bash', ['-c', 'read -r _'], {
      detached: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    const closed = new Promise((r) => wrapper.on('close', r));
    const { peaks } = await sampleChildren(() => new Promise((r) => setTimeout(r, 200)));
    wrapper.stdin.end();
    await closed;
    expect(peaks.samples).toBe(0);
  });

  it('sees nothing when no child runs', async () => {
    const { peaks } = await sampleChildren(() => new Promise((r) => setTimeout(r, 120)));
    expect(peaks).toEqual({
      samples: 0,
      maxProcessVmPeakBytes: 0,
      groupVmPeakBytes: 0,
      groupVmHwmBytes: 0,
    });
  });
});
