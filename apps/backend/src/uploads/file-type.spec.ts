// TC-051 (unit part): the real type comes from the bytes; names and declared types never decide.
import { detectType } from './file-type.js';

/** A ZIP of the given entry names: a local header, then the central directory (only it is read). */
function zipSync(entries: Record<string, unknown>): Buffer {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  const cd: Buffer[] = [];
  for (const name of Object.keys(entries)) {
    const n = Buffer.from(name);
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0);
    h.writeUInt32LE(1, 20);
    h.writeUInt32LE(1, 24);
    h.writeUInt16LE(n.length, 28);
    cd.push(h, n);
  }
  const dir = Buffer.concat(cd);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(cd.length / 2, 8);
  eocd.writeUInt16LE(cd.length / 2, 10);
  eocd.writeUInt32LE(dir.length, 12);
  eocd.writeUInt32LE(30, 16);
  return Buffer.concat([local, dir, eocd]);
}

const head = (s: string | number[]) =>
  typeof s === 'string' ? Buffer.from(s, 'latin1') : Buffer.from(s);

describe('detectType', () => {
  it('PDF, DOC (OLE2), PNG, JPEG and HEIC/HEIF brands', () => {
    expect(detectType(head('%PDF-1.7\n'))).toBe('pdf');
    expect(detectType(head([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).toBe('doc');
    expect(detectType(head([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png');
    expect(detectType(head([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    for (const brand of ['heic', 'heix', 'mif1', 'msf1'])
      expect(detectType(head(`\0\0\0\x18ftyp${brand}\0\0\0\0mif1heic`))).toBe('heic');
    expect(detectType(head('\0\0\0\x18ftypisom\0\0\0\0isomavc1'))).toBeNull(); // MP4 video
  });

  it('a DOCX needs [Content_Types].xml and word/ parts; any other ZIP is refused', () => {
    const docx = zipSync({ '[Content_Types].xml': 1, 'word/document.xml': 1 });
    const zip = zipSync({ 'a.txt': 1 });
    expect(detectType(docx.subarray(0, 64), docx)).toBe('docx');
    expect(detectType(zip.subarray(0, 64), zip)).toBeNull();
    expect(detectType(docx.subarray(0, 64))).toBeNull(); // the whole file is needed for a ZIP
  });

  it('HTML, text, an EXE and empty input are refused', () => {
    for (const s of ['<!DOCTYPE html>', 'hello', 'MZ\x90\0', ''])
      expect(detectType(head(s))).toBeNull();
  });
});
