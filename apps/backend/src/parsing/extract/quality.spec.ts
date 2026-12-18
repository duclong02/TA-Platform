// TC-066 (unit part): "readable word" = a token with at least 2 letters (P-13); the BE-032 OCR
// thresholds at their boundaries; Tesseract TSV parsing.
import { parseTsv } from './ocr.js';
import { meanConfidence, ocrTooPoor, readableWords } from './quality.js';

describe('BE-032 OCR thresholds', () => {
  it('counts tokens with at least 2 letters of any script', () => {
    expect(readableWords('Nguyễn Văn A 0900000001 lý x9 ab12 a1 … — đ')).toBe(4);
    expect(readableWords('')).toBe(0);
  });

  it('does not count the synthetic fixture marker "SYNTHETIC TEST DATA" (words-29 / words-30)', () => {
    expect(readableWords('Huỳnh Thùy Vân làm việc\nSYNTHETIC TEST DATA')).toBe(5);
    expect(readableWords('SYNTHETIC\nTEST  DATA')).toBe(0);
    expect(readableWords('SYNTHETIC DATA TEST')).toBe(3); // only the exact phrase
  });

  it('29 words or confidence 49 is unreadable; 30 words and confidence 50 are not', () => {
    expect(ocrTooPoor(29, 90)).toBe(true);
    expect(ocrTooPoor(30, 90)).toBe(false);
    expect(ocrTooPoor(100, 49.99)).toBe(true);
    expect(ocrTooPoor(100, 50)).toBe(false);
    expect(meanConfidence([40, 60])).toBe(50);
    expect(meanConfidence([])).toBe(0);
  });
});

describe('parseTsv', () => {
  it('keeps word level rows, lines and paragraphs, and the per-word confidences', () => {
    const head =
      'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
    const row = (b: number, p: number, l: number, w: number, conf: number, t: string) =>
      `5\t1\t${b}\t${p}\t${l}\t${w}\t0\t0\t1\t1\t${conf}\t${t}`;
    const tsv = [
      head,
      '1\t1\t0\t0\t0\t0\t0\t0\t1\t1\t-1\t',
      row(1, 1, 1, 1, 96, 'Nguyễn'),
      row(1, 1, 1, 2, 90, 'Văn'),
      row(1, 1, 2, 1, 80, 'Kỹ'),
      row(2, 1, 1, 1, 70, 'SKILLS'),
      row(2, 1, 1, 2, -1, ''),
    ].join('\n');
    expect(parseTsv(tsv)).toEqual({
      text: 'Nguyễn Văn\nKỹ\n\nSKILLS',
      confidences: [96, 90, 80, 70],
    });
  });
});
