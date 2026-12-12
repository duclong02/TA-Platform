import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectDocumentKind, runGuard } from '../src/guard.ts';
import { isRealLookingPhone, isSafeEmail, scanText } from '../src/patterns.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../../..');
const CLI = join(HERE, '../src/cli.ts');
const SCHEMA = readSchema();

function readSchema(): string {
  return join(REPO, 'tests/benchmarks/real-cv/aggregate.schema.json');
}

// Planted values are assembled at run time so this test file itself stays clean under the guard.
const FAKE_PHONE = ['09', '12', '345', '678'].join('');
const FAKE_PHONE_INTL = ['+84 ', '91', '2 345 ', '678'].join('');
const FAKE_PHONE_LEGACY = ['01', '62', '1234567'].join('');
const FAKE_EMAIL = ['someone', 'at-company.vn'].join('@');
const FAKE_ID = ['001', '090', '123456'].join('');

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'guard-test-'));
  put('.gitignore', 'node_modules/\n**/HR_Platform/\n');
  put('README.md', '# clean\n');
  mkdirSync(join(root, 'docs/test/benchmark-results'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(rel: string, data: string | Buffer): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), data);
}
const guard = (): ReturnType<typeof runGuard> => runGuard({ root, schemaPath: SCHEMA });
const rules = (): string[] => guard().violations.map((v) => v.rule);

const validAggregate = (): Record<string, unknown> => ({
  schemaVersion: 1,
  runDate: '2026-12-11',
  parserVersion: 'abc1234',
  sampleId: 'A',
  seed: 42,
  populationSize: 900,
  sampleSize: 300,
  counts: {
    phoneOrEmailFound: 290,
    nameAndContactFound: 270,
    failed: 20,
    failedByReason: {
      FILE_UNREADABLE: 5,
      FILE_TOO_LONG: 1,
      PARSER_ERROR: 2,
      NAME_MISSING: 7,
      CONTACT_MISSING: 5,
    },
    textLayer: 250,
    ocrUsed: 50,
  },
  rates: { phoneOrEmailFound: 0.97, nameAndContactFound: 0.9, failed: 0.07 },
  ci95: {
    phoneOrEmailFound: { low: 0.94, high: 0.98 },
    nameAndContactFound: { low: 0.86, high: 0.93 },
    failed: { low: 0.04, high: 0.1 },
  },
  gate: { phoneOrEmailFound: true, nameAndContactFound: true, failed: true },
});

describe('clean tree', () => {
  it('passes', () => {
    const r = guard();
    expect(r.violations).toEqual([]);
  });
  it('the real repository passes (TC-120, clean case)', () => {
    expect(runGuard({ root: REPO }).violations).toEqual([]);
  });
});

describe('planted violations of each kind fail (TC-120)', () => {
  it.each([
    ['national number', FAKE_PHONE],
    ['international form', FAKE_PHONE_INTL],
    ['legacy 11-digit', FAKE_PHONE_LEGACY],
  ])('Vietnamese mobile (%s)', (_n, phone) => {
    put('src/notes.ts', `// call ${phone} tomorrow\n`);
    const v = guard().violations;
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ rule: 'phone', file: 'src/notes.ts', line: 1 });
    expect(JSON.stringify(v)).not.toContain(phone.replace(/\D/g, '')); // the guard never echoes the value
  });
  it('e-mail outside example.test / example.com / .invalid', () => {
    put('docs/x.md', `contact ${FAKE_EMAIL}\n`);
    expect(rules()).toEqual(['email']);
  });
  it('national-ID-like number', () => {
    put('docs/x.md', `id ${FAKE_ID}\n`);
    expect(rules()).toEqual(['national-id']);
  });
  it('unlisted PDF, by extension and by content under another name', () => {
    put('docs/cv.pdf', '%PDF-1.4\n%%EOF');
    put('docs/renamed.txt', '%PDF-1.4\n%%EOF');
    const v = guard().violations;
    expect(v.map((x) => x.rule)).toEqual(['unlisted-document', 'unlisted-document']);
    expect(v.map((x) => x.file).sort()).toEqual(['docs/cv.pdf', 'docs/renamed.txt']);
  });
  it('unlisted image and Word file', () => {
    put('a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]));
    put('b.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]));
    put('c.docx', 'not really');
    expect(rules()).toEqual(['unlisted-document', 'unlisted-document', 'unlisted-document']);
  });
  it('missing real-CV folder pattern in .gitignore', () => {
    put('.gitignore', 'node_modules/\n');
    expect(rules()).toEqual(['gitignore']);
  });
  it('a commented-out ignore line does not count', () => {
    put('.gitignore', '# **/HR_Platform/\n');
    expect(rules()).toEqual(['gitignore']);
  });
});

