import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { scanText } from './patterns.ts';

export const MARKER = 'SYNTHETIC TEST DATA';
const HERE = dirname(fileURLToPath(import.meta.url));

export type Rule =
  | 'aggregate-schema'
  | 'phone'
  | 'email'
  | 'national-id'
  | 'unlisted-document'
  | 'gitignore'
  | 'fixture-integrity';
export interface Violation {
  rule: Rule;
  file: string;
  line?: number;
  detail: string;
}
export interface GuardOptions {
  root: string;
  /** Scan only files staged in git (pre-commit). */
  staged?: boolean;
  allowlistPath?: string;
  schemaPath?: string;
}
export interface GuardReport {
  violations: Violation[];
  filesScanned: number;
  resultFilesChecked: number;
}

interface Allowlist {
  skipPaths: Array<{ path: string; reason: string }>;
  phones: Array<{ value: string; reason: string }>;
  emails: Array<{ value: string; reason: string }>;
  binaryPathGlobs: Array<{ glob: string; reason: string }>;
  fixtureManifestDirs: string[];
  requiredGitignorePatterns: Array<{ match: string; reason: string }>;
}

const DOC_EXT = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.docm',
  '.dot',
  '.dotx',
  '.xls',
  '.xlsx',
  '.xlsm',
  '.ppt',
  '.pptx',
  '.rtf',
  '.odt',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.heic',
  '.heif',
  '.bmp',
  '.tif',
  '.tiff',
  '.avif',
  '.svg',
  '.ico',
]);
const ALWAYS_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.next', 'coverage', 'out']);

const posix = (p: string): string => p.split(sep).join('/');

function globToRegExp(glob: string): RegExp {
  const re = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '@@DS@@')
    .replace(/\*/g, '[^/]*')
    .replace(/@@DS@@/g, '.*');
  return new RegExp(`^${re}$`);
}

/** Content-based type check, so a renamed file is still caught. */
export function detectDocumentKind(buf: Buffer): string | null {
  const head = buf.subarray(0, 16);
  const s = head.toString('latin1');
  if (s.startsWith('%PDF')) return 'pdf';
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0)
    return 'ole-doc';
  if (s.startsWith('PK\u0003\u0004')) return 'zip-office';
  if (head[0] === 0x89 && s.slice(1, 4) === 'PNG') return 'png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (s.startsWith('GIF8')) return 'gif';
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'webp';
  if (s.slice(4, 8) === 'ftyp' && /heic|heix|mif1|avif/.test(s.slice(8, 16))) return 'heif';
  return null;
}

function listFiles(root: string, staged: boolean): string[] {
  const isGit = existsSync(join(root, '.git'));
  if (isGit) {
    const args = staged
      ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
      : ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
    const out = execFileSync('git', args, { cwd: root, maxBuffer: 256 * 1024 * 1024 }).toString(
      'utf8',
    );
    return out
      .split('\0')
      .filter(Boolean)
      .filter((f) => existsSync(join(root, f)));
  }
  if (staged) throw new Error('--staged needs a git repository');
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!ALWAYS_SKIP_DIRS.has(e.name)) walk(join(dir, e.name));
      } else if (e.isFile()) files.push(posix(relative(root, join(dir, e.name))));
    }
  };
  walk(root);
  return files;
}

interface FixtureEntry {
  path: string;
  sha256: string;
}

/** Manifests under the allowlisted fixture directories: path -> expected sha256. */
function loadFixtureManifests(
  root: string,
  dirs: string[],
  violations: Violation[],
): Map<string, FixtureEntry> {
  const listed = new Map<string, FixtureEntry>();
  const visit = (abs: string): void => {
    if (!existsSync(abs) || !statSync(abs).isDirectory()) return;
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const p = join(abs, e.name);
      if (e.isDirectory()) {
        if (!ALWAYS_SKIP_DIRS.has(e.name)) visit(p);
        continue;
      }
      if (e.name !== 'manifest.json') continue;
      const rel = posix(relative(root, p));
      let m: { marker?: string; files?: FixtureEntry[] };
      try {
        m = JSON.parse(readFileSync(p, 'utf8'));
      } catch {
        violations.push({
          rule: 'fixture-integrity',
          file: rel,
          detail: 'manifest is not valid JSON',
        });
        continue;
      }
      if (m.marker !== MARKER) {
        violations.push({
          rule: 'fixture-integrity',
          file: rel,
          detail: `manifest lacks the "${MARKER}" marker; its files are not allowlisted`,
        });
        continue;
      }
      for (const f of m.files ?? []) listed.set(posix(join(dirname(rel), f.path)), f);
    }
  };
  for (const d of dirs) visit(resolve(root, d));
  return listed;
}

