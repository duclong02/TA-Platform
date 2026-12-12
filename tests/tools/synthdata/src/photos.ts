import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { Rng } from './rng.ts';
import { OutDir } from './manifest.ts';
import { renderPage } from './raster.ts';
import { MARKER } from './constants.ts';
import type { Doc } from './doc.ts';

/** Solve the 3x3 homography mapping the unit square corners to `q` (projective mapping, Heckbert). */
function homography(q: Array<[number, number]>): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q as [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
  const dx1 = x1 - x2,
    dx2 = x3 - x2,
    dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2,
    dy2 = y3 - y2,
    dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}

/** Draw the page into a larger desk canvas through a random perspective quad, with light falloff, shadow, blur and noise. */
export async function simulatePhoto(
  page: { data: Buffer; width: number; height: number },
  rng: Rng,
  opts: { blur?: number } = {},
): Promise<{ data: Buffer; width: number; height: number }> {
  const cw = Math.round(page.width * 1.25);
  const ch = Math.round(page.height * 1.2);
  const cx = cw / 2,
    cy = ch / 2;
  const rot = (rng.next() - 0.5) * 0.17; // +-5 degrees
  const jit = (): number => (rng.next() - 0.5) * 0.06 * page.width;
  const corners = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ].map(([u, v]) => {
    const x = (u as number) * page.width,
      y = (v as number) * page.height;
    return [
      cx + x * Math.cos(rot) - y * Math.sin(rot) + jit(),
      cy + x * Math.sin(rot) + y * Math.cos(rot) + jit(),
    ] as [number, number];
  });
  // forward map unit square -> canvas; invert numerically via the adjugate
  const [a, b, c, d, e, f, g, h] = homography(corners) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const M = [a, b, c, d, e, f, g, h, 1];
  const det =
    M[0]! * (M[4]! * M[8]! - M[5]! * M[7]!) -
    M[1]! * (M[3]! * M[8]! - M[5]! * M[6]!) +
    M[2]! * (M[3]! * M[7]! - M[4]! * M[6]!);
  const inv = [
    (M[4]! * M[8]! - M[5]! * M[7]!) / det,
    (M[2]! * M[7]! - M[1]! * M[8]!) / det,
    (M[1]! * M[5]! - M[2]! * M[4]!) / det,
    (M[5]! * M[6]! - M[3]! * M[8]!) / det,
    (M[0]! * M[8]! - M[2]! * M[6]!) / det,
    (M[2]! * M[3]! - M[0]! * M[5]!) / det,
    (M[3]! * M[7]! - M[4]! * M[6]!) / det,
    (M[1]! * M[6]! - M[0]! * M[7]!) / det,
    (M[0]! * M[4]! - M[1]! * M[3]!) / det,
  ] as number[];
  const out = Buffer.alloc(cw * ch * 3);
  const desk = [92 + rng.int(-10, 10), 70 + rng.int(-8, 8), 52 + rng.int(-8, 8)];
  const lightAngle = rng.next() * Math.PI * 2;
  const shadowY = rng.int(Math.round(ch * 0.2), Math.round(ch * 0.8));
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const w = inv[6]! * x + inv[7]! * y + inv[8]!;
      const u = (inv[0]! * x + inv[1]! * y + inv[2]!) / w;
      const v = (inv[3]! * x + inv[4]! * y + inv[5]!) / w;
      let r = desk[0]!,
        gg = desk[1]!,
        bb = desk[2]!;
      if (u >= 0 && u < 1 && v >= 0 && v < 1) {
        const sx = u * (page.width - 1),
          sy = v * (page.height - 1);
        const x0 = Math.floor(sx),
          y0 = Math.floor(sy),
          fx = sx - x0,
          fy = sy - y0;
        const i00 = (y0 * page.width + x0) * 3,
          i10 = i00 + 3,
          i01 = i00 + page.width * 3,
          i11 = i01 + 3;
        const px = (k: number): number => {
          const top =
            page.data[i00 + k]! * (1 - fx) +
            page.data[Math.min(i10 + k, page.data.length - 1)]! * fx;
          const bot =
            page.data[Math.min(i01 + k, page.data.length - 1)]! * (1 - fx) +
            page.data[Math.min(i11 + k, page.data.length - 1)]! * fx;
          return top * (1 - fy) + bot * fy;
        };
        r = px(0);
        gg = px(1);
        bb = px(2);
      }
      const light =
        0.78 +
        0.22 *
          ((Math.cos(lightAngle) * (x - cx)) / cw + (Math.sin(lightAngle) * (y - cy)) / ch + 0.5);
      const shade = y > shadowY && y < shadowY + ch * 0.08 ? 0.82 : 1;
      const k = light * shade;
      const o = (y * cw + x) * 3;
      out[o] = Math.max(0, Math.min(255, r * k + rng.int(-4, 4)));
      out[o + 1] = Math.max(0, Math.min(255, gg * k + rng.int(-4, 4)));
      out[o + 2] = Math.max(0, Math.min(255, bb * k + rng.int(-4, 4)));
    }
  }
  let img = sharp(out, { raw: { width: cw, height: ch, channels: 3 } });
  const blur = opts.blur ?? (rng.chance(0.4) ? 0.6 + rng.next() * 1.2 : 0);
  if (blur > 0) img = img.blur(blur);
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