describe('aggregate schema', () => {
  it('accepts a valid result', () => {
    put('docs/test/benchmark-results/real-cv-2026-12-11.json', JSON.stringify(validAggregate()));
    const r = guard();
    expect(r.violations).toEqual([]);
    expect(r.resultFilesChecked).toBe(1);
  });
  it('refuses an extra key, such as a file name', () => {
    put(
      'docs/test/benchmark-results/real-cv-2026-12-11.json',
      JSON.stringify({ ...validAggregate(), note: 'free text' }),
    );
    const v = guard().violations;
    expect(v.map((x) => x.rule)).toEqual(['aggregate-schema']);
    expect(v[0]!.detail).toContain('note');
  });
  it('refuses a nested extra key and a string where a number belongs', () => {
    const a = validAggregate() as { counts: Record<string, unknown> };
    a.counts['perFile'] = [1, 2];
    a.counts['failed'] = 'twenty';
    put('docs/test/benchmark-results/real-cv-2026-12-11.json', JSON.stringify(a));
    expect(guard().violations.length).toBeGreaterThanOrEqual(2);
  });
  it('refuses a rate above 1 and a missing required key', () => {
    const a = validAggregate() as { rates: Record<string, unknown> } & Record<string, unknown>;
    a.rates['failed'] = 1.5;
    delete a['gate'];
    put('docs/test/benchmark-results/real-cv-2026-12-11.json', JSON.stringify(a));
    const d = guard()
      .violations.map((v) => v.detail)
      .join('|');
    expect(d).toContain('<= 1');
    expect(d).toContain('required');
  });
  it('refuses any other file in the results folder (no free-text .md)', () => {
    put('docs/test/benchmark-results/notes.md', 'free text about candidates\n');
    put('docs/test/benchmark-results/real-cv-2026-12-11.json', 'not json');
    expect(guard().violations.map((v) => v.rule)).toEqual(['aggregate-schema', 'aggregate-schema']);
  });
  it('the schema file in the repository compiles and is closed (additionalProperties false everywhere)', async () => {
    const schema = JSON.parse((await import('node:fs')).readFileSync(SCHEMA, 'utf8')) as Record<
      string,
      unknown
    >;
    const open: string[] = [];
    const walk = (n: unknown, path: string): void => {
      if (!n || typeof n !== 'object') return;
      const o = n as Record<string, unknown>;
      if (o['type'] === 'object' && o['additionalProperties'] !== false) open.push(path);
      for (const [k, v] of Object.entries(o)) walk(v, `${path}/${k}`);
    };
    walk(schema, '');
    expect(open).toEqual([]);
  });
});

