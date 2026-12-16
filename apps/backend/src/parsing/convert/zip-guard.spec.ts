// TC-123 / TC-072 (unit part): the DOCX zip limits read from the central directory only, at their
// exact boundaries (ADR-0011: 50 MiB uncompressed, ratio 100, 2,000 entries).
import { checkZip, readZipDirectory } from './zip-guard.js';

/** A ZIP whose central directory declares the given sizes (no real data: only the directory is read). */
function zipWith(entries: { name: string; comp: number; uncomp: number }[]): Buffer {
  const cd: Buffer[] = [];
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0);
    h.writeUInt32LE(e.comp, 20);
    h.writeUInt32LE(e.uncomp, 24);
    h.writeUInt16LE(name.length, 28);
    cd.push(h, name);
  }
  const dir = Buffer.concat(cd);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(dir.length, 12);
  eocd.writeUInt32LE(0, 16);
  return Buffer.concat([dir, eocd]);
}

const MIB = 1024 * 1024;

describe('checkZip (ADR-0011 DOCX limits)', () => {
  it('total uncompressed: 50 MiB passes, one byte more is a bomb', () => {
    expect(checkZip(zipWith([{ name: 'word/document.xml', comp: MIB, uncomp: 50 * MIB }])).ok).toBe(
      true,
    );
    expect(
      checkZip(zipWith([{ name: 'word/document.xml', comp: MIB, uncomp: 50 * MIB + 1 }])),
    ).toMatchObject({
      ok: false,
      rule: 'size',
    });
  });

  it('compression ratio: 100 passes, above 100 is a bomb', () => {
    expect(checkZip(zipWith([{ name: 'a', comp: 1000, uncomp: 100_000 }])).ok).toBe(true);
    expect(checkZip(zipWith([{ name: 'a', comp: 1000, uncomp: 101_000 }]))).toMatchObject({
      ok: false,
      rule: 'ratio',
    });
  });

  it('entries: 2,000 pass, 2,001 are a bomb', () => {
    const n = (k: number) =>
      Array.from({ length: k }, (_, i) => ({ name: `f${i}`, comp: 10, uncomp: 10 }));
    expect(checkZip(zipWith(n(2000))).ok).toBe(true);
    expect(checkZip(zipWith(n(2001)))).toMatchObject({ ok: false, rule: 'entries' });
  });

  it('not a zip, ZIP64 markers and a lying directory are refused', () => {
    expect(checkZip(Buffer.from('%PDF-1.4 not a zip'))).toMatchObject({
      ok: false,
      rule: 'not_zip',
    });
    expect(checkZip(zipWith([{ name: 'a', comp: 0xffffffff, uncomp: 1 }]))).toMatchObject({
      ok: false,
      rule: 'zip64',
    });
    const z = zipWith([{ name: 'a', comp: 1, uncomp: 1 }]);
    z.writeUInt16LE(2, z.length - 22 + 10); // claims 2 entries, has 1
    expect(readZipDirectory(z)).toBe('malformed');
  });
});
