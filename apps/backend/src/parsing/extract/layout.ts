// Word boxes of a page, from `pdftotext -bbox-layout` (pure functions, no I/O).
// pdftotext's reading order can interleave the headings of a narrow sidebar with those of the main
// column (seen with LibreOffice 26, which keeps the declared width of a table column), and it drops
// the hyphen at a line end. Both are corrected from the boxes; the text itself stays pdftotext's.
import { headingOf } from '../rules/cv-rules.js';

export interface LayoutLine {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  words: string[];
}

export interface LayoutPage {
  width: number;
  height: number;
  blocks: LayoutLine[][];
}

/** A crop of a page in points from its top left corner (`pdftotext -x -y -W -H` at 72 dpi). */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string): string =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e] as string);

const num = (tag: string, name: string): number =>
  Number(new RegExp(`\\s${name}="(-?[\\d.]+)"`).exec(tag)?.[1] ?? 0);

/** The pages of a `-bbox-layout` document. Unknown elements are ignored. */
export function parseLayout(xhtml: string): LayoutPage[] {
  const pages: LayoutPage[] = [];
  let block: LayoutLine[] | undefined;
  let line: LayoutLine | undefined;
  for (const m of xhtml.matchAll(/<(page|block|line|word)\b([^>]*)>(?:([^<]*)<\/word>)?/g)) {
    const [, kind, attrs = '', content] = m;
    if (kind === 'page') {
      pages.push({ width: num(attrs, 'width'), height: num(attrs, 'height'), blocks: [] });
      block = undefined;
    } else if (kind === 'block') {
      block = [];
      pages.at(-1)?.blocks.push(block);
    } else if (kind === 'line') {
      line = {
        xMin: num(attrs, 'xMin'),
        yMin: num(attrs, 'yMin'),
        xMax: num(attrs, 'xMax'),
        yMax: num(attrs, 'yMax'),
        words: [],
      };
      block?.push(line);
    } else if (content !== undefined) line?.words.push(decode(content));
  }
  return pages;
}

/** Points by which boxes may overlap a boundary. */
const SLACK = 1;
/** Each column of a sidebar layout has at least this many lines. */
const MIN_COLUMN_LINES = 3;

const isHeading = (l: LayoutLine): boolean => headingOf(l.words.join(' ')) !== null;

/**
 * For a page laid out in two columns, the regions to read one after the other: header, left
 * column, right column, footer. Null for every other page.
 * Two columns means: a vertical gap no line crosses between the header and the footer, with a CV
 * section heading on each side. Dates aligned to the right have no heading, so they stay put.
 */
export function sidebarRegions(page: LayoutPage): Region[] | null {
  const lines = page.blocks.flat();
  const headings = lines.filter(isHeading);
  const edges = [...new Set(headings.map((l) => l.xMin))].sort((a, b) => a - b);
  for (const edge of edges) {
    const isLeft = (l: LayoutLine): boolean => l.xMax < edge;
    const isRight = (l: LayoutLine): boolean => l.xMin >= edge - SLACK;
    const sideHeadings = headings.filter((l) => isLeft(l) || isRight(l));
    if (!sideHeadings.some(isLeft) || !sideHeadings.some(isRight)) continue;
    const top = Math.floor(Math.min(...sideHeadings.map((l) => l.yMin)));
    const across = lines.filter((l) => !isLeft(l) && !isRight(l));
    if (across.some((l) => l.yMin < top && l.yMax > top + SLACK)) continue;
    const bottom = Math.floor(
      Math.min(page.height, ...across.filter((l) => l.yMin >= top).map((l) => l.yMin)),
    );
    const left = lines.filter((l) => isLeft(l) && l.yMin >= top);
    const right = lines.filter((l) => isRight(l) && l.yMin >= top);
    if (left.length < MIN_COLUMN_LINES || right.length < MIN_COLUMN_LINES) continue;
    if ([...left, ...right].some((l) => l.yMax > bottom + SLACK)) continue;
    const split = Math.floor((Math.max(...left.map((l) => l.xMax)) + edge) / 2);
    const width = Math.ceil(page.width);
    const height = Math.ceil(page.height);
    return [
      { x: 0, y: 0, width, height: top },
      { x: 0, y: top, width: split, height: bottom - top },
      { x: split, y: top, width: width - split, height: bottom - top },
      { x: 0, y: bottom, width, height: height - bottom },
    ].filter((r) => r.height > 0);
  }
  return null;
}

/**
 * pdftotext joins a word cut by "-" at a line end and drops the "-". For a date, number, email or
 * web address the hyphen is part of the value, so it is put back; prose stays as pdftotext has it.
 */
export function restoreHyphens(text: string, page: LayoutPage): string {
  let out = text;
  for (const block of page.blocks) {
    for (let i = 0; i + 1 < block.length; i++) {
      const head = block[i]?.words.at(-1)?.normalize('NFC') ?? '';
      const tail = block[i + 1]?.words[0]?.normalize('NFC') ?? '';
      if (head.length < 2 || !head.endsWith('-') || tail === '') continue;
      if (!/[\d@]|\.\p{L}/u.test(head + tail)) continue;
      out = out.replace(head.slice(0, -1) + tail, () => head + tail);
    }
  }
  return out;
}
