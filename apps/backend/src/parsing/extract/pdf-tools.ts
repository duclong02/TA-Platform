// Poppler through spawnIsolated() (ADR-0011): page count and sizes first (pdfinfo), embedded image
// sizes (pdfimages -list, headers only), the text layer (pdftotext, reading order, so a two-column
// sidebar is not interleaved with the main column, TC-057) and one page as PNG (pdftoppm).
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { FileUnreadableError } from '../cv-parser.js';
import { PDFTOPPM, POPPLER_READ } from '../isolation/limits.js';
import { failureKind, spawnIsolated, type IsolatedResult } from '../isolation/spawn-isolated.js';

export interface PdfInfo {
  pages: number;
  /** Page sizes in points (width, height), page 1 first. */
  sizes: { width: number; height: number }[];
}

function unreadable(
  r: IsolatedResult,
  fallback: 'corrupt' | 'encrypted' = 'corrupt',
): FileUnreadableError {
  const k = failureKind(r);
  if (k === 'limit_time' || k === 'limit_memory') return new FileUnreadableError(k);
  return new FileUnreadableError(fallback);
}

export async function pdfInfo(dir: string, pdf: string): Promise<PdfInfo> {
  const head = await spawnIsolated('pdfinfo', [pdf], {
    dir,
    ...POPPLER_READ,
    maxOutputBytes: 64 * 1024,
  });
  if (failureKind(head) !== null)
    throw unreadable(head, /password|encrypt/i.test(head.stderr) ? 'encrypted' : 'corrupt');
  // A PDF with only an owner password opens without one and is readable; a user password fails above.
  const text = head.stdout.toString('utf8');
  const m = /^Pages:\s+(\d+)/m.exec(text);
  const pages = m ? Number(m[1]) : 0;
  if (pages < 1) throw new FileUnreadableError('corrupt');
  return { pages, sizes: [] };
}

/** Sizes of pages 1..n (called only once the page cap passed, so n ≤ 20). */
export async function pageSizes(dir: string, pdf: string, n: number): Promise<PdfInfo['sizes']> {
  const r = await spawnIsolated('pdfinfo', ['-f', '1', '-l', String(n), pdf], {
    dir,
    ...POPPLER_READ,
    maxOutputBytes: 256 * 1024,
  });
  if (failureKind(r) !== null) throw unreadable(r);
  const sizes: PdfInfo['sizes'] = [];
  for (const m of r.stdout
    .toString('utf8')
    .matchAll(/^Page\s+\d+ size:\s+([\d.]+) x ([\d.]+) pts/gm))
    sizes.push({ width: Number(m[1]), height: Number(m[2]) });
  return sizes;
}

/** Largest embedded image (pixels), from the image headers only. */
export async function largestImagePixels(dir: string, pdf: string): Promise<number> {
  const r = await spawnIsolated('pdfimages', ['-list', pdf], {
    dir,
    ...POPPLER_READ,
    maxOutputBytes: 1024 * 1024,
  });
  if (failureKind(r) !== null) throw unreadable(r);
  let max = 0;
  for (const line of r.stdout.toString('utf8').split('\n').slice(2)) {
    const f = line.trim().split(/\s+/);
    const w = Number(f[3]);
    const h = Number(f[4]);
    if (Number.isFinite(w) && Number.isFinite(h)) max = Math.max(max, w * h);
  }
  return max;
}

/** Text layer of every page, in reading order (pages are separated by form feeds). */
export async function pageTexts(dir: string, pdf: string, pages: number): Promise<string[]> {
  const r = await spawnIsolated(
    'pdftotext',
    ['-enc', 'UTF-8', '-f', '1', '-l', String(pages), pdf, '-'],
    {
      dir,
      ...POPPLER_READ,
    },
  );
  if (failureKind(r) !== null) throw unreadable(r);
  const parts = r.stdout.toString('utf8').split('\f');
  return Array.from({ length: pages }, (_, i) => (parts[i] ?? '').normalize('NFC'));
}

/** `pdftoppm <args>`: one page as an 8-bit grey PNG at `dpi`, written to `<base>.png`. */
export function pdftoppmArgs(pdf: string, page: number, dpi: number, base: string): string[] {
  return [
    '-r',
    String(dpi),
    '-gray',
    '-png',
    '-singlefile',
    '-f',
    String(page),
    '-l',
    String(page),
    pdf,
    base,
  ];
}

/** One page as an 8-bit grey PNG at `dpi`; returns its path inside `dir`. */
export async function renderPage(
  dir: string,
  pdf: string,
  page: number,
  dpi: number,
  timeoutMs: number,
): Promise<string | { stoppedBy: 'timeout' }> {
  const base = join(dir, `p${page}-${dpi}`);
  const r = await spawnIsolated('pdftoppm', pdftoppmArgs(pdf, page, dpi, base), {
    dir,
    limits: PDFTOPPM.limits,
    timeoutMs: Math.min(PDFTOPPM.timeoutMs, timeoutMs),
  });
  if (r.timedOut && timeoutMs < PDFTOPPM.timeoutMs) return { stoppedBy: 'timeout' };
  if (failureKind(r) !== null) throw unreadable(r);
  try {
    await access(`${base}.png`);
  } catch {
    throw new FileUnreadableError('corrupt');
  }
  return `${base}.png`;
}
