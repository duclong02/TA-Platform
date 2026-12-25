// Poppler through spawnIsolated() (ADR-0011): page count and sizes first (pdfinfo), embedded image
// sizes (pdfimages -list, headers only), the text layer (pdftotext, reading order; a two-column
// sidebar is read column by column from the word boxes, layout.ts, TC-057) and one page as PNG
// (pdftoppm).
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { FileUnreadableError } from '../cv-parser.js';
import { PDFTOPPM, POPPLER_READ } from '../isolation/limits.js';
import { failureKind, spawnIsolated, type IsolatedResult } from '../isolation/spawn-isolated.js';
import {
  parseLayout,
  restoreHyphens,
  sidebarRegions,
  type LayoutPage,
  type Region,
} from './layout.js';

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

/** `pdftotext <args>` to stdout. */
async function pdftotext(dir: string, args: string[], maxOutputBytes?: number): Promise<string> {
  const r = await spawnIsolated('pdftotext', ['-enc', 'UTF-8', ...args, '-'], {
    dir,
    ...POPPLER_READ,
    ...(maxOutputBytes ? { maxOutputBytes } : {}),
  });
  if (failureKind(r) !== null) throw unreadable(r);
  return r.stdout.toString('utf8');
}

/** Word boxes of pages 1..n; none when they cannot be had (the plain text is then kept). */
async function pageLayouts(dir: string, pdf: string, pages: number): Promise<LayoutPage[]> {
  try {
    const args = ['-bbox-layout', '-f', '1', '-l', String(pages), pdf];
    return parseLayout(await pdftotext(dir, args, 8 * 1024 * 1024));
  } catch (e) {
    if (e instanceof FileUnreadableError) return [];
    throw e;
  }
}

async function regionText(
  dir: string,
  pdf: string,
  page: number,
  { x, y, width, height }: Region,
): Promise<string> {
  const crop = ['-x', x, '-y', y, '-W', width, '-H', height].map(String);
  const text = await pdftotext(dir, ['-f', String(page), '-l', String(page), ...crop, pdf]);
  return text.replaceAll('\f', '');
}

/** Text layer of every page, in reading order (pages are separated by form feeds). */
export async function pageTexts(dir: string, pdf: string, pages: number): Promise<string[]> {
  const all = await pdftotext(dir, ['-f', '1', '-l', String(pages), pdf]);
  const parts = all.split('\f');
  const texts = Array.from({ length: pages }, (_, i) => parts[i] ?? '');
  const layouts = texts.some((t) => t.trim() !== '') ? await pageLayouts(dir, pdf, pages) : [];
  for (const [i, layout] of layouts.slice(0, pages).entries()) {
    const regions = sidebarRegions(layout);
    if (regions) {
      const columns: string[] = [];
      for (const region of regions) columns.push(await regionText(dir, pdf, i + 1, region));
      texts[i] = columns.join('\n\n');
    }
    texts[i] = restoreHyphens((texts[i] as string).normalize('NFC'), layout);
  }
  return texts.map((t) => t.normalize('NFC'));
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