describe('synthetic fixture allowlist', () => {
  const fixture = (content: string, marker = 'SYNTHETIC TEST DATA'): void => {
    const sha = createHash('sha256').update(content).digest('hex');
    put('tests/fixtures/synthetic/cv-0.txt', content);
    put(
      'tests/fixtures/synthetic/manifest.json',
      JSON.stringify({ marker, files: [{ path: 'cv-0.txt', sha256: sha, bytes: content.length }] }),
    );
  };
  it('a listed fixture with the marker may carry a phone number and an e-mail', () => {
    fixture(`${FAKE_PHONE} ${FAKE_EMAIL}\n`);
    expect(guard().violations).toEqual([]);
  });
  it('a listed binary fixture is not an unlisted document', () => {
    const buf = Buffer.from('%PDF-1.4 fixture');
    put('tests/fixtures/synthetic/x.pdf', buf);
    put(
      'tests/fixtures/synthetic/manifest.json',
      JSON.stringify({
        marker: 'SYNTHETIC TEST DATA',
        files: [
          {
            path: 'x.pdf',
            sha256: createHash('sha256').update(buf).digest('hex'),
            bytes: buf.length,
          },
        ],
      }),
    );
    expect(guard().violations).toEqual([]);
  });
  it('a manifest without the marker allowlists nothing', () => {
    fixture(`${FAKE_PHONE}\n`, 'something else');
    expect(rules()).toContain('fixture-integrity');
    expect(rules()).toContain('phone');
  });
  it('editing a listed fixture breaks its hash', () => {
    fixture('hello\n');
    put('tests/fixtures/synthetic/cv-0.txt', `changed ${FAKE_PHONE}\n`);
    expect(rules()).toEqual(['fixture-integrity']);
  });
  it('a fixture-looking directory elsewhere is not allowlisted', () => {
    put('docs/fixtures/cv.txt', `${FAKE_PHONE}\n`);
    expect(rules()).toEqual(['phone']);
  });
  it('the synthetic shape (last 7 digits 000xxxx) and safe e-mail domains are accepted anywhere', () => {
    put(
      'docs/x.md',
      `0900 001 234, +84 900 001 234, a@example.test, b@example.com, c@mail.invalid, d@sub.example.com\n`,
    );
    expect(guard().violations).toEqual([]);
  });
});

describe('patterns', () => {
  it('detects real-looking numbers in common spellings', () => {
    for (const s of [
      FAKE_PHONE,
      FAKE_PHONE_INTL,
      ['84', '912345678'].join(''),
      ['0912', '.', '345', '.', '678'].join(''),
      FAKE_PHONE_LEGACY,
    ])
      expect(isRealLookingPhone(s), s).toBe(true);
  });
  it('does not flag non-mobile or malformed numbers, ids, versions or hashes', () => {
    for (const s of ['0243 123 4567', '12345', '2026-12-11', '1234567890123'])
      expect(isRealLookingPhone(s), s).toBe(false);
    expect(scanText('sha 0a1b2c3d4e5f60912345678aa version 1.2.3 build 20261211')).toEqual([]);
  });
  it('e-mail domain rules', () => {
    expect(isSafeEmail('a@example.test')).toBe(true);
    expect(isSafeEmail('a@x.example.com')).toBe(true);
    expect(isSafeEmail('a@x.invalid')).toBe(true);
    expect(isSafeEmail(['a', 'gmail.com'].join('@'))).toBe(false);
    expect(isSafeEmail(['a', 'notexample.com'].join('@'))).toBe(false);
  });
  it('detects document types by content', () => {
    expect(detectDocumentKind(Buffer.from('%PDF-1.7'))).toBe('pdf');
    expect(detectDocumentKind(Buffer.from('hello world'))).toBeNull();
  });
});

describe('CLI exit codes', () => {
  const run = (...args: string[]): { code: number | null; out: string } => {
    const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  it('0 on a clean tree', () => {
    const r = run('--root', root);
    expect(r.code).toBe(0);
    expect(r.out).toContain('OK');
  });
  it('1 on a planted phone number, naming the file but not the number', () => {
    put('src/a.ts', `const p = '${FAKE_PHONE}';\n`);
    const r = run('--root', root);
    expect(r.code).toBe(1);
    expect(r.out).toContain('src/a.ts:1');
    expect(r.out).not.toContain(FAKE_PHONE);
  });
  it('2 on a bad argument', () => {
    expect(run('--nope').code).toBe(2);
  });
});
