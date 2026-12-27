// T-069 photo combine with the real tools of this machine: the ImageMagick stand-in by default,
// the vips CLI with PHOTO_TOOLS=vips (inside the backend image, T-036): TC-053 (order, one PDF), TC-128 (deterministic
// bytes), TC-054 (EXIF orientation, metadata stripped, downscale), TC-073/TC-123 API path (pixel
// cap from the header before any decode, exact 40 MP boundary, unreadable photo index, limit hit),
// TC-139 (one slot; 503 BUSY after the wait). Fixtures: synthdata photos and edge-files only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '../../common/errors/app-error.js';
import { edgeFiles, photoFixtures } from '../../testing/synthdata.js';
import { CombineService, MAX_PHOTOS, type PhotoInput } from './combine.service.js';
import { ImageMagickTools, VipsCliTools, readHeader, type PhotoTools } from './photo-tools.js';

let ph: string;
let edge: string;
let scratch: string;
const USE_VIPS = process.env.PHOTO_TOOLS === 'vips';
const tools: PhotoTools = USE_VIPS ? new VipsCliTools() : new ImageMagickTools();
const svc = () => new CombineService({ tools, maxMegapixels: 40, slotWaitMs: 20_000 });
const jpg = (name: string): PhotoInput => ({ bytes: readFileSync(join(ph, name)), ext: 'jpg' });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function codeOf(
  p: Promise<unknown>,
): Promise<{ code: string; details?: Record<string, unknown> }> {
  const e = await p.then(
    () => undefined,
    (x: unknown) => x,
  );
  if (!(e instanceof AppError)) throw new Error(`expected AppError, got ${String(e)}`);
  return { code: e.code, details: e.details };
}

/** The embedded page images of a PDF (pdfimages -j), in page order. */
function pageImages(pdf: Buffer): Buffer[] {
  const d = mkdtempSync(join(scratch, 'pi-'));
  writeFileSync(join(d, 'x.pdf'), pdf);
  spawnSync('pdfimages', ['-j', join(d, 'x.pdf'), join(d, 'img')]);
  return readdirSync(d)
    .filter((f) => f.startsWith('img'))
    .sort()
    .map((f) => readFileSync(join(d, f)));
}

beforeAll(() => {
  ph = photoFixtures();
  edge = edgeFiles();
  scratch = mkdtempSync(join(tmpdir(), 'tahub-combine-it-'));
}, 300_000);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The picture stored upside down with EXIF Orientation=3 (what a phone does). */
function storedUpsideDown(from: string, to: string): void {
  if (!USE_VIPS) {
    spawnSync('convert', [from, '-rotate', '180', '-orient', 'BottomRight', to]);
    return;
  }
  spawnSync('vips', ['rot', from, `${to}[strip]`, 'd180']);
  // APP1: "Exif", a little-endian TIFF header and one IFD entry, Orientation (0x0112) = 3.
  const app1 = Buffer.from(
    'ffe100224578696600004949' + '2a00080000000100120103000100000003000000' + '00000000',
    'hex',
  );
  const jpeg = readFileSync(to);
  writeFileSync(to, Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]));
}

/** Normalised root-mean-square difference of two pictures of the same size (0 = identical). */
function rmse(a: string, b: string): number {
  if (!USE_VIPS) {
    const r = spawnSync('compare', ['-metric', 'RMSE', a, b, 'null:'], { encoding: 'utf8' });
    return Number(/\(([\d.]+)\)/.exec(r.stderr)?.[1] ?? 1);
  }
  const diff = join(scratch, 'diff.v');
  const squared = join(scratch, 'squared.v');
  spawnSync('vips', ['subtract', a, b, diff]);
  spawnSync('vips', ['math2_const', diff, squared, 'pow', '2']);
  const mean = Number(spawnSync('vips', ['avg', squared], { encoding: 'utf8' }).stdout.trim());
  return Number.isFinite(mean) ? Math.sqrt(mean) / 255 : 1;
}

