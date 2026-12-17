// FE-020 AC6 (Default (CTO)): where the browser can read a photo's size before upload, a photo over
// 40 megapixels is refused on its thumbnail and not sent. The size is read from the JPEG/PNG header
// bytes only (no decode, so a pixel bomb is never decoded in the page). Other types (HEIC, or a
// header that cannot be read) give `null`: the backend's 400 IMAGE_TOO_LARGE covers them (TC-144 (2)).

/** Q-055: the photo cap. Exactly 40 MP is allowed; above it is refused. */
export const MAX_PHOTO_PIXELS = 40_000_000;

/** How much of the file is read to find the header (EXIF blocks come before the JPEG frame). */
const HEADER_BYTES = 512 * 1024;

export type PixelSize = { width: number; height: number };

const u16 = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u32 = (b: Uint8Array, i: number) => u16(b, i) * 65536 + u16(b, i + 2);

function pngSize(b: Uint8Array): PixelSize | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || sig.some((v, i) => b[i] !== v)) return null;
  // The first chunk is IHDR: width and height, big-endian, at bytes 16 and 20.
  if (String.fromCharCode(b[12] ?? 0, b[13] ?? 0, b[14] ?? 0, b[15] ?? 0) !== 'IHDR') return null;
  return { width: u32(b, 16), height: u32(b, 20) };
}

/** Start-of-frame markers (SOF0..SOF15 without DHT C4, JPG C8 and DAC CC). */
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

function jpegSize(b: Uint8Array): PixelSize | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1] ?? 0;
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2; // markers without a length
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image / scan before a frame
    if (isSof(marker)) {
      if (i + 8 >= b.length) return null;
      return { height: u16(b, i + 5), width: u16(b, i + 7) };
    }
    const length = u16(b, i + 2);
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

/** Width and height from a JPEG or PNG header; `null` when the bytes are neither or cut short. */
export function pixelSizeFromHeader(bytes: Uint8Array): PixelSize | null {
  return pngSize(bytes) ?? jpegSize(bytes);
}

async function headerBytes(file: Blob): Promise<Uint8Array> {
  const part = file.slice(0, HEADER_BYTES);
  if (typeof part.arrayBuffer === 'function') return new Uint8Array(await part.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsArrayBuffer(part);
  });
}

/** The photo's size where the page can read it, else `null` (the backend checks it). */
export async function readPixelSize(file: Blob): Promise<PixelSize | null> {
  try {
    return pixelSizeFromHeader(await headerBytes(file));
  } catch {
    return null;
  }
}

/** Megapixels rounded to one decimal, as shown to TA. */
export const megapixels = ({ width, height }: PixelSize) =>
  Math.round((width * height) / 100_000) / 10;

export const isTooLarge = (size: PixelSize | null) =>
  size !== null && size.width * size.height > MAX_PHOTO_PIXELS;
