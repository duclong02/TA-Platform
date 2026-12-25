// The .doc fixtures are converted by LibreOffice. A failed conversion must say why (an ignored
// stderr hid a CI failure), and each run gets its own profile so it works under any uid.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { convertDocxToDoc } from '../src/soffice.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synthdata-soffice-test-'));
  writeFileSync(join(dir, 'cv-x.docx'), 'synthetic');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A stand-in for soffice: a shell script with the given body. */
function stub(body: string): string {
  const path = join(dir, 'soffice-stub');
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe('convertDocxToDoc', () => {
  it('runs headless with a profile inside its temp dir and returns the .doc path', () => {
    const cmd = stub(`printf '%s\\n' "$@" > "${dir}/args"; : > "${dir}/cv-x.doc"`);
    expect(convertDocxToDoc(dir, 'cv-x', cmd)).toBe(join(dir, 'cv-x.doc'));
    expect(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n')).toEqual([
      `-env:UserInstallation=${pathToFileURL(join(dir, 'profile')).href}`,
      '--headless',
      '--convert-to',
      'doc',
      '--outdir',
      dir,
      join(dir, 'cv-x.docx'),
    ]);
  });
  it('puts stderr into the error when the conversion fails', () => {
    const cmd = stub('echo "synthetic: profile is not writable" >&2; exit 77');
    expect(() => convertDocxToDoc(dir, 'cv-x', cmd)).toThrow(
      /cv-x.*exit 77[\s\S]*synthetic: profile is not writable/,
    );
  });
  it('fails with the output when soffice exits 0 without writing the file', () => {
    const cmd = stub('echo "synthetic: source file could not be loaded" >&2');
    expect(() => convertDocxToDoc(dir, 'cv-x', cmd)).toThrow(
      /no cv-x\.doc written[\s\S]*synthetic: source file could not be loaded/,
    );
    expect(existsSync(join(dir, 'cv-x.doc'))).toBe(false);
  });
  it('says so when the command cannot be started', () => {
    expect(() => convertDocxToDoc(dir, 'cv-x', join(dir, 'missing'))).toThrow(/ENOENT/);
  });
});
