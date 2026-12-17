// Real file type from the first bytes (ADR-0010 completeCvUpload step 2, BE-043, TC-051): the
// declared type and the file name never decide. DOCX is a ZIP whose directory holds
// [Content_Types].xml and word/ parts; DOC is OLE2; HEIC/HEIF by the ISO-BMFF ftyp brand.
import { readZipDirectory } from '../parsing/convert/zip-guard.js';

export type DetectedType = 'pdf' | 'doc' | 'docx' | 'jpeg' | 'png' | 'heic';

export const MIME_OF: Readonly<Record<DetectedType, string>> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
};

export const IMAGE_TYPES: ReadonlySet<DetectedType> = new Set(['jpeg', 'png', 'heic']);

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const OLE2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * @param head the first bytes (64 are enough for every type but DOCX)
 * @param whole the whole file when available (needed to tell a DOCX from any other ZIP)
 */
export function detectType(head: Buffer, whole?: Buffer): DetectedType | null {
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (head.subarray(0, 8).equals(OLE2)) return 'doc';
  if (head.subarray(0, 8).equals(PNG)) return 'png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head.subarray(4, 8).toString('latin1') === 'ftyp') {
    const major = head.subarray(8, 12).toString('latin1');
    const compat: string[] = [];
    for (let i = 16; i + 4 <= Math.min(head.length, 64); i += 4)
      compat.push(head.subarray(i, i + 4).toString('latin1'));
    if (HEIF_BRANDS.has(major) || compat.some((b) => HEIF_BRANDS.has(b))) return 'heic';
    return null;
  }
  if (head.length >= 4 && head.readUInt32LE(0) === 0x04034b50 && whole) {
    const dir = readZipDirectory(whole);
    if (
      typeof dir === 'object' &&
      dir.names.includes('[Content_Types].xml') &&
      dir.names.some((n) => n.startsWith('word/'))
    )
      return 'docx';
  }
  return null;
}
