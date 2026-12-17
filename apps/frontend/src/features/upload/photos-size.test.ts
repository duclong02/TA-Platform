// FE-020 AC6 (Default (CTO)), Q-055: the pre-upload pixel check reads JPEG/PNG headers only.
import { describe, expect, it } from 'vitest';
import { isTooLarge, megapixels, pixelSizeFromHeader, readPixelSize } from './photo-size';
import { jpegHeader, pngHeader } from './test-images';

describe('photo pixel size from the header', () => {
  it('reads JPEG SOF0 after an APP0 segment', () => {
    expect(pixelSizeFromHeader(jpegHeader(4032, 3024))).toEqual({ width: 4032, height: 3024 });
  });

  it('reads a progressive JPEG (SOF2) after fill bytes', () => {
    const b = jpegHeader(800, 600);
    b[21] = 0xc2;
    const withFill = new Uint8Array([0xff, 0xd8, 0xff, ...b.slice(2)]);
    expect(pixelSizeFromHeader(withFill)).toEqual({ width: 800, height: 600 });
  });

  it('reads PNG IHDR', () => {
    expect(pixelSizeFromHeader(pngHeader(8000, 5000))).toEqual({ width: 8000, height: 5000 });
  });

  it('gives null for other bytes (HEIC, cut-short headers)', () => {
    expect(pixelSizeFromHeader(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))).toBeNull();
    expect(pixelSizeFromHeader(jpegHeader(10, 10).slice(0, 12))).toBeNull();
    expect(pixelSizeFromHeader(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeNull();
  });

  it('40 MP exactly is allowed, above is refused (Q-055)', () => {
    expect(isTooLarge({ width: 8000, height: 5000 })).toBe(false);
    expect(isTooLarge({ width: 8000, height: 5001 })).toBe(true);
    expect(isTooLarge(null)).toBe(false);
    expect(megapixels({ width: 8000, height: 5125 })).toBe(41);
  });

  it('reads a File', async () => {
    const file = new File([jpegHeader(8000, 5125)], 'b.jpg', { type: 'image/jpeg' });
    expect(await readPixelSize(file)).toEqual({ width: 8000, height: 5125 });
  });
});
