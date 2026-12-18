// Runs the synthetic fixture generator (tests/tools/synthdata, Agent 4) into a cache directory
// under the OS temp dir, so integration tests use the same fixtures as E2E without committing
// them. Only synthetic data ("SYNTHETIC TEST DATA"); never real CVs.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
const CLI = join(REPO, 'tests/tools/synthdata/src/cli.ts');

function run(dir: string, args: string[]): string {
  if (existsSync(join(dir, 'manifest.json'))) return dir;
  mkdirSync(dir, { recursive: true });
  const r = spawnSync(process.execPath, [CLI, ...args, '--out', dir], {
    encoding: 'utf8',
    timeout: 300_000,
  });
  if (r.status !== 0) throw new Error(`synthdata failed: ${r.stderr}`);
  return dir;
}

/** `synthdata edge-files`: bombs, page-count files, encrypted and corrupt PDFs, … */
export function edgeFiles(): string {
  return run(join(tmpdir(), 'tahub-synth-edge-v3'), ['edge-files']);
}

/** `synthdata cvs --defects --formats pdf,docx,doc --text-layer mixed` (seeded). */
export function cvFixtures(count = 12, seed = 7): string {
  return run(join(tmpdir(), `tahub-synth-cvs-${count}-${seed}-v3`), [
    'cvs',
    '--count',
    String(count),
    '--seed',
    String(seed),
    '--defects',
    '--formats',
    'pdf,docx,doc',
    '--text-layer',
    'mixed',
  ]);
}

export interface Truth {
  id: string;
  file: string;
  layout: string;
  language: string;
  textLayer: string;
  format: string;
  pages: number;
  defect: string | null;
  sensitiveSection: boolean;
  name: string | null;
  phones: string[];
  emails: string[];
  birth: { iso: string; precision: string } | null;
  experienceCount: number;
  firstExperienceTitle: string | null;
  educationCount: number;
  wordsExcludingMarker: number | null;
  readableWords?: number | null;
  expected: { status: string; reasons: string[] };
  canary: { nameToken: string; phone: string; sentence: string };
}

export function truth(dir: string, id: string): Truth {
  return JSON.parse(readFileSync(join(dir, `${id}.truth.json`), 'utf8')) as Truth;
}

/** `synthdata photos` from two seeded CVs: page sets, EXIF orientations, 12 MP JPEG, PNG, HEIC stubs. */
export function photoFixtures(): string {
  const cvs = run(join(tmpdir(), 'tahub-synth-photo-src-v3'), [
    'cvs',
    '--count',
    '2',
    '--seed',
    '3',
  ]);
  const out = join(tmpdir(), 'tahub-synth-photos-v3');
  if (existsSync(join(out, 'manifest.json'))) return out;
  mkdirSync(out, { recursive: true });
  const r = spawnSync(
    process.execPath,
    [CLI, 'photos', '--from', cvs, '--seed', '3', '--out', out],
    {
      encoding: 'utf8',
      timeout: 300_000,
    },
  );
  if (r.status !== 0) throw new Error(`synthdata photos failed: ${r.stderr}`);
  return out;
}
