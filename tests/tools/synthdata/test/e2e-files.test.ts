// T-032: run-time upload files for the M1.3 E2E specs: unique per tag, marked synthetic, right
// magic bytes for what each one is meant to test.
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MARKER } from '../src/constants.ts';
import { sha256 } from '../src/manifest.ts';
import {
  exeAsPdf,
  oversizedPdf,
  pageJpegs,
  simpleCvPdf,
  simpleCvPhotos,
  uniquePdf,
  uniquePhone,
  zipFile,
} from '../src/e2e-files.ts';

describe('e2e upload files', () => {
  const pdf = Buffer.from(`%PDF-1.4\n% ${MARKER}\n%%EOF\n`, 'latin1');

  it('uniquePdf keeps the PDF header and changes the SHA-256 per tag', () => {
    const a = uniquePdf(pdf, 'a');
    const b = uniquePdf(pdf, 'b');
    expect(a.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(sha256(a)).not.toBe(sha256(b));
    expect(sha256(uniquePdf(pdf, 'a'))).toBe(sha256(a));
  });

  it('exeAsPdf starts with MZ; zipFile with PK; oversizedPdf has the exact size', () => {
    expect(exeAsPdf('t').subarray(0, 2).toString('latin1')).toBe('MZ');
    expect(zipFile('t').subarray(0, 2).toString('latin1')).toBe('PK');
    const big = oversizedPdf(10 * 1024 * 1024 + 1, 't');
    expect(big.length).toBe(10 * 1024 * 1024 + 1);
    expect(big.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('pageJpegs gives n distinct JPEG pages under 10 MB, unique per tag', async () => {
    const pages = await pageJpegs(4, 'run-1');
    expect(pages).toHaveLength(4);
    expect(new Set(pages.map(sha256)).size).toBe(4);
    for (const p of pages) {
      const m = await sharp(p).metadata();
      expect(m.format).toBe('jpeg');
      expect(p.length).toBeLessThan(10 * 1024 * 1024);
    }
    const other = await pageJpegs(1, 'run-2');
    expect(sha256(other[0] as Buffer)).not.toBe(sha256(pages[0] as Buffer));
  });

  // T-043 (M1.4): drafts with exactly the given contacts, which never collide across tests.
  it('uniquePhone is stable per key, differs between keys and has the synthetic shape', () => {
    expect(uniquePhone('a')).toBe(uniquePhone('a'));
    expect(uniquePhone('a')).not.toBe(uniquePhone('b'));
    expect(uniquePhone('a')).toMatch(/^0\d{2}000\d{4}$/);
  });

  it('simpleCvPdf is a PDF unique per tag; simpleCvPhotos gives one JPEG per page', async () => {
    const cv = { fullName: 'Trần Thị Duyệt', phone: uniquePhone('k'), email: 'k@example.test' };
    const a = simpleCvPdf(cv, 'a');
    expect(a.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(sha256(a)).not.toBe(sha256(simpleCvPdf(cv, 'b')));
    const photos = await simpleCvPhotos({ ...cv, pages: 2 }, 'a');
    expect(photos).toHaveLength(2);
    for (const p of photos) expect((await sharp(p).metadata()).format).toBe('jpeg');
  });
});
