// DOCX decompression-bomb check (ADR-0011, BE-043 AC1, TC-072, TC-123). Reads only the ZIP central
// directory (declared sizes), never inflates anything, and refuses: total uncompressed size above
// the limit, a compression ratio above the limit, more entries than the limit, ZIP64 or a
// malformed directory. Declared sizes can lie; the converter's memory, CPU and file-size limits
// are the backstop for that.
import {
  DOCX_MAX_ENTRIES,
  DOCX_MAX_RATIO,
  DOCX_MAX_UNCOMPRESSED_BYTES,
} from '../isolation/limits.js';

export interface ZipLimits {
  maxUncompressedBytes: number;
  maxRatio: number;
  maxEntries: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxUncompressedBytes: DOCX_MAX_UNCOMPRESSED_BYTES,
  maxRatio: DOCX_MAX_RATIO,
  maxEntries: DOCX_MAX_ENTRIES,
};

export interface ZipSummary {
  entries: number;
  compressedBytes: number;
  uncompressedBytes: number;
  names: string[];
}

export type ZipVerdict =
  | { ok: true; summary: ZipSummary }
  | {
      ok: false;
      rule: 'not_zip' | 'zip64' | 'malformed' | 'entries' | 'size' | 'ratio';
      summary?: ZipSummary;
    };

const EOCD = 0x06054b50;
const CDH = 0x02014b50;

export function readZipDirectory(buf: Buffer): ZipSummary | 'not_zip' | 'zip64' | 'malformed' {
  if (buf.length < 22) return 'not_zip';
  const min = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return 'not_zip';
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return 'zip64';
  if (cdOffset + cdSize > eocd) return 'malformed';
  const summary: ZipSummary = { entries: 0, compressedBytes: 0, uncompressedBytes: 0, names: [] };
  let p = cdOffset;
  while (p < cdOffset + cdSize) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CDH) return 'malformed';
    const comp = buf.readUInt32LE(p + 20);
    const uncomp = buf.readUInt32LE(p + 24);
    if (comp === 0xffffffff || uncomp === 0xffffffff) return 'zip64';
    const n = buf.readUInt16LE(p + 28);
    const e = buf.readUInt16LE(p + 30);
    const c = buf.readUInt16LE(p + 32);
    if (p + 46 + n > buf.length) return 'malformed';
    summary.entries += 1;
    summary.compressedBytes += comp;
    summary.uncompressedBytes += uncomp;
    if (summary.names.length < 50) summary.names.push(buf.toString('utf8', p + 46, p + 46 + n));
    p += 46 + n + e + c;
  }
  if (summary.entries !== total) return 'malformed';
  return summary;
}

export function checkZip(buf: Buffer, limits: ZipLimits = DEFAULT_ZIP_LIMITS): ZipVerdict {
  const r = readZipDirectory(buf);
  if (typeof r === 'string') return { ok: false, rule: r };
  if (r.entries > limits.maxEntries) return { ok: false, rule: 'entries', summary: r };
  if (r.uncompressedBytes > limits.maxUncompressedBytes)
    return { ok: false, rule: 'size', summary: r };
  if (r.uncompressedBytes > limits.maxRatio * Math.max(1, r.compressedBytes))
    return { ok: false, rule: 'ratio', summary: r };
  return { ok: true, summary: r };
}
