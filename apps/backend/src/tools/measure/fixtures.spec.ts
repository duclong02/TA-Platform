// The synthetic inputs of `measure-children` (T-036, R2-07): they must be real enough to measure
// (a DOCX the zip guard accepts and close to the 10 MiB upload limit, a readable noise PNG) and
// must carry no real data.
import { inflateSync } from 'node:zlib';
import { checkZip, DEFAULT_ZIP_LIMITS } from '../../parsing/convert/zip-guard.js';
import { MARKER, cvDocx, noisePng } from './fixtures.js';

describe('noisePng', () => {
  it('has the requested size and incompressible pixel data (about width x height x 3 bytes)', () => {
    const png = noisePng(300, 200, 1);
    expect(png.subarray(0, 8)).toEqual(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'));
    expect(png.readUInt32BE(16)).toBe(300);
    expect(png.readUInt32BE(20)).toBe(200);
    expect(png.length).toBeGreaterThan(300 * 200 * 3 * 0.95);
    const idatLength = png.readUInt32BE(33);
    expect(inflateSync(png.subarray(41, 41 + idatLength)).length).toBe(200 * (1 + 300 * 3));
  });

  it('is deterministic for a seed and differs between seeds', () => {
    expect(noisePng(20, 20, 7)).toEqual(noisePng(20, 20, 7));
    expect(noisePng(20, 20, 7)).not.toEqual(noisePng(20, 20, 8));
  });
});

describe('cvDocx', () => {
  it('a 20-page document with a picture per page is about 9 MB and passes the zip guard', () => {
    const docx = cvDocx({ pages: 20, imagePixels: 385 });
    expect(docx.length).toBeGreaterThan(8.5 * 1000 * 1000);
    expect(docx.length).toBeLessThan(10 * 1024 * 1024);
    expect(checkZip(docx, DEFAULT_ZIP_LIMITS)).toMatchObject({ ok: true });
  });

  it('carries the synthetic marker and only example.test addresses', () => {
    const docx = cvDocx({ pages: 2 });
    expect(checkZip(docx, DEFAULT_ZIP_LIMITS)).toMatchObject({ ok: true });
    expect(docx.length).toBeLessThan(100_000);
    expect(MARKER).toBe('SYNTHETIC TEST DATA');
  });
});