const ORIENTATION_ROTATE: Record<number, number> = { 1: 0, 3: 180, 6: 270, 8: 90 };

/** Encode so that viewers honouring the EXIF tag show the page upright (the stored pixels are rotated the opposite way). */
async function encodeJpeg(
  img: { data: Buffer; width: number; height: number },
  orientation: 1 | 3 | 6 | 8,
  quality: number,
): Promise<Buffer> {
  return sharp(img.data, { raw: { width: img.width, height: img.height, channels: 3 } })
    .rotate(ORIENTATION_ROTATE[orientation]!)
    .jpeg({ quality })
    .withExif({ IFD0: { ImageDescription: MARKER } })
    .withMetadata({ orientation })
    .toBuffer();
}

/** A HEIC *stub*: a valid ISO-BMFF `ftyp heic` header plus an inert payload. No HEIC encoder is available offline, so it is not decodable. */
export function heicStub(label: string): Buffer {
  const brands = Buffer.from('heic\0\0\0\0mif1heic', 'latin1');
  const ftyp = Buffer.alloc(8 + brands.length);
  ftyp.writeUInt32BE(ftyp.length, 0);
  ftyp.write('ftyp', 4, 'latin1');
  brands.copy(ftyp, 8);
  const payload = Buffer.from(
    `${MARKER} - inert HEIC stub (${label}); not a decodable image.`,
    'utf8',
  );
  const mdat = Buffer.alloc(8 + payload.length);
  mdat.writeUInt32BE(mdat.length, 0);
  mdat.write('mdat', 4, 'latin1');
  payload.copy(mdat, 8);
  return Buffer.concat([ftyp, mdat]);
}

export async function generatePhotos(out: OutDir, fromDir: string, seed: number): Promise<void> {
  const draws = readdirSync(fromDir)
    .filter((f) => f.endsWith('.draw.json'))
    .sort();
  const orientations: Array<1 | 3 | 6 | 8> = [1, 3, 6, 8];
  let n = 0;
  for (const f of draws) {
    const id = f.replace('.draw.json', '');
    const doc = JSON.parse(readFileSync(join(fromDir, f), 'utf8')) as Doc;
    const rng = Rng.for(seed, 'photo', id);
    const page = await renderPage(doc.pages[0]!, 150);
    const sim = await simulatePhoto(page, rng);
    const orientation = orientations[n % 4] as 1 | 3 | 6 | 8;
    const quality = rng.int(55, 90);
    out.write(
      `${id}-photo-o${orientation}.jpg`,
      await encodeJpeg(sim, orientation, quality),
      'photo-jpeg',
      'exif',
      { source: id, orientation, jpegQuality: quality, displayedUpright: true },
    );
    if (n === 0) {
      out.write(
        `${id}-photo.png`,
        await sharp(sim.data, { raw: { width: sim.width, height: sim.height, channels: 3 } })
          .png()
          .toBuffer(),
        'photo-png',
        'manifest-only',
        { source: id },
      );
      const big = await sharp(sim.data, {
        raw: { width: sim.width, height: sim.height, channels: 3 },
      })
        .resize(3000, 4000, { fit: 'fill' })
        .jpeg({ quality: 85 })
        .withExif({ IFD0: { ImageDescription: MARKER } })
        .toBuffer();
      out.write(`${id}-photo-12mp.jpg`, big, 'photo-jpeg-12mp', 'exif', {
        source: id,
        megapixels: 12,
      });
      out.write(`${id}-photo.heic`, heicStub(id), 'photo-heic-stub', 'manifest-only', {
        source: id,
        decodable: false,
        mime: 'image/heic',
      });
      out.write(
        `${id}-photo-empty-type.heic`,
        heicStub(`${id}-empty-type`),
        'photo-heic-stub',
        'manifest-only',
        { source: id, decodable: false, mime: '' },
      );
      for (let p = 0; p < 3; p++) {
        const rp = Rng.for(seed, 'photoset', id, p);
        const pg = doc.pages[Math.min(p, doc.pages.length - 1)]!;
        const withMarker = {
          items: [
            ...pg.items,
            { t: 'text' as const, x: 480, y: 40, size: 14, text: `PAGE ${p + 1}/3` },
          ],
        };
        const s = await simulatePhoto(await renderPage(withMarker, 150), rp);
        out.write(`${id}-set-p${p + 1}.jpg`, await encodeJpeg(s, 1, 80), 'photo-set-page', 'exif', {
          source: id,
          setPage: p + 1,
          setSize: 3,
        });
      }
    }
    n++;
  }
}
