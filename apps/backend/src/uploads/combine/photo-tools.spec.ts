// T-036 / R2-07: how the production photo tools (vips CLI) are limited. The child itself is run in
// combine.int-spec.ts inside the backend image; here only the options are checked.
import type { IsolatedOptions } from '../../parsing/isolation/spawn-isolated.js';
import { VipsCliTools } from './photo-tools.js';

const MIB = 1024 * 1024;

describe('VipsCliTools.thumbnail', () => {
  it('is limited by the 768 MiB resident-memory watchdog, not by address space (ADR-0011 fallback)', async () => {
    let options: IsolatedOptions | undefined;
    const tools = new VipsCliTools((_tool, _args, o) => {
      options = o;
      return Promise.resolve({
        code: 0,
        signal: null,
        stdout: Buffer.alloc(0),
        stderr: '',
        timedOut: false,
        memoryKilled: false,
        outputTruncated: false,
      });
    });
    await tools.thumbnail(
      '/tmp/x',
      '/tmp/x/in.heic',
      '/tmp/x/out.jpg',
      { longSide: 3508, quality: 80 },
      1000,
    );
    expect(options?.rssLimitBytes).toBe(768 * MIB);
    expect(options?.limits).toEqual({ cpuSeconds: 20, nofile: 64, fsizeBytes: 64 * MIB });
  });
});
