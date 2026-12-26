// OCR of one PDF page (BE-031: Tesseract, Vietnamese + English) through spawnIsolated():
// pdftoppm renders the page (grey PNG), tesseract reads it and reports per-word confidence (TSV).
// PageOcr is an interface so TC-141 can use a stub with a configurable time per page.
import { TESSERACT } from '../isolation/limits.js';
import { failureKind, spawnIsolated } from '../isolation/spawn-isolated.js';
import { FileUnreadableError } from '../cv-parser.js';
import { renderPage } from './pdf-tools.js';

export interface PageOcrResult {
  text: string;
  /** Confidence (0-100) of every recognised word. */
  confidences: number[];
}

export type OcrOutcome = PageOcrResult | { stoppedBy: 'timeout' };

export interface PageOcr {
  /**
   * @param timeoutMs wall clock left for this page; when the call is stopped by it (the job
   * budget, not the tool's own limit) the outcome is `{ stoppedBy: 'timeout' }`.
   */
  ocrPage(
    dir: string,
    pdf: string,
    page: number,
    dpi: number,
    timeoutMs: number,
  ): Promise<OcrOutcome>;
}

/** Parses `tesseract … tsv` output: words (level 5) grouped into lines and paragraphs. */
export function parseTsv(tsv: string): PageOcrResult {
  const confidences: number[] = [];
  const lines = new Map<string, string[]>();
  for (const row of tsv.split('\n').slice(1)) {
    const f = row.split('\t');
    if (f.length < 12 || f[0] !== '5') continue;
    const word = (f[11] ?? '').trim();
    const conf = Number(f[10]);
    if (word === '' || !(conf >= 0)) continue;
    confidences.push(conf);
    const key = `${f[2]}.${f[3]}.${f[4]}`; // block.paragraph.line
    const l = lines.get(key);
    if (l) l.push(word);
    else lines.set(key, [word]);
  }
  let text = '';
  let lastPara = '';
  for (const [key, words] of lines) {
    const para = key.split('.').slice(0, 2).join('.');
    if (text !== '') text += para === lastPara ? '\n' : '\n\n';
    text += words.join(' ');
    lastPara = para;
  }
  return { text: text.normalize('NFC'), confidences };
}

/** `tesseract <args>`: Vietnamese + English, TSV (words with confidence) on stdout. */
export function tesseractArgs(image: string): string[] {
  return [image, 'stdout', '-l', 'vie+eng', '--psm', '3', 'tsv'];
}

export class TesseractOcr implements PageOcr {
  async ocrPage(
    dir: string,
    pdf: string,
    page: number,
    dpi: number,
    timeoutMs: number,
  ): Promise<OcrOutcome> {
    const png = await renderPage(dir, pdf, page, dpi, timeoutMs);
    if (typeof png !== 'string') return png;
    const limit = Math.min(TESSERACT.timeoutMs, timeoutMs);
    const r = await spawnIsolated('tesseract', tesseractArgs(png), {
      dir,
      limits: TESSERACT.limits,
      timeoutMs: limit,
      maxOutputBytes: 8 * 1024 * 1024,
    });
    if (r.timedOut && limit < TESSERACT.timeoutMs) return { stoppedBy: 'timeout' };
    const k = failureKind(r);
    if (k === 'limit_time' || k === 'limit_memory') throw new FileUnreadableError(k);
    if (k === 'failed') throw new FileUnreadableError('corrupt');
    return parseTsv(r.stdout.toString('utf8'));
  }
}
