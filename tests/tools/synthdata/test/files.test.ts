import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { OutDir } from '../src/manifest.ts';
import { generateCvs, type CvOptions } from '../src/gen-cvs.ts';
import { generatePhotos, heicStub } from '../src/photos.ts';
import { bigPng, docxWithTotalUncompressed, pdfOfSize } from '../src/edge.ts';
import { buildPdf } from '../src/pdf.ts';
import { verifyManifest } from '../src/verify.ts';
import { LAYOUTS } from '../src/cv.ts';
import { scanText } from '../../guard-repo/src/patterns.ts';
import sharp from 'sharp';

const tmp = mkdtempSync(join(tmpdir(), 'synthdata-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const opts: CvOptions = {
  count: 6,
  seed: 5,
  layouts: LAYOUTS,
  defects: true,
  formats: new Set(['pdf', 'docx'] as const),
  canaryInName: false,
};

async function gen(name: string, o = opts): Promise<string> {
  const out = new OutDir(join(tmp, name));
  await generateCvs(out, o);
  out.writeManifest();
  return out.root;
}

describe('CV generator', () => {
  it('two runs with the same seed are byte-identical (files and manifest)', async () => {
    const a = await gen('a');
    const b = await gen('b');
    expect(readdirSync(a)).toEqual(readdirSync(b));
    for (const f of readdirSync(a))
      expect(readFileSync(join(a, f)).equals(readFileSync(join(b, f))), f).toBe(true);
    const c = await gen('c', { ...opts, seed: 6 });
    expect(
      readFileSync(join(c, 'manifest.json')).equals(readFileSync(join(a, 'manifest.json'))),
    ).toBe(false);
  }, 120000);

  it('writes labelled documents: truth.json per CV, marker, all layouts, defect variants', async () => {
    const dir = await gen('a');
    const truths = readdirSync(dir)
      .filter((f) => f.endsWith('.truth.json'))
      .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
    expect(new Set(truths.map((t) => t.layout))).toEqual(new Set(LAYOUTS));
    const defects = Object.fromEntries(truths.filter((t) => t.defect).map((t) => [t.defect, t]));
    expect(defects['no-name'].expected.reasons).toEqual(['NAME_MISSING']);
    expect(defects['no-contact'].expected.reasons).toEqual(['CONTACT_MISSING']);
    expect(defects['neither'].expected.status).toBe('FAILED');
    expect(defects['phone-only'].emails).toEqual([]);
    expect(defects['email-only'].phones).toEqual([]);
    // Decision #30: the boundary counts the marker's 3 words as ordinary readable words.
    expect(defects['words-29'].readableWords).toBe(29);
    expect(defects['words-30'].readableWords).toBe(30);
    expect(defects['words-29'].wordsExcludingMarker).toBe(26);
    expect(defects['words-30'].wordsExcludingMarker).toBe(27);
    expect(defects['words-30'].textLayer).toBe('absent');
    for (const t of truths) {
      expect(t.marker).toBe('SYNTHETIC TEST DATA');
      expect(t.canary.sentence).toContain('Canary sentence');
    }
    const pdf = readFileSync(join(dir, 'cv-0000.pdf'));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.includes(Buffer.from('SYNTHETIC TEST DATA'))).toBe(true);
    expect(verifyManifest(join(dir, 'manifest.json'))).toMatchObject({ ok: true });
  }, 120000);

  it('the truth data never matches the real-data patterns', async () => {
    const dir = await gen('a');
    for (const f of readdirSync(dir).filter(
      (x) => x.endsWith('.truth.json') || x === 'manifest.json',
    ))
      expect(scanText(readFileSync(join(dir, f), 'utf8')), f).toEqual([]);
  });

  it('tampering with a listed file is caught by fixtures:verify', async () => {
    const dir = await gen('a');
    writeFileSync(join(dir, 'cv-0000.truth.json'), '{}');
    const r = verifyManifest(join(dir, 'manifest.json'));
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('sha256 mismatch');
    writeFileSync(join(dir, 'stray.pdf'), '%PDF-');
    expect(verifyManifest(join(dir, 'manifest.json')).errors.join()).toContain('unlisted file');
  });

  it('PDF has a ToUnicode map and, when pdftotext exists, its text layer round-trips Vietnamese', () => {
    const doc = {
      title: 'x',
      pages: [{ items: [{ t: 'text' as const, x: 10, y: 20, size: 12, text: 'Đặng Nguyễn Đức' }] }],
    };
    const buf = buildPdf(doc);
    expect(buf.toString('latin1')).toContain('/ToUnicode');
    const f = join(tmp, 'rt.pdf');
    writeFileSync(f, buf);
    try {
      const text = execFileSync('pdftotext', [f, '-'], {
        stdio: ['ignore', 'pipe', 'ignore'],
      }).toString();
      expect(text.normalize('NFC')).toContain('Đặng Nguyễn Đức');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; // pdftotext not installed: skip the round trip
    }
  });

  it('DOCX carries the marker in core properties', async () => {
    const dir = await gen('a');
    const docx = readdirSync(dir).find((f) => f.endsWith('.docx'))!;
    const parts = unzipSync(new Uint8Array(readFileSync(join(dir, docx))));
    expect(Buffer.from(parts['docProps/core.xml']!).toString()).toContain('SYNTHETIC TEST DATA');
    expect(Buffer.from(parts['word/document.xml']!).toString()).toContain('SYNTHETIC TEST DATA');
  });
});