describe('TC-053 / TC-128: one capture → one deterministic PDF in TA order', () => {
  it('photos in the order 2, 1, 3 give a 3-page PDF with the pages in that order', async () => {
    const [p1, p2, p3] = ['cv-0000-set-p1.jpg', 'cv-0000-set-p2.jpg', 'cv-0000-set-p3.jpg'].map(
      jpg,
    ) as [PhotoInput, PhotoInput, PhotoInput];
    const { pdf, pages } = await svc().combine([p2, p1, p3]);
    expect(pages).toBe(3);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const info = spawnSync('pdfinfo', ['-'], { input: pdf, encoding: 'utf8' }).stdout;
    expect(info).toMatch(/Pages:\s+3/);
    // Each page is exactly the single-photo result of the photo at that position.
    const one = async (p: PhotoInput) => pageImages((await svc().combine([p])).pdf)[0];
    expect(pageImages(pdf)).toEqual([await one(p2), await one(p1), await one(p3)]);
  });

  it('the same photos in the same order give the same bytes; another order or one photo replaced do not', async () => {
    const set = ['cv-0000-set-p1.jpg', 'cv-0000-set-p2.jpg', 'cv-0000-set-p3.jpg'].map(jpg);
    const a = sha((await svc().combine(set)).pdf);
    expect(sha((await svc().combine(set)).pdf)).toBe(a);
    expect(sha((await svc().combine([set[1], set[0], set[2]] as PhotoInput[])).pdf)).not.toBe(a);
    expect(
      sha((await svc().combine([set[0], set[1], jpg('cv-0000-photo-o1.jpg')] as PhotoInput[])).pdf),
    ).not.toBe(a);
    // No date, producer or document ID inside.
    const text = (await svc().combine(set)).pdf.toString('latin1');
    expect(text).not.toMatch(/CreationDate|ModDate|\/ID|Producer/);
  });

  it('1 photo works; 10 are accepted; 11 are refused with TOO_MANY_PAGES before any work', async () => {
    const small = jpg('cv-0000-photo-o1.jpg');
    expect((await svc().combine([small])).pages).toBe(1);
    expect((await svc().combine(Array.from({ length: MAX_PHOTOS }, () => small))).pages).toBe(10);
    expect((await codeOf(svc().combine(Array.from({ length: 11 }, () => small)))).code).toBe(
      'TOO_MANY_PAGES',
    );
  }, 60_000);
});

describe('TC-054: orientation, metadata, downscale', () => {
  it('an EXIF orientation 3 photo comes out upright, without any EXIF, long side ≤ 3,508 px', async () => {
    const upright = join(scratch, 'up.jpg');
    const turned = join(scratch, 'turned.jpg');
    writeFileSync(upright, readFileSync(join(ph, 'cv-0000-photo-o1.jpg')));
    storedUpsideDown(upright, turned);
    expect(readFileSync(turned).includes('Exif\0\0')).toBe(true);
    const a = pageImages(
      (await svc().combine([{ bytes: readFileSync(upright), ext: 'jpg' }])).pdf,
    )[0] as Buffer;
    const b = pageImages(
      (await svc().combine([{ bytes: readFileSync(turned), ext: 'jpg' }])).pdf,
    )[0] as Buffer;
    writeFileSync(join(scratch, 'a.jpg'), a);
    writeFileSync(join(scratch, 'b.jpg'), b);
    expect(rmse(join(scratch, 'a.jpg'), join(scratch, 'b.jpg'))).toBeLessThan(0.05);
    expect(b.includes('Exif\0\0')).toBe(false);
  });

  it('a 12 MP JPEG and a PNG are shrunk to a long side of at most 3,508 px', async () => {
    for (const p of [
      jpg('cv-0000-photo-12mp.jpg'),
      { bytes: readFileSync(join(ph, 'cv-0000-photo.png')), ext: 'png' as const },
    ]) {
      const img = pageImages((await svc().combine([p])).pdf)[0] as Buffer;
      const d = mkdtempSync(join(scratch, 'd-'));
      writeFileSync(join(d, 'x.jpg'), img);
      const dims = await readHeader(d, join(d, 'x.jpg'));
      expect(Math.max(dims.width, dims.height)).toBeLessThanOrEqual(3508);
      expect(img.length).toBeLessThan(p.bytes.length);
    }
  }, 60_000);
});

