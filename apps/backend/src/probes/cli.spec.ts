// T-010: the probe entry point of the image (`node dist/probes/main.js --probe=worker|ops`).
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readMountedFiles, runProbeCli, type CliIo } from './cli.js';
import type { CheckResult } from './worker-boundary.js';

const env = {
  APP_ENV: 'staging',
  SECRETS_FILE: '/secrets/worker.json',
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  STORAGE_BUCKET: 'tahub-stg-cv',
  PROBE_PROJECT_ID: 'tahub-probe-test',
  PROBE_REGION: 'asia-southeast1',
  PROBE_BILLING_ACCOUNT: '000000-000000-000000',
  PROBE_NEON_PROJECT_ID: 'synthetic-project-000000',
  PROBE_BACKUPS_BUCKET: 'tahub-stg-backups',
  PROBE_OPS_BUCKET: 'tahub-stg-ops',
};

async function cli(args: string[], over: Record<string, string | undefined> = {}, pass = true) {
  const out: string[] = [];
  const inputs: unknown[] = [];
  const probes: string[] = [];
  const io: CliIo = {
    print: (l) => out.push(l),
    run: async (probe, input) => {
      probes.push(probe);
      inputs.push(input);
      const r: CheckResult = {
        id: 'b.channels-list',
        area: 'b',
        expected: '403',
        got: '403',
        pass,
      };
      return [r];
    },
  };
  const code = await runProbeCli(args, { ...env, ...over }, io);
  return { code, out, inputs, probes };
}

describe('probe entry point', () => {
  it('exits 0 and prints one line per check and a summary when all pass', async () => {
    const { code, out, inputs } = await cli(['--probe=worker']);
    expect(code).toBe(0);
    expect(out.map((l) => JSON.parse(l))).toEqual([
      { probe: 'tc149', id: 'b.channels-list', expected: '403', got: '403', pass: true },
      { probe: 'tc149', checks: 1, failed: 0 },
    ]);
    expect(inputs[0]).toMatchObject({
      env: 'stg',
      r2Endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
      buckets: { cv: 'tahub-stg-cv', backups: 'tahub-stg-backups', ops: 'tahub-stg-ops' },
    });
  });

  it('runs the ops probe under its own test case id (TC-150)', async () => {
    const { code, out, probes } = await cli(['--probe=ops']);
    expect(code).toBe(0);
    expect(probes).toEqual(['ops']);
    expect(out.map((l) => (JSON.parse(l) as { probe: string }).probe)).toEqual(['tc150', 'tc150']);
  });

  it('exits 1 when a check fails', async () => {
    expect((await cli(['--probe=worker'], {}, false)).code).toBe(1);
  });

  it.each([
    ['no probe name', [], {}],
    ['a probe that does not exist yet', ['--probe=api'], {}],
    ['production', ['--probe=worker'], { APP_ENV: 'production' }],
    ['a missing setting', ['--probe=worker'], { PROBE_BILLING_ACCOUNT: undefined }],
  ])('exits 2 and runs nothing for %s', async (_name, args, over) => {
    const { code, inputs } = await cli(args as string[], over);
    expect(code).toBe(2);
    expect(inputs).toEqual([]);
  });

  it('reads every mounted file, the runtime secret first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tahub-probe-'));
    try {
      mkdirSync(join(dir, 'other'));
      writeFileSync(join(dir, 'other', 'extra'), 'extra-file');
      writeFileSync(join(dir, 'worker.json'), 'main-secret');
      expect(readMountedFiles(join(dir, 'worker.json'))).toEqual(['main-secret', 'extra-file']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
