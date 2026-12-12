import sharp from 'sharp';
import { loadFont } from './font.ts';
import { PAGE_H, PAGE_W, type Page } from './doc.ts';

/** Page -> SVG with glyph outlines as paths (no system fonts involved, so output is reproducible). */
export function pageToSvg(page: Page, scale: number): string {
  const { font } = loadFont();
  const parts: string[] = [];
  for (const it of page.items) {
    if (it.t === 'text') {
      const g = Math.round((it.gray ?? 0) * 255);
      const d = font.getPath(it.text.normalize('NFC'), it.x, it.y, it.size).toPathData(2);
      parts.push(`<path d="${d}" fill="rgb(${g},${g},${g})"/>`);
    } else if (it.t === 'rule') {
      parts.push(
        `<line x1="${it.x1}" y1="${it.y1}" x2="${it.x2}" y2="${it.y2}" stroke="black" stroke-width="${it.w}"/>`,
      );
    } else {
      const g = Math.round(it.gray * 255);
      parts.push(
        `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="rgb(${g},${g},${g})"/>`,
      );
    }
  }
  const w = Math.round(PAGE_W * scale);
  const h = Math.round(PAGE_H * scale);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${PAGE_W} ${PAGE_H}"><rect width="${PAGE_W}" height="${PAGE_H}" fill="white"/>${parts.join('')}</svg>`;
}

export async function renderPage(
  page: Page,
  dpi: number,
): Promise<{ data: Buffer; width: number; height: number }> {
  const scale = dpi / 72;
  const { data, info } = await sharp(Buffer.from(pageToSvg(page, scale)), { density: 72 })
    .flatten({ background: '#ffffff' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
