// Small upload files built at run time for the M1.3 E2E specs (T-032). Nothing here is committed:
// every file carries the "SYNTHETIC TEST DATA" marker and a run tag, so its SHA-256 is new on
// each run (the backend de-duplicates uploads by SHA-256, BE-030 AC1) unless a spec repeats a file
// on purpose (INT-006.4s).
import sharp from 'sharp';
import { MARKER } from './constants.ts';
import { makeZip } from './zip.ts';

/**
 * The same PDF with a trailing comment line after `%%EOF`: still a valid PDF for every reader,
 * but a different SHA-256 per tag. Used to make the committed synthetic CVs unique per run.
 */
export function uniquePdf(pdf: Uint8Array, tag: string): Buffer {
  return Buffer.concat([Buffer.from(pdf), Buffer.from(`\n% ${MARKER} ${tag}\n`, 'latin1')]);
}

/** A file that claims to be a PDF but starts with the bytes of a Windows executable (INT-006.4r). */
export function exeAsPdf(tag: string): Buffer {
  return Buffer.concat([
    Buffer.from('MZ', 'latin1'),
    Buffer.alloc(62),
    Buffer.from(`${MARKER} not a PDF ${tag}`, 'latin1'),
  ]);
}

/** A ZIP archive (a type outside the allowed list, INT-006.2x). */
export function zipFile(tag: string): Buffer {
  return makeZip({ 'readme.txt': `${MARKER} ${tag}` });
}

/** `bytes` long, PDF magic bytes first (for size checks only, never parsed). */
export function oversizedPdf(bytes: number, tag: string): Buffer {
  const head = Buffer.from(`%PDF-1.4\n% ${MARKER} ${tag}\n`, 'latin1');
  return Buffer.concat([head, Buffer.alloc(Math.max(0, bytes - head.length), 0x20)]);
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * `count` phone-photo-like JPEG pages of a synthetic CV (A4 ratio, 1240 x 1754 px, 2.2 MP), each
 * with a large "TRANG n/count" label and the tag, so the page order is visible and the bytes are
 * unique per run. Rendered from SVG by sharp; no personal data.
 */
export async function pageJpegs(count: number, tag: string): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for (let i = 1; i <= count; i++) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1754">
  <rect width="100%" height="100%" fill="#f7f5ef"/>
  <text x="80" y="200" font-family="DejaVu Sans, sans-serif" font-size="96">TRANG ${i}/${count}</text>
  <text x="80" y="320" font-family="DejaVu Sans, sans-serif" font-size="40">Hồ sơ ứng viên mẫu</text>
  <text x="80" y="400" font-family="DejaVu Sans, sans-serif" font-size="28">${escapeXml(MARKER)} ${escapeXml(tag)}</text>
</svg>`;
    out.push(
      await sharp(Buffer.from(svg))
        .jpeg({ quality: 80 })
        .withExif({ IFD0: { ImageDescription: `${MARKER} page ${i}` } })
        .toBuffer(),
    );
  }
  return out;
}