describe('TC-073 / TC-123 API path: pixel cap from the header, before any decode', () => {
  const png = (name: string): PhotoInput => ({ bytes: readFileSync(join(edge, name)), ext: 'png' });

  it('exactly 40 MP passes the header check; 40 MP + 1 is IMAGE_TOO_LARGE with its index and megapixels', async () => {
    const d = mkdtempSync(join(scratch, 'h-'));
    writeFileSync(join(d, 'a.png'), png('image-40MP.png').bytes);
    expect(await readHeader(d, join(d, 'a.png'))).toEqual({ width: 8000, height: 5000 });
    const small = jpg('cv-0000-photo-o1.jpg');
    expect(await codeOf(svc().combine([small, png('image-40MP-plus1.png')]))).toEqual({
      code: 'IMAGE_TOO_LARGE',
      details: { photoIndex: 1, megapixels: 40 },
    });
  });

  it('the 60,000 × 60,000 pixel bomb is refused from its header in well under a second, never decoded', async () => {
    const decoded: string[] = [];
    const spy: PhotoTools = {
      name: 'spy',
      header: (d, f) => tools.header(d, f),
      thumbnail: (...a) => {
        decoded.push(a[1]);
        return tools.thumbnail(...a);
      },
    };
    const t0 = Date.now();
    const r = await codeOf(
      new CombineService({ tools: spy, maxMegapixels: 40, slotWaitMs: 1000 }).combine([
        png('pixel-bomb-60000x60000.png'),
      ]),
    );
    expect(r).toEqual({ code: 'IMAGE_TOO_LARGE', details: { photoIndex: 0, megapixels: 3600 } });
    expect(decoded).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('a photo whose header cannot be read, or that cannot be decoded, is UPLOAD_UNREADABLE with its index', async () => {
    const heicStub: PhotoInput = {
      bytes: readFileSync(join(ph, 'cv-0000-photo.heic')),
      ext: 'heic',
    };
    expect(await codeOf(svc().combine([jpg('cv-0000-photo-o1.jpg'), heicStub]))).toEqual({
      code: 'UPLOAD_UNREADABLE',
      details: { photoIndex: 1 },
    });
    // A JPEG header (SOF) followed by garbage: the size is known, the decode fails.
    const good = readFileSync(join(ph, 'cv-0000-photo-o1.jpg'));
    const broken = Buffer.concat([good.subarray(0, 700), Buffer.alloc(4000, 0x5a)]);
    const r = await codeOf(svc().combine([{ bytes: broken, ext: 'jpg' }]));
    expect(r.code).toBe('UPLOAD_UNREADABLE');
  });

  it('a decode that hits the time limit is UPLOAD_UNREADABLE without details (Q-056)', async () => {
    const slow = new CombineService({ tools, maxMegapixels: 40, slotWaitMs: 1000, wallMs: 30 });
    expect(await codeOf(slow.combine([jpg('cv-0000-photo-12mp.jpg')]))).toEqual({
      code: 'UPLOAD_UNREADABLE',
      details: undefined,
    });
  });

  // Only the vips tools have loaders to block, so this runs inside the backend image (T-036).
  (USE_VIPS ? it : it.skip)(
    'decodes JPEG, PNG and real HEIC, and refuses a format libvips marks untrusted',
    async () => {
      const d = mkdtempSync(join(scratch, 'fmt-'));
      const options = { longSide: 3508, quality: 80 };
      const source = join(ph, 'cv-0000-photo-o1.jpg');
      writeFileSync(
        join(d, 'in.heic'),
        Buffer.from(readFileSync('scripts/heic-sample.b64', 'utf8'), 'base64'),
      );
      spawnSync('vips', ['copy', source, join(d, 'in.png')]);
      spawnSync('vips', ['copy', source, join(d, 'in.ppm')]);
      for (const name of [source, join(d, 'in.png'), join(d, 'in.heic')]) {
        await tools.thumbnail(d, name, join(d, 'out.jpg'), options, 20_000);
        expect((await readHeader(d, join(d, 'out.jpg'))).width).toBeGreaterThan(0);
      }
      await expect(
        tools.thumbnail(d, join(d, 'in.ppm'), join(d, 'ppm.jpg'), options, 20_000),
      ).rejects.toMatchObject({ kind: 'unreadable' });
    },
    60_000,
  );

  it('a valid 40 MP photo is decoded under the memory limit', async () => {
    expect((await svc().combine([png('image-40MP.png')])).pages).toBe(1);
  }, 60_000);
});

describe('TC-139: one combine at a time; a capture waiting longer than the slot wait gets 503 BUSY', () => {
  it('B waits, gets SERVICE_UNAVAILABLE {retryable, BUSY}; after A finishes a new call works', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    const holding: PhotoTools = {
      name: 'hold',
      header: async () => ({ width: 10, height: 10 }),
      thumbnail: async (d, i, o, opts, t) => {
        await held;
        return tools.thumbnail(d, i, o, opts, t);
      },
    };
    const s = new CombineService({ tools: holding, maxMegapixels: 40, slotWaitMs: 200 });
    const a = s.combine([jpg('cv-0000-photo-o1.jpg')]);
    await new Promise((r) => setTimeout(r, 50));
    const t0 = Date.now();
    expect(await codeOf(s.combine([jpg('cv-0000-photo-o1.jpg')]))).toEqual({
      code: 'SERVICE_UNAVAILABLE',
      details: { retryable: true, reason: 'BUSY' },
    });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(190);
    release();
    expect((await a).pages).toBe(1);
    expect((await s.combine([jpg('cv-0000-photo-o1.jpg')])).pages).toBe(1);
  });
});
