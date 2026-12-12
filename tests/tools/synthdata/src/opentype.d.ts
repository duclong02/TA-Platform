declare module 'opentype.js' {
  export interface Glyph {
    index: number;
    advanceWidth?: number;
  }
  export interface Path {
    toPathData(decimalPlaces?: number): string;
  }
  export interface Font {
    unitsPerEm: number;
    charToGlyphIndex(ch: string): number;
    glyphs: { get(i: number): Glyph; length: number };
    getAdvanceWidth(text: string, fontSize: number, options?: object): number;
    getPath(text: string, x: number, y: number, fontSize: number, options?: object): Path;
    ascender: number;
    descender: number;
    tables: { head: { xMin: number; yMin: number; xMax: number; yMax: number } };
  }
  export function parse(buffer: ArrayBuffer): Font;
  const opentype: { parse: typeof parse };
  export default opentype;
}
