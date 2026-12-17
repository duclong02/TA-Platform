// The isolated photo combine in the API (T-069, ADR-0011 round 2, Q-050, Q-055; BE-030 AC4,
// BR-014, BE-043). Photos of one capture (or one image document) → one deterministic PDF:
// 1. one slot per instance; waiting more than COMBINE_SLOT_WAIT_MS → 503 SERVICE_UNAVAILABLE BUSY;
// 2. each header read in a child (no decode): > PHOTO_MAX_MEGAPIXELS → 400 IMAGE_TOO_LARGE
//    {photoIndex, megapixels}; unreadable header → 400 UPLOAD_UNREADABLE {photoIndex};
// 3. each photo decoded in a child under the ADR limits within one 25 s wall budget: EXIF
//    orientation applied, metadata (incl. GPS) stripped, long side ≤ 3,508 px, JPEG q80; a decode
//    error → UPLOAD_UNREADABLE {photoIndex}; a time/memory limit hit → UPLOAD_UNREADABLE (no details);
// 4. pages joined in TA's order into a PDF with fixed metadata (jpeg-pdf.ts).
// The API process itself never decodes an image. Metrics: duration, pages, outcome code.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '../../common/errors/app-error.js';
import type { JsonLogger } from '../../common/logging/json-logger.js';
import { withPrivateDir } from '../../parsing/isolation/spawn-isolated.js';
import { pdfFromJpegs } from './jpeg-pdf.js';
import { PhotoToolError, type PhotoTools } from './photo-tools.js';
import { Slot } from './slot.js';

export const MAX_PHOTOS = 10;
export const COMBINE_WALL_MS = 25_000;
export const LONG_SIDE = 3_508;
export const JPEG_QUALITY = 80;

export interface CombineOptions {
  tools: PhotoTools;
  maxMegapixels: number;
  slotWaitMs: number;
  wallMs?: number;
  logger?: JsonLogger;
}

export interface PhotoInput {
  bytes: Buffer;
  /** Detected type (magic bytes), never the declared one. */
  ext: 'jpg' | 'png' | 'heic';
}

export class CombineService {
  private readonly slot: Slot;

  constructor(private readonly o: CombineOptions) {
    this.slot = new Slot(o.slotWaitMs);
  }

  async combine(photos: readonly PhotoInput[]): Promise<{ pdf: Buffer; pages: number }> {
    if (photos.length < 1 || photos.length > MAX_PHOTOS) throw new AppError('TOO_MANY_PAGES');
    const release = await this.slot.acquire();
    if (release === null) {
      this.metric('busy', 0, photos.length);
      throw new AppError('SERVICE_UNAVAILABLE', { retryable: true, reason: 'BUSY' });
    }
    const t0 = Date.now();
    try {
      const pdf = await withPrivateDir((dir) => this.run(dir, photos));
      this.metric('ok', Date.now() - t0, photos.length);
      return { pdf, pages: photos.length };
    } catch (e) {
      this.metric(e instanceof AppError ? e.code : 'error', Date.now() - t0, photos.length);
      throw e;
    } finally {
      release();
    }
  }

  private async run(dir: string, photos: readonly PhotoInput[]): Promise<Buffer> {
    const inputs: string[] = [];
    for (const [i, p] of photos.entries()) {
      const f = join(dir, `in-${i}.${p.ext}`);
      await writeFile(f, p.bytes);
      inputs.push(f);
    }
    // 2. headers only, before any decode
    for (const [i, f] of inputs.entries()) {
      let dims: { width: number; height: number };
      try {
        dims = await this.o.tools.header(dir, f);
      } catch {
        throw new AppError('UPLOAD_UNREADABLE', { photoIndex: i });
      }
      const megapixels = (dims.width * dims.height) / 1e6;
      if (megapixels > this.o.maxMegapixels)
        throw new AppError('IMAGE_TOO_LARGE', {
          photoIndex: i,
          megapixels: Math.round(megapixels * 10) / 10,
        });
    }
    // 3. decode one after another within the wall budget
    const deadline = Date.now() + (this.o.wallMs ?? COMBINE_WALL_MS);
    const jpegs: Buffer[] = [];
    for (const [i, f] of inputs.entries()) {
      const left = deadline - Date.now();
      if (left <= 0) throw new AppError('UPLOAD_UNREADABLE');
      const out = join(dir, `out-${i}.jpg`);
      try {
        await this.o.tools.thumbnail(
          dir,
          f,
          out,
          { longSide: LONG_SIDE, quality: JPEG_QUALITY },
          left,
        );
        jpegs.push(await readFile(out));
      } catch (e) {
        if (e instanceof PhotoToolError && e.kind === 'limit')
          throw new AppError('UPLOAD_UNREADABLE');
        throw new AppError('UPLOAD_UNREADABLE', { photoIndex: i });
      }
    }
    try {
      return pdfFromJpegs(jpegs);
    } catch {
      throw new AppError('UPLOAD_UNREADABLE');
    }
  }

  private metric(outcome: string, durationMs: number, pages: number): void {
    this.o.logger?.info('photo_combine', { metric: 'photo_combine', outcome, durationMs, pages });
  }
}