describe('photos', () => {
  it('writes EXIF orientation tags, HEIC stubs and page sets, deterministically', async () => {
    const src = await gen('photosrc', {
      ...opts,
      count: 4,
      defects: false,
      layouts: ['single'],
      formats: new Set(['pdf'] as const),
    });
    const a = new OutDir(join(tmp, 'pa'));
    const b = new OutDir(join(tmp, 'pb'));
    await generatePhotos(a, src, 9);
    await generatePhotos(b, src, 9);
    a.writeManifest();
    b.writeManifest();
    for (const e of a.entries)
      expect(b.entries.find((x) => x.path === e.path)?.sha256, e.path).toBe(e.sha256);
    const orientations = new Set<number | undefined>();
    for (const e of a.entries.filter((x) => /-photo-o\d\.jpg$/.test(x.path)))
      orientations.add((await sharp(join(a.root, e.path)).metadata()).orientation);
    expect(orientations).toEqual(new Set([1, 3, 6, 8]));
    expect(a.entries.filter((e) => e.path.includes('-set-p')).length).toBe(3);
    expect(a.entries.some((e) => e.path.endsWith('.png'))).toBe(true);
    const twelve = a.entries.find((e) => e.path.endsWith('12mp.jpg'))!;
    const m = await sharp(join(a.root, twelve.path)).metadata();
    expect((m.width ?? 0) * (m.height ?? 0)).toBe(12_000_000);
    expect(heicStub('t').subarray(4, 12).toString('latin1')).toBe('ftypheic');
  }, 180000);
});

describe('edge-file builders', () => {
  it('pdfOfSize reaches the exact byte count and stays a valid PDF', () => {
    const doc = { title: 'x', pages: [{ items: [] }] };
    for (const n of [200_000, 10 * 1024 * 1024 + 1]) {
      const p = pdfOfSize(n, doc);
      expect(p.length).toBe(n);
      expect(p.subarray(0, 5).toString()).toBe('%PDF-');
      expect(p.subarray(-6).toString()).toContain('%%EOF');
    }
  });
  it('DOCX bomb has exactly the requested total uncompressed size', () => {
    for (const total of [50 * 1024 * 1024, 50 * 1024 * 1024 + 1]) {
      const z = docxWithTotalUncompressed(total);
      expect(z.length).toBeLessThan(200_000);
      const sum = Object.values(unzipSync(new Uint8Array(z))).reduce((s, v) => s + v.length, 0);
      expect(sum).toBe(total);
    }
  });
  it('pixel-bomb PNG declares the huge size in its header but is small on disk', () => {
    const png = bigPng(60000, 60000);
    expect(png.readUInt32BE(16)).toBe(60000);
    expect(png.readUInt32BE(20)).toBe(60000);
    expect(png.length).toBeLessThan(2_000_000);
  }, 60000);
  it('40 MP PNG decodes to exactly 40 megapixels', async () => {
    const m = await sharp(bigPng(8000, 5000)).metadata();
    expect((m.width ?? 0) * (m.height ?? 0)).toBe(40_000_000);
  });
});
