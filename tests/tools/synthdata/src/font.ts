import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import opentype, { type Font } from 'opentype.js';

const FONT_PATH = fileURLToPath(new URL('../assets/DejaVuSans-vi.ttf', import.meta.url));

let cached: { font: Font; bytes: Buffer } | null = null;

export function loadFont(): { font: Font; bytes: Buffer } {
  if (!cached) {
    const bytes = readFileSync(FONT_PATH);
    const ab = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    cached = { font: opentype.parse(ab), bytes };
  }
  return cached;
}

export function textWidth(text: string, size: number): number {
  return loadFont().font.getAdvanceWidth(text, size);
}

/** Greedy word wrap using real glyph advances. */
export function wrap(text: string, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  const pieces: string[] = [];
  for (const w of words) {
    if (textWidth(w, size) <= maxWidth) {
      pieces.push(w);
      continue;
    }
    let part = '';
    for (const ch of w) {
      if (part && textWidth(part + ch, size) > maxWidth) {
        pieces.push(part);
        part = ch;
      } else part += ch;
    }
    if (part) pieces.push(part);
  }
  for (const w of pieces) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textWidth(next, size) > maxWidth) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
