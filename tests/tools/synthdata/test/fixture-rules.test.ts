// T-032 wave 2: the fixture rules the backend's parser run relies on.
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readableWords } from '../src/cv.ts';
import { docxLowRatio } from '../src/edge.ts';
import { buildPdf } from '../src/pdf.ts';
import type { Doc } from '../src/doc.ts';

describe('readable words (P-13: tokens with at least 2 letters)', () => {
  it('counts letters, not digits or one-letter tokens', () => {
    expect(readableWords('Nguyễn Văn A 0320000123 lý a@example.test x1 ab')).toBe(5);
  });
});

describe('NFD text in a PDF text layer', () => {
  it('maps each decomposed cluster to its own ToUnicode entry (the NFD sequence), not to one shared glyph', () => {
    const name = 'Nguyễn Tuấn'.normalize('NFD');
    const doc: Doc = {
      title: 't',
      pages: [{ items: [{ t: 'text', x: 10, y: 10, size: 12, text: name }] }],
    };
    const pdf = buildPdf(doc);
    // Inflate every stream and look for the ToUnicode entries of the two clusters.
    const text = pdf.toString('latin1');
    const streams = [...text.matchAll(/stream\r?\n([\s\S]*?)endstream/g)].map((m) => {
      try {
        return inflateSync(Buffer.from(m[1] as string, 'latin1')).toString('latin1');
      } catch {
        return '';
      }
    });
    const cmap = streams.find((s) => s.includes('beginbfchar')) ?? '';
    const hex = (s: string): string =>
      [...s]
        .map((c) => (c.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0'))
        .join('');
    expect(cmap).toContain(`<${hex('ễ'.normalize('NFD'))}>`);
    expect(cmap).toContain(`<${hex('ấ'.normalize('NFD'))}>`);
    expect(text).toContain('/CIDToGIDMap');
  });
});

describe('low-ratio DOCX size boundary', () => {
  it('sums to the exact uncompressed size at a ratio far below 100 and a file under 10 MiB', () => {
    const total = 50 * 1024 * 1024;
    const f = docxLowRatio(total, 's');
    expect(f.length).toBeLessThan(10 * 1024 * 1024);
    expect(total / f.length).toBeLessThan(20);
    // central directory: sum of uncompressed sizes
    let sum = 0;
    for (let i = f.length - 22; i >= 0; i--) {
      if (f.readUInt32LE(i) === 0x06054b50) {
        let p = f.readUInt32LE(i + 16);
        const n = f.readUInt16LE(i + 10);
        for (let k = 0; k < n; k++) {
          sum += f.readUInt32LE(p + 24);
          p += 46 + f.readUInt16LE(p + 28) + f.readUInt16LE(p + 30) + f.readUInt16LE(p + 32);
        }
        break;
      }
    }
    expect(sum).toBe(total);
  }, 60_000);
});
