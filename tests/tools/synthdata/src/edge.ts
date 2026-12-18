import { Rng } from './rng.ts';
import { Zlib } from 'fflate';
import sharp from 'sharp';
import { OutDir } from './manifest.ts';
import { buildPdf } from './pdf.ts';
import { makeZip } from './zip.ts';
import { MARKER } from './constants.ts';
import { PAGE_H, type Doc } from './doc.ts';
import { buildDocx } from './docx.ts';
import { buildContent, planCvs, talentForCv } from './cv.ts';

const MIB = 1024 * 1024;

function textDoc(title: string, pageCount: number): Doc {
  return {
    title,
    pages: Array.from({ length: pageCount }, (_, i) => ({
      items: [
        {
          t: 'text' as const,
          x: 40,
          y: 60,
          size: 11,
          text: `Trang ${i + 1} / Page ${i + 1} of ${pageCount} - ${MARKER}`,
        },
        { t: 'text' as const, x: 40, y: PAGE_H - 18, size: 7, text: MARKER, gray: 0.4 },
      ],
    })),
  };
}

/** A valid PDF of exactly `target` bytes (padding is an unused object, found by fixed-point iteration). */
export function pdfOfSize(target: number, doc: Doc): Buffer {
  let pad = Math.max(0, target - buildPdf(doc).length - 60);
  for (let i = 0; i < 6; i++) {
    const size = buildPdf(doc, { padBytes: pad }).length;
    if (size === target) break;
    pad += target - size;
  }
  const out = buildPdf(doc, { padBytes: pad });
  if (out.length !== target)
    throw new Error(`could not reach exact size ${target}, got ${out.length}`);
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(...parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts)
    for (let i = 0; i < p.length; i++)
      c = (CRC_TABLE[(c ^ (p[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(t, data), 0);
  return Buffer.concat([len, t, data, crc]);
}

/** Solid 1-bit grayscale PNG of w x h pixels, streamed through deflate so a 60,000 x 60,000 file never exists raw in memory. */
export function bigPng(w: number, h: number, textLabel = MARKER): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 0; // grayscale
  const rowBytes = 1 + Math.ceil(w / 8);
  const compressed: Uint8Array[] = [];
  const d = new Zlib({ level: 9 });
  d.ondata = (c) => void compressed.push(c);
  const zeroRows = new Uint8Array(rowBytes * 1024);
  let rows = h;
  while (rows > 0) {
    const n = Math.min(rows, 1024);
    d.push(n === 1024 ? zeroRows : zeroRows.subarray(0, rowBytes * n), false);
    rows -= n;
  }
  d.push(new Uint8Array(0), true);
  const text = chunk('tEXt', Buffer.from(`Comment\0${textLabel}`, 'latin1'));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    text,
    chunk('IDAT', Buffer.concat(compressed)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** Factor n+1 = w*h with both sides below 2^31 and as square as possible; falls back to n x 1... (w >= 1). */
function widthHeight(pixels: number): [number, number] {
  for (let a = Math.floor(Math.sqrt(pixels)); a > 1; a--)
    if (pixels % a === 0) return [pixels / a, a];
  return [pixels, 1];
}

export function docxWithTotalUncompressed(total: number): Buffer {
  // Small parts first, then one filler part that makes the uncompressed sum exact.
  const base = baseDocxParts();
  const small = Object.values(base).reduce((s, v) => s + Buffer.byteLength(v), 0);
  return makeZip({ ...base, 'word/media/filler.bin': new Uint8Array(Math.max(0, total - small)) });
}

/**
 * A minimal but VALID Word document (content types with the main-document override, package
 * relationship to word/document.xml), so LibreOffice can load it: the bomb and entry-count files
 * then test the limits themselves, not a broken package (T-032 wave 2). Extra media parts
 * (`.bin`) get a default content type.
 */
function baseDocxParts(): Record<string, string> {
  return {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${MARKER}</w:t></w:r></w:p></w:body></w:document>`,
  };
}

/**
 * A DOCX whose parts sum to exactly `total` uncompressed bytes at a LOW ratio (about 10:1, far
 * below the limit of 100), so only the size rule can reject it. The filler is mostly one byte
 * with 4 % seeded random bytes; the file stays near 5 MiB, under the 10 MiB upload limit.
 */
export function docxLowRatio(total: number, seed: string): Buffer {
  const base = baseDocxParts();
  const small = Object.values(base).reduce((sum, v) => sum + Buffer.byteLength(v), 0);
  const filler = new Uint8Array(Math.max(0, total - small)).fill(0x41);
  const rng = new Rng(seed);
  for (let i = 0; i < filler.length; i++)
    if (rng.next() < 0.04) filler[i] = Math.floor(rng.next() * 256);
  return makeZip({ ...base, 'word/media/filler.bin': filler });
}

export async function generateEdgeFiles(out: OutDir): Promise<void> {
  const one = textDoc('edge one page', 1);
  const valid = buildPdf(one);
  out.write('valid-1p.pdf', valid, 'edge-valid', 'pdf-info', { pages: 1 });
  for (const n of [19, 20, 21])
    out.write(`pages-${n}.pdf`, buildPdf(textDoc(`edge ${n} pages`, n)), 'edge-pages', 'pdf-info', {
      pages: n,
      expected: n > 20 ? 'FILE_TOO_LONG' : 'parsed',
    });
  const big = buildPdf(textDoc('edge 5000 pages', 5000));
  out.write('pages-5000.pdf', big, 'edge-pages', 'pdf-info', {
    pages: 5000,
    expected: 'FILE_TOO_LONG',
    underTenMb: big.length < 10 * MIB,
  });

  // scanned 21-page PDF: one shared tiny blank JPEG page
  const blank = await sharp({
    create: { width: 413, height: 584, channels: 3, background: '#ffffff' },
  })
    .jpeg({ quality: 60 })
    .toBuffer();
  const scan = { jpeg: blank, widthPx: 413, heightPx: 584 };
  const scanDoc = textDoc('edge scanned 21', 21);
  out.write(
    'pages-21-scanned.pdf',
    buildPdf(scanDoc, { imagePages: new Map(scanDoc.pages.map((_, i) => [i, scan])) }),
    'edge-pages',
    'pdf-info',
    { pages: 21, textLayer: 'absent', expected: 'FILE_TOO_LONG' },
  );

  out.write(
    'corrupt-truncated.pdf',
    valid.subarray(0, Math.floor(valid.length * 0.6)),
    'edge-corrupt',
    'manifest-only',
    { expected: 'FILE_UNREADABLE' },
  );
  out.write('zero-bytes.pdf', new Uint8Array(0), 'edge-corrupt', 'manifest-only', {
    expected: 'FILE_UNREADABLE',
  });
  out.write(
    'encrypted-password.pdf',
    buildPdf(one, { encryptStub: true }),
    'edge-encrypted',
    'pdf-info',
    {
      expected: 'FILE_UNREADABLE',
      note: 'inert /Encrypt stub: readers ask for a password; content is not decryptable',
    },
  );
  out.write(
    'exe-as-pdf.pdf',
    Buffer.concat([
      Buffer.from('MZ'),
      Buffer.from(`\x90\0 This is an inert test stub, not a program. ${MARKER}\n`, 'latin1'),
    ]),
    'edge-wrong-type',
    'manifest-only',
    { expected: 'FILE_UNREADABLE', realType: 'application/x-msdownload (stub)' },
  );
  out.write(
    'png-as-pdf.pdf',
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ccc' } })
      .png()
      .toBuffer(),
    'edge-wrong-type',
    'manifest-only',
    { realType: 'image/png' },
  );
  out.write('pdf-as-docx.docx', valid, 'edge-wrong-type', 'pdf-info', {
    realType: 'application/pdf',
  });
  out.write(
    'polyglot-pdf-zip.pdf',
    Buffer.concat([valid, makeZip({ 'readme.txt': `${MARKER} polyglot zip part` })]),
    'edge-polyglot',
    'pdf-info',
    { note: 'valid PDF followed by a ZIP archive' },
  );
  out.write('traversal-name.pdf', valid, 'edge-name', 'pdf-info', {
    declaredFileName: '../../etc/passwd.pdf',
    note: 'path separators cannot be stored on disk; test code must send declaredFileName as the upload name',
  });
  out.write('traversal-name-2.pdf', valid, 'edge-name', 'pdf-info', {
    declaredFileName: '..\\..\\windows\\evil.pdf',
  });

  out.write('size-10MiB-exact.pdf', pdfOfSize(10 * MIB, one), 'edge-size', 'pdf-info', {
    bytes: 10 * MIB,
    expected: 'accepted',
    unit: 'MiB (10 x 1024 x 1024); decimal 10 MB = 10,000,000 bytes is the open point of TC-123',
  });
  out.write('size-10MiB-plus1.pdf', pdfOfSize(10 * MIB + 1, one), 'edge-size', 'pdf-info', {
    bytes: 10 * MIB + 1,
    expected: 'refused',
  });
  out.write('size-10MB-decimal-exact.pdf', pdfOfSize(10_000_000, one), 'edge-size', 'pdf-info', {
    bytes: 10_000_000,
  });
  out.write('size-10MB-decimal-plus1.pdf', pdfOfSize(10_000_001, one), 'edge-size', 'pdf-info', {
    bytes: 10_000_001,
  });

  // macro DOCX (inert canary part, no VBA code)
  const spec = planCvs(7, 1, ['single'])[0]!;
  const talent = talentForCv(7, spec);
  out.write(
    'macro-canary.docx',
    buildDocx(spec, buildContent(7, spec, talent), { macroCanary: 'SYNTH-MACRO-CANARY-0001' }),
    'edge-macro',
    'docx-core',
    {
      expected: 'converts; marker file must not be created',
      note: 'vbaProject.bin part holds text only; it cannot execute',
    },
  );

  // DOCX bombs: total uncompressed size and entry count boundaries
  for (const [name, total] of [
    ['docx-bomb-50MiB', 50 * MIB],
    ['docx-bomb-50MiB-plus1', 50 * MIB + 1],
  ] as const) {
    const f = docxWithTotalUncompressed(total);
    out.write(`${name}.docx`, f, 'edge-bomb', 'manifest-only', {
      totalUncompressed: total,
      expected: total > 50 * MIB ? 'FILE_UNREADABLE' : 'processed',
    });
  }
  // Size boundary at a low ratio: only the 50 MiB rule applies (the files above have ratio ~1000).
  for (const [name, total] of [
    ['docx-size-50MiB-lowratio', 50 * MIB],
    ['docx-size-50MiB-plus1-lowratio', 50 * MIB + 1],
  ] as const) {
    const f = docxLowRatio(total, name);
    out.write(`${name}.docx`, f, 'edge-bomb', 'manifest-only', {
      totalUncompressed: total,
      approxRatio: Math.round(total / f.length),
      expected: total > 50 * MIB ? 'FILE_UNREADABLE' : 'processed',
    });
  }
  for (const n of [2000, 2001]) {
    const files: Record<string, string> = { ...baseDocxParts() };
    for (let i = Object.keys(files).length; i < n; i++)
      files[`word/media/e${String(i).padStart(5, '0')}.bin`] = 'x';
    out.write(`docx-entries-${n}.docx`, makeZip(files), 'edge-bomb', 'manifest-only', {
      entries: n,
      expected: n > 2000 ? 'FILE_UNREADABLE' : 'processed',
    });
  }
  // a classic nested-deflate high-ratio entry (ratio is reported, not tuned to the boundary)
  const ratioFiles = { ...baseDocxParts(), 'word/media/zeros.bin': new Uint8Array(30 * MIB) };
  const rz = makeZip(ratioFiles);
  out.write('docx-high-ratio.docx', rz, 'edge-bomb', 'manifest-only', {
    totalUncompressed: 30 * MIB,
    approxRatio: Math.round((30 * MIB) / rz.length),
  });

  // image pixel bombs and the 40 MP boundary (1-bit PNGs)
  out.write(
    'pixel-bomb-60000x60000.png',
    bigPng(60000, 60000),
    'edge-pixel-bomb',
    'manifest-only',
    {
      width: 60000,
      height: 60000,
      megapixels: 3600,
      expected: 'IMAGE_TOO_LARGE / FILE_UNREADABLE',
    },
  );
  out.write('image-40MP.png', bigPng(8000, 5000), 'edge-pixel-bomb', 'manifest-only', {
    width: 8000,
    height: 5000,
    megapixels: 40,
    expected: 'accepted',
  });
  const [w1, h1] = widthHeight(40_000_001);
  out.write('image-40MP-plus1.png', bigPng(w1, h1), 'edge-pixel-bomb', 'manifest-only', {
    width: w1,
    height: h1,
    pixels: 40_000_001,
    expected: 'IMAGE_TOO_LARGE',
  });
}
