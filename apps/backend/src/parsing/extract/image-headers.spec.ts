// TC-123 (ADR-0011: bomb checks from headers only): the declared sizes of image XObjects, read
// from the file itself. Poppler 26 leaves an image of more than INT_MAX pixels out of
// `pdfimages -list`, so the list alone cannot see the largest bombs.
import { buildPdf } from '../../testing/pdf.js';
import { largestDeclaredImagePixels } from './image-headers.js';

const raw = (body: string) => Buffer.from(`%PDF-1.7\n${body}\n%%EOF\n`, 'latin1');
const image = (dict: string) => `4 0 obj\n<<${dict}>>\nstream\n\0\nendstream\nendobj`;

describe('largestDeclaredImagePixels', () => {
  it.each([
    [60_000, 60_000],
    [46_341, 46_341],
    [8_000, 5_000],
  ])('an image declared %i × %i', (width, height) => {
    expect(largestDeclaredImagePixels(buildPdf([{ image: { width, height } }]))).toBe(
      width * height,
    );
  });

  it('takes the largest of several images; keys in any order, without spaces', () => {
    const pdf = raw(
      `${image('/Subtype/Image/Width 10/Height 10')}\n${image('/Height 50000/Subtype/Image/Width 60000')}`,
    );
    expect(largestDeclaredImagePixels(pdf)).toBe(3e9);
  });

  it('reads the abbreviated keys /W and /H', () => {
    const pdf = raw(image('/Subtype /Image /W 60000 /H 60000'));
    expect(largestDeclaredImagePixels(pdf)).toBe(3.6e9);
  });

  it('is 0 without images; other dictionaries with a width and height do not count', () => {
    expect(largestDeclaredImagePixels(buildPdf([{ text: 'SYNTHETIC' }]))).toBe(0);
    expect(largestDeclaredImagePixels(raw(image('/Subtype/Form/Width 60000/Height 60000')))).toBe(
      0,
    );
  });

  it('does not pair the width or height of one object with an image in another', () => {
    const pdf = raw(
      `3 0 obj\n<< /Width 60000 /Height 60000 >>\nendobj\n${image('/Subtype /Image /Width 4 /Height 4')}`,
    );
    expect(largestDeclaredImagePixels(pdf)).toBe(16);
  });

  it('skips indirect sizes (`/Width 9 0 R`): those are left to pdfimages', () => {
    const pdf = raw(image('/Subtype /Image /Width 90000 0 R /Height 90000'));
    expect(largestDeclaredImagePixels(pdf)).toBe(0);
  });

  it('stays linear on a 10 MiB file made of image names', () => {
    const pdf = raw('/Subtype/Image /Width '.repeat(450_000));
    const t0 = Date.now();
    expect(largestDeclaredImagePixels(pdf)).toBe(0);
    expect(Date.now() - t0).toBeLessThan(2_000);
  });
});
