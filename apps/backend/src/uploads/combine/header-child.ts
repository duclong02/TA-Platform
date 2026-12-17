// Header-only image size reader, run as an isolated child (ADR-0011 round 2 step 1: "read only the
// header (vipsheader, or the HEIF ispe box) in a child process"). Reads at most the first 1 MiB
// and decodes nothing: PNG IHDR, JPEG SOF, HEIF/HEIC `ispe` boxes (the largest one). Prints
// "<width> <height>" or exits 2. Self-contained (node: imports only) so it runs from src and dist.
import { openSync, readSync, closeSync } from 'node:fs';

function readHead(path: string, max: number): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(max);
    const n = readSync(fd, buf, 0, max, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function png(b: Buffer): [number, number] | null {
  if (
    b.length < 24 ||
    b.readUInt32BE(0) !== 0x89504e47 ||
    b.subarray(12, 16).toString('latin1') !== 'IHDR'
  )
    return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

function jpeg(b: Buffer): [number, number] | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  for (let guard = 0; guard < 10_000 && p + 9 < b.length; guard++) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1] as number;
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) {
      p += m === 0xff ? 1 : 2;
      continue;
    }
    const len = b.readUInt16BE(p + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return [b.readUInt16BE(p + 7), b.readUInt16BE(p + 5)];
    if (len < 2) return null;
    p += 2 + len;
  }
  return null;
}

function heif(b: Buffer): [number, number] | null {
  if (b.subarray(4, 8).toString('latin1') !== 'ftyp') return null;
  let best: [number, number] | null = null;
  const CONTAINERS = new Set(['meta', 'iprp', 'ipco']);
  const walk = (start: number, end: number, depth: number): void => {
    let p = start;
    while (depth < 8 && p + 8 <= end) {
      let size = b.readUInt32BE(p);
      const type = b.subarray(p + 4, p + 8).toString('latin1');
      let header = 8;
      if (size === 1 && p + 16 <= end) {
        size = Number(b.readBigUInt64BE(p + 8));
        header = 16;
      } else if (size === 0) size = end - p;
      if (size < header || p + size > end) return;
      if (type === 'ispe' && size >= header + 12) {
        const w = b.readUInt32BE(p + header + 4);
        const h = b.readUInt32BE(p + header + 8);
        if (!best || w * h > best[0] * best[1]) best = [w, h];
      } else if (CONTAINERS.has(type)) {
        walk(p + header + (type === 'meta' ? 4 : 0), p + size, depth + 1);
      }
      p += size;
    }
  };
  walk(0, b.length, 0);
  return best;
}

const head = readHead(process.argv[2] ?? '', 1024 * 1024);
const dims = png(head) ?? jpeg(head) ?? heif(head);
if (dims === null || dims[0] < 1 || dims[1] < 1) process.exit(2);
process.stdout.write(`${dims[0]} ${dims[1]}\n`);