export function runGuard(opts: GuardOptions): GuardReport {
  const root = resolve(opts.root);
  const allow = JSON.parse(
    readFileSync(opts.allowlistPath ?? join(HERE, '..', 'allowlist.json'), 'utf8'),
  ) as Allowlist;
  const schemaPath =
    opts.schemaPath ??
    join(HERE, '..', '..', '..', 'benchmarks', 'real-cv', 'aggregate.schema.json');
  const violations: Violation[] = [];
  const staged = opts.staged ?? false;

  // (a) aggregate results
  let resultFilesChecked = 0;
  const resultsDir = join(root, 'docs', 'test', 'benchmark-results');
  if (!existsSync(schemaPath)) throw new Error(`aggregate schema not found: ${schemaPath}`);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(JSON.parse(readFileSync(schemaPath, 'utf8')) as object);
  const resultFiles = listFiles(root, staged).filter((f) =>
    f.startsWith('docs/test/benchmark-results/'),
  );
  if (!staged && existsSync(resultsDir)) {
    for (const f of readdirSync(resultsDir)) {
      const rel = `docs/test/benchmark-results/${f}`;
      if (!resultFiles.includes(rel) && statSync(join(resultsDir, f)).isFile())
        resultFiles.push(rel);
    }
  }
  for (const rel of resultFiles) {
    if (/(^|\/)\.gitkeep$|(^|\/)README\.md$/i.test(rel)) continue; // README here would be free text
    resultFilesChecked++;
    if (!/^docs\/test\/benchmark-results\/real-cv-\d{4}-\d{2}-\d{2}\.json$/.test(rel)) {
      violations.push({
        rule: 'aggregate-schema',
        file: rel,
        detail:
          'only real-cv-<yyyy-mm-dd>.json files may live in benchmark-results/ (no free-text results)',
      });
      continue;
    }
    try {
      const data: unknown = JSON.parse(readFileSync(join(root, rel), 'utf8'));
      if (!validate(data))
        for (const e of validate.errors ?? [])
          violations.push({
            rule: 'aggregate-schema',
            file: rel,
            detail: `${e.instancePath || '/'} ${e.message ?? 'invalid'}${e.params && 'additionalProperty' in e.params ? ` (${String(e.params['additionalProperty'])})` : ''}`,
          });
    } catch (err) {
      violations.push({
        rule: 'aggregate-schema',
        file: rel,
        detail: `not valid JSON: ${(err as Error).message}`,
      });
    }
  }

  // (c) gitignore
  const gi = join(root, '.gitignore');
  const giText = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
  for (const req of allow.requiredGitignorePatterns) {
    const ok = giText
      .split('\n')
      .some((l) => l.trim() && !l.trim().startsWith('#') && l.includes(req.match));
    if (!ok)
      violations.push({
        rule: 'gitignore',
        file: '.gitignore',
        detail: `no ignore pattern containing "${req.match}" (${req.reason})`,
      });
  }

  // (b) repository scan
  const files = listFiles(root, staged);
  const fixtures = loadFixtureManifests(root, allow.fixtureManifestDirs, violations);
  const skip = new Set(allow.skipPaths.map((s) => s.path));
  const binaryGlobs = allow.binaryPathGlobs.map((g) => globToRegExp(g.glob));
  const allowedPhones = new Set(allow.phones.map((p) => p.value));
  const allowedEmails = new Set(allow.emails.map((e) => e.value.toLowerCase()));
  let scanned = 0;

  for (const rel of files) {
    if (skip.has(rel) || rel.split('/').some((seg) => ALWAYS_SKIP_DIRS.has(seg))) continue;
    const abs = join(root, rel);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const buf = readFileSync(abs);
    scanned++;

    const fixture = fixtures.get(rel);
    if (fixture) {
      const sha = createHash('sha256').update(buf).digest('hex');
      if (sha !== fixture.sha256)
        violations.push({
          rule: 'fixture-integrity',
          file: rel,
          detail: 'content differs from its manifest sha256 (a listed fixture was edited)',
        });
      continue; // allowlisted synthetic fixture: not scanned for patterns
    }

    const ext = rel.includes('.') ? rel.slice(rel.lastIndexOf('.')).toLowerCase() : '';
    const kind = detectDocumentKind(buf);
    const looksDocument = DOC_EXT.has(ext) || kind !== null;
    // zip-office magic also matches .xlsx etc.; plain .zip/.jar are not documents, only flag when the extension is a document one or the type is pdf/image/ole
    const flag = DOC_EXT.has(ext) || (kind !== null && kind !== 'zip-office');
    if (looksDocument && flag && !binaryGlobs.some((re) => re.test(rel))) {
      violations.push({
        rule: 'unlisted-document',
        file: rel,
        detail: `${kind ?? ext.slice(1)} file not listed in a synthetic fixture manifest`,
      });
    }
    if (buf.length > 4 * 1024 * 1024 || buf.subarray(0, 8000).includes(0)) continue; // binary or huge: type check above is all we do
    for (const f of scanText(buf.toString('utf8'), { allowedEmails, allowedPhones })) {
      violations.push({
        rule: f.kind,
        file: rel,
        line: f.line,
        detail: `${f.kind} pattern (${f.masked})`,
      });
    }
  }
  return { violations, filesScanned: scanned, resultFilesChecked };
}
