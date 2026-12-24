// The sizes image XObjects declare, read from the file's own bytes (ADR-0011: bomb checks from
// headers only). `pdfimages -list` is not enough on its own: poppler 26 (Ubuntu 26.04) refuses an
// image with `width > INT_MAX / height` ("Bad image parameters", exit 0) and leaves it out of the
// list, so the largest bombs looked like a page without images; poppler 24.02 lists them. See
// Gfx::doImage, https://gitlab.freedesktop.org/poppler/poppler/-/blob/poppler-26.01.0/poppler/Gfx.cc
// An image is a stream, so its dictionary is never inside a compressed object stream. Sizes given
// as indirect references are left to pdfimages.

/** Each part holds at most one object's dictionary: cut at every `stream` and `endobj` keyword. */
const OBJECT_PARTS = /\bstream\b|\bendobj\b/;
const IMAGE = /\/Subtype\s*\/Image(?![A-Za-z])/;
/** A direct number (not `9 0 R`), under the full or the abbreviated key, as poppler accepts both. */
const WIDTH = /\/W(?:idth)?\s+(\d+)(?!\d|\s+\d+\s+R)/;
const HEIGHT = /\/H(?:eight)?\s+(\d+)(?!\d|\s+\d+\s+R)/;

/** Width × height of the largest image XObject declared in the file; 0 when there is none. */
export function largestDeclaredImagePixels(pdfBytes: Buffer): number {
  let max = 0;
  for (const part of pdfBytes.toString('latin1').split(OBJECT_PARTS)) {
    if (!IMAGE.test(part)) continue;
    const pixels = Number(WIDTH.exec(part)?.[1] ?? 0) * Number(HEIGHT.exec(part)?.[1] ?? 0);
    max = Math.max(max, pixels);
  }
  return max;
}
