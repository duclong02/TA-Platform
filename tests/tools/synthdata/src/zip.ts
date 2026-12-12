import { zipSync, strToU8, type Zippable } from 'fflate';

const FIXED_MTIME = new Date(Date.UTC(2026, 11, 11, 0, 0, 0));

export function makeZip(files: Record<string, Uint8Array | string>, level: 0 | 6 = 6): Buffer {
  const z: Zippable = {};
  for (const name of Object.keys(files).sort()) {
    const v = files[name] as Uint8Array | string;
    z[name] = [typeof v === 'string' ? strToU8(v) : v, { level, mtime: FIXED_MTIME }];
  }
  return Buffer.from(zipSync(z));
}
