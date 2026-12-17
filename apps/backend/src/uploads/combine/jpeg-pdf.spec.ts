// TC-128 (unit part): the PDF writer is deterministic and keeps the page order.
import { jpegInfo, pdfFromJpegs } from './jpeg-pdf.js';

/** A minimal JPEG header (SOI + SOF0) of the given size; enough for the writer, which embeds it as-is. */
function fakeJpeg(w: number, h: number, tag: number): Buffer {
  return Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0,
    11,
    8,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    3,
    tag,
    0xff,
    0xd9,
  ]);
}

describe('pdfFromJpegs', () => {
  it('reads the size from SOF and writes one page per JPEG, in order, at 300 dpi', () => {
    expect(jpegInfo(fakeJpeg(2480, 3508, 1))).toEqual({ width: 2480, height: 3508, components: 3 });
    const pdf = pdfFromJpegs([fakeJpeg(2480, 3508, 1), fakeJpeg(1000, 500, 2)]).toString('latin1');
    expect(pdf).toMatch(/\/Count 2/);
    expect(pdf).toContain('/MediaBox [0 0 595.2 841.92]');
    expect(pdf.indexOf('/Width 2480')).toBeLessThan(pdf.indexOf('/Width 1000'));
  });

  it('same input → same bytes; no dates, producer or ID', () => {
    const a = pdfFromJpegs([fakeJpeg(10, 10, 1)]);
    expect(pdfFromJpegs([fakeJpeg(10, 10, 1)]).equals(a)).toBe(true);
    expect(a.toString('latin1')).not.toMatch(/CreationDate|ModDate|\/ID|Producer|Info/);
  });

  it('refuses something that is not a JPEG', () => {
    expect(() => pdfFromJpegs([Buffer.from('%PDF-')])).toThrow();
  });
});
