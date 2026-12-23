// extractText (T-037; ADR-0009 round 2, ADR-0011, Q-052, Q-056; BE-031, BE-032):
// 1. page count first (pdfinfo): more than PDF_MAX_PAGES → FILE_TOO_LONG before any other work;
// 2. bomb checks from headers only: each page rasterised at 200 dpi, and every embedded image
//    (as declared in the file and as pdfimages lists it), at most PAGE_MAX_MEGAPIXELS → else
//    FILE_UNREADABLE;
// 3. the text layer of each page (reading order);
// 4. pages without a text layer are OCR'd at 200 dpi, retried at 300 dpi when the page's mean
//    confidence is below 60 and the budget allows; within budget = min(30 s + 6 s × pages, 110 s)
//    from the job start. OCR stops when the next page would not fit and the draft is built from the
//    pages read so far (pagesRead < totalPages, Q-056); the first page is always read;
// 5. the BE-032 OCR thresholds (30 readable words, mean confidence 50) when the text is OCR only.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  FileTooLongError,
  FileUnreadableError,
  budgetMs,
  type ParseContext,
} from '../cv-parser.js';
import { withPrivateDir } from '../isolation/spawn-isolated.js';
import { largestDeclaredImagePixels } from './image-headers.js';
import { TesseractOcr, type PageOcr, type PageOcrResult } from './ocr.js';
import { largestImagePixels, pageSizes, pageTexts, pdfInfo } from './pdf-tools.js';
import { RETRY_CONFIDENCE, meanConfidence, ocrTooPoor, readableWords } from './quality.js';

export const OCR_DPI = 200;
export const RETRY_DPI = 300;
/** A page whose text layer has fewer readable words than this is treated as a scan and OCR'd. */
export const MIN_TEXT_LAYER_WORDS = 5;

export interface PageText {
  page: number;
  text: string;
  source: 'text' | 'ocr';
  /** OCR only: mean word confidence and the dpi used. */
  confidence?: number;
  dpi?: number;
}

export interface ExtractedDocument {
  totalPages: number;
  /** Pages 1..pagesRead were read (a prefix); lower than totalPages when OCR hit the budget. */
  pagesRead: number;
  pages: PageText[];
  /** At least one page had a usable text layer. */
  hasTextLayer: boolean;
  ocrUsed: boolean;
  stoppedAtBudget: boolean;
  readableWords: number;
  /** Mean confidence of the OCR words (null without OCR). */
  ocrConfidence: number | null;
}

export interface ExtractDeps {
  ocr?: PageOcr;
}

function megapixelsAt(sizePts: { width: number; height: number }, dpi: number): number {
  return ((sizePts.width / 72) * dpi * ((sizePts.height / 72) * dpi)) / 1e6;
}

export async function extractText(
  pdfBytes: Buffer,
  ctx: ParseContext,
  deps: ExtractDeps = {},
): Promise<ExtractedDocument> {
  if (pdfBytes.length === 0) throw new FileUnreadableError('empty');
  const ocr = deps.ocr ?? new TesseractOcr();
  return withPrivateDir(async (dir) => {
    const pdf = join(dir, 'in.pdf');
    await writeFile(pdf, pdfBytes);

    const { pages: total } = await pdfInfo(dir, pdf);
    if (total > ctx.maxPages) throw new FileTooLongError(total);

    const sizes = await pageSizes(dir, pdf, total);
    if (sizes.some((s) => megapixelsAt(s, OCR_DPI) > ctx.pageMaxMegapixels))
      throw new FileUnreadableError('bomb', total);
    const maxPixels = ctx.pageMaxMegapixels * 1e6;
    if (
      largestDeclaredImagePixels(pdfBytes) > maxPixels ||
      (await largestImagePixels(dir, pdf)) > maxPixels
    )
      throw new FileUnreadableError('bomb', total);

    const texts = await pageTexts(dir, pdf, total);
    const deadline = ctx.startedAt.getTime() + budgetMs(ctx.budget, total);
    const pages: PageText[] = [];
    const ocrConf: number[] = [];
    let ocrPages = 0;
    let ocrMs = 0;
    let stopped = false;

    for (let i = 0; i < total; i++) {
      const page = i + 1;
      const layer = texts[i] ?? '';
      if (readableWords(layer) >= MIN_TEXT_LAYER_WORDS) {
        pages.push({ page, text: layer, source: 'text' });
        continue;
      }
      const remaining = deadline - ctx.clock.nowMs();
      const estimate = ocrPages > 0 ? ocrMs / ocrPages : 0;
      if (page > 1 && (remaining <= 0 || remaining < estimate)) {
        stopped = true;
        break;
      }
      const t0 = ctx.clock.nowMs();
      const first = await ocr.ocrPage(
        dir,
        pdf,
        page,
        OCR_DPI,
        page === 1 ? Number.MAX_SAFE_INTEGER : remaining,
      );
      if ('stoppedBy' in first) {
        stopped = true;
        break;
      }
      let best: PageOcrResult & { dpi: number } = { ...first, dpi: OCR_DPI };
      const spent = ctx.clock.nowMs() - t0;
      const left = deadline - ctx.clock.nowMs();
      if (
        meanConfidence(first.confidences) < RETRY_CONFIDENCE &&
        left > spent * 2.25 && // 300 dpi has 2.25× the pixels of 200 dpi
        megapixelsAt(sizes[i] ?? { width: 0, height: 0 }, RETRY_DPI) <= ctx.pageMaxMegapixels
      ) {
        const again = await ocr.ocrPage(dir, pdf, page, RETRY_DPI, left);
        if (
          !('stoppedBy' in again) &&
          meanConfidence(again.confidences) > meanConfidence(first.confidences)
        )
          best = { ...again, dpi: RETRY_DPI };
      }
      ocrPages += 1;
      ocrMs += ctx.clock.nowMs() - t0;
      ocrConf.push(...best.confidences);
      pages.push({
        page,
        text: best.text,
        source: 'ocr',
        confidence: meanConfidence(best.confidences),
        dpi: best.dpi,
      });
    }

    const hasTextLayer = pages.some((p) => p.source === 'text');
    const words = pages.reduce((n, p) => n + readableWords(p.text), 0);
    const conf = ocrPages > 0 ? meanConfidence(ocrConf) : null;
    // BE-032: the OCR thresholds, when the text came from OCR only.
    if (!hasTextLayer && ocrTooPoor(words, conf ?? 0))
      throw new FileUnreadableError('ocr_quality', total);
    return {
      totalPages: total,
      pagesRead: pages.length,
      pages,
      hasTextLayer,
      ocrUsed: ocrPages > 0,
      stoppedAtBudget: stopped,
      readableWords: words,
      ocrConfidence: conf,
    };
  });
}
