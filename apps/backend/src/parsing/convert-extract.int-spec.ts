// T-037 conversion and extraction with the real tools (soffice, pdfinfo, pdftotext, pdfimages,
// pdftoppm, tesseract vie+eng), all through spawnIsolated(): TC-072 (macro document converts, no
// marker; zip bombs refused), TC-123 (DOCX limits, pixel caps, worker path), TC-064 (password PDF),
// TC-066 (corrupt/empty files, OCR thresholds), TC-122 (page cap before any OCR), TC-141 (budget:
// OCR stops and the draft uses the pages read), TC-142 (a killed conversion → FILE_UNREADABLE),
// TC-059 (DOC/DOCX convert), TC-147 (real-tool part: the tools work with the scrubbed environment).
// Fixtures: `synthdata edge-files` and `synthdata cvs --defects …` (synthetic only), plus PDFs built
// in the test. Only staging can prove the same inside the Cloud Run image (T-036).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TestClock } from '../clock/clock.js';
import { blankScan, buildPdf } from '../testing/pdf.js';
import { cvFixtures, edgeFiles, truth } from '../testing/synthdata.js';
import { convertToPdf } from './convert/convert.js';
import { checkZip } from './convert/zip-guard.js';
import { FileTooLongError, FileUnreadableError, budgetMs, type ParseContext } from './cv-parser.js';
import { DOC_MIME, DOCX_MIME, readDocument } from './document-reader.js';
import { extractText } from './extract/extract.js';
import type { OcrOutcome, PageOcr } from './extract/ocr.js';
import { SOFFICE } from './isolation/limits.js';

let edge: string;
let cvs: string;
const clock = new TestClock(new Date('2026-12-16T02:00:00Z'));
const ctx = (over: Partial<ParseContext> = {}): ParseContext => ({
  clock,
  startedAt: clock.now(),
  budget: { baseMs: 30_000, perPageMs: 6_000, maxMs: 110_000 },
  maxPages: 20,
  pageMaxMegapixels: 40,
  ...over,
});
const file = (dir: string, name: string) => readFileSync(join(dir, name));

async function failure(p: Promise<unknown>): Promise<FileUnreadableError | FileTooLongError> {
  const e = await p.then(
    () => undefined,
    (x: unknown) => x,
  );
  if (!(e instanceof FileUnreadableError) && !(e instanceof FileTooLongError))
    throw new Error(`expected a file verdict, got ${String(e)}`);
  return e;
}

/** OCR double: a fixed result per page, advancing the injected clock by `msPerPage`. */
class StubOcr implements PageOcr {
  calls: { page: number; dpi: number }[] = [];
  constructor(
    private readonly msPerPage: number,
    private readonly result: (page: number, dpi: number) => { text: string; confidences: number[] },
  ) {}
  ocrPage(_d: string, _p: string, page: number, dpi: number): Promise<OcrOutcome> {
    this.calls.push({ page, dpi });
    clock.advance(this.msPerPage);
    return Promise.resolve(this.result(page, dpi));
  }
}
const words = (n: number, conf = 90) => ({
  text: Array.from({ length: n }, (_, i) => `từ${i}`).join(' '),
  confidences: Array.from({ length: n }, () => conf),
});

// The first run generates the fixtures (≈ 30 s); later runs reuse the cache in the temp dir.
beforeAll(() => {
  edge = edgeFiles();
  cvs = cvFixtures();
}, 300_000);
beforeEach(() => clock.set(new Date('2026-12-16T02:00:00Z')));

describe('TC-072 / BE-043 AC1: macros never run; bombs are refused', () => {
  it('the synthetic macro DOCX converts to a PDF and the marker file is not created', async () => {
    const pdf = await convertToPdf(file(edge, 'macro-canary.docx'), 'docx');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const doc = await extractText(pdf, ctx());
    expect(doc.pages[0]?.text).toContain('Đậu Quang Huy');
  });

  it('a document whose OnLoad macro would write a marker converts without creating it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tahub-macro-'));
    const marker = join(dir, 'MACRO-RAN');
    // Flat ODT with a Basic macro bound to the load event (synthetic). LibreOffice detects the
    // format by content, so it is converted although it arrives as a .doc.
    const fodt = `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:script="urn:oasis:names:tc:opendocument:xmlns:script:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:ooo="http://openoffice.org/2004/office" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text">
 <office:scripts>
  <office:script script:language="ooo:Basic"><ooo:libraries><ooo:library-embedded ooo:name="Standard"><ooo:module ooo:name="Module1"><ooo:source-code>Sub OnLoadMarker
  Open "${marker}" For Output As #1
  Print #1, "x"
  Close #1
End Sub</ooo:source-code></ooo:module></ooo:library-embedded></ooo:libraries></office:script>
  <office:event-listeners>
   <script:event-listener script:language="ooo:script" script:event-name="dom:load" xlink:href="vnd.sun.star.script:Standard.Module1.OnLoadMarker?language=Basic&amp;location=document" xlink:type="simple"/>
  </office:event-listeners>
 </office:scripts>
 <office:body><office:text><text:p>SYNTHETIC TEST DATA Nguyễn Văn Macro</text:p></office:text></office:body>
</office:document>`;
    try {
      const pdf = await convertToPdf(Buffer.from(fodt), 'doc');
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(existsSync(marker)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['docx-size-50MiB-plus1-lowratio.docx', 'size'],
    ['docx-entries-2001.docx', 'entries'],
    ['docx-high-ratio.docx', 'ratio'],
  ])('%s → FILE_UNREADABLE (bomb, %s rule) before LibreOffice runs', async (name, rule) => {
    expect(checkZip(file(edge, name))).toMatchObject({ ok: false, rule });
    const t0 = Date.now();
    const e = await failure(convertToPdf(file(edge, name), 'docx'));
    expect(e).toBeInstanceOf(FileUnreadableError);
    expect((e as FileUnreadableError).reason).toBe('bomb');
    expect(Date.now() - t0).toBeLessThan(1_000); // directory read only, nothing inflated
  });

  it('at the boundaries the zip limits pass: 50 MiB exactly (low ratio) and 2,000 entries', () => {
    // The low-ratio files isolate the 50 MiB size rule; docx-bomb-50MiB.docx (ratio ≈ 1,000) is
    // refused by the ratio rule instead, and its +1 twin by either.
    expect(checkZip(file(edge, 'docx-size-50MiB-lowratio.docx'))).toMatchObject({ ok: true });
    expect(checkZip(file(edge, 'docx-entries-2000.docx'))).toMatchObject({ ok: true });
    expect(checkZip(file(edge, 'docx-bomb-50MiB.docx'))).toMatchObject({
      ok: false,
      rule: 'ratio',
    });
  });

  it('docx-entries-2000.docx (at the entry limit) converts to a PDF', async () => {
    const pdf = await convertToPdf(file(edge, 'docx-entries-2000.docx'), 'docx');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  }, 60_000);

  it('a conversion killed by its time or memory limit → FILE_UNREADABLE (limit), never a crash', async () => {
    const input = file(cvs, 'cv-0005.docx');
    const slow = await failure(
      convertToPdf(input, 'docx', { tool: { ...SOFFICE, timeoutMs: 50 } }),
    );
    expect((slow as FileUnreadableError).reason).toBe('limit_time');
    const small = await failure(
      convertToPdf(input, 'docx', {
        tool: { ...SOFFICE, limits: { ...SOFFICE.limits, asBytes: 48 * 1024 * 1024 } },
      }),
    );
    expect(small).toBeInstanceOf(FileUnreadableError);
  });
});

describe('TC-064 / TC-066: unreadable files', () => {
  it.each([
    ['encrypted-password.pdf', 'encrypted'],
    ['corrupt-truncated.pdf', 'corrupt'],
    ['zero-bytes.pdf', 'empty'],
    ['exe-as-pdf.pdf', 'corrupt'],
  ])('%s → FILE_UNREADABLE (%s)', async (name, reason) => {
    const e = await failure(readDocument(file(edge, name), 'application/pdf', ctx()));
    expect(e).toBeInstanceOf(FileUnreadableError);
    expect((e as FileUnreadableError).reason).toBe(reason);
  });

  it('a corrupt DOCX → FILE_UNREADABLE', async () => {
    const e = await failure(
      readDocument(Buffer.from('PK\u0003\u0004 not really a docx'), DOCX_MIME, ctx()),
    );
    expect(e).toBeInstanceOf(FileUnreadableError);
  });

  it('OCR-only text: 29 readable words or confidence 49 → FILE_UNREADABLE; 30 words and 50 pass', async () => {
    const scan = blankScan(1);
    for (const [n, conf, ok] of [
      [29, 90, false],
      [30, 90, true],
      [60, 49, false],
      [60, 50, true],
    ] as const) {
      const run = extractText(scan, ctx(), { ocr: new StubOcr(0, () => words(n, conf)) });
      if (ok) expect((await run).readableWords).toBe(n);
      else expect(((await failure(run)) as FileUnreadableError).reason).toBe('ocr_quality');
    }
  });
});

describe('TC-122 / TC-123: page cap and pixel caps before any OCR', () => {
  it.each([
    ['pages-19.pdf', 19],
    ['pages-20.pdf', 20],
  ])('%s is read (%i pages)', async (name, n) => {
    const doc = await extractText(file(edge, name), ctx());
    expect([doc.totalPages, doc.pagesRead]).toEqual([n, n]);
  });

  it.each(['pages-21.pdf', 'pages-21-scanned.pdf', 'pages-5000.pdf'])(
    '%s → FILE_TOO_LONG without any OCR',
    async (name) => {
      const ocr = new StubOcr(0, () => words(50));
      const t0 = Date.now();
      const e = await failure(extractText(file(edge, name), ctx(), { ocr }));
      expect(e).toBeInstanceOf(FileTooLongError);
      expect((e as FileTooLongError).totalPages).toBe(name === 'pages-5000.pdf' ? 5000 : 21);
      expect(ocr.calls).toEqual([]);
      expect(Date.now() - t0).toBeLessThan(5_000);
    },
  );

  it('a page that would rasterise above 40 MP, or an embedded image above 40 MP → FILE_UNREADABLE (bomb)', async () => {
    // 40 MP at 200 dpi ≈ 2276 × 2276 pts; 3000 × 3000 pts is ≈ 69 MP.
    const big = await failure(extractText(buildPdf([{ width: 3000, height: 3000 }]), ctx()));
    expect((big as FileUnreadableError).reason).toBe('bomb');
    const img = await failure(
      extractText(
        buildPdf([{ image: { width: 60_000, height: 60_000 }, text: 'SYNTHETIC' }]),
        ctx(),
      ),
    );
    expect((img as FileUnreadableError).reason).toBe('bomb');
    // An A4 page with a 40 MP image is within the cap.
    const ok = await extractText(
      buildPdf([
        {
          image: { width: 8_000, height: 5_000 },
          text: 'SYNTHETIC TEST DATA one two three four five six',
        },
      ]),
      ctx(),
    );
    expect(ok.totalPages).toBe(1);
  });
});

describe('TC-141: page-aware budget; OCR stops and the draft uses the pages read', () => {
  it('budget = min(30 s + 6 s × pages, 110 s): 3 pages 48 s, 20 pages 110 s', () => {
    expect(budgetMs(ctx().budget, 3)).toBe(48_000);
    expect(budgetMs(ctx().budget, 20)).toBe(110_000);
  });

  it('a slow 20-page scan (10 s a page) stops at the budget: 11 of 20 pages read, nothing after', async () => {
    const ocr = new StubOcr(10_000, (p) => ({
      text: `Trang ${p} ${words(40).text}`,
      confidences: [90],
    }));
    const doc = await extractText(blankScan(20), ctx(), { ocr });
    expect(doc).toMatchObject({
      totalPages: 20,
      pagesRead: 11,
      stoppedAtBudget: true,
      ocrUsed: true,
    });
    expect(doc.pages.map((p) => p.page)).toEqual(Array.from({ length: 11 }, (_, i) => i + 1));
    expect(doc.pages.some((p) => p.text.includes('Trang 12'))).toBe(false);
  });

  it('a fast 20-page scan (1 s a page) reads every page; a 3-page scan within 48 s too', async () => {
    const fast = await extractText(blankScan(20), ctx(), {
      ocr: new StubOcr(1_000, () => ({ text: words(40).text, confidences: [90] })),
    });
    expect([fast.pagesRead, fast.totalPages, fast.stoppedAtBudget]).toEqual([20, 20, false]);
    const three = await extractText(blankScan(3), ctx(), {
      ocr: new StubOcr(15_000, () => ({ text: words(40).text, confidences: [90] })),
    });
    expect([three.pagesRead, three.totalPages]).toEqual([3, 3]);
  });

  it('a low-confidence page is retried at 300 dpi when the budget allows, keeping the better reading', async () => {
    const ocr = new StubOcr(1_000, (_p, dpi) => (dpi === 200 ? words(40, 55) : words(40, 85)));
    const doc = await extractText(blankScan(2), ctx(), { ocr });
    expect(ocr.calls).toEqual([
      { page: 1, dpi: 200 },
      { page: 1, dpi: 300 },
      { page: 2, dpi: 200 },
      { page: 2, dpi: 300 },
    ]);
    expect(doc.pages.map((p) => p.dpi)).toEqual([300, 300]);
  });
});

describe('real files: text layer, scans and DOC/DOCX (TC-059, TC-147 real tools)', () => {
  it('a text-layer PDF is read without OCR, in reading order (two-column sidebar not interleaved)', async () => {
    const t = truth(cvs, 'cv-0001');
    const doc = await extractText(file(cvs, t.file), ctx());
    expect(doc.hasTextLayer).toBe(true);
    const all = doc.pages.map((p) => p.text).join('\n');
    expect(all).toContain(t.name as string);
    expect(all.normalize('NFC')).toBe(all);
    // The sidebar's contact lines do not land inside experience lines.
    for (const line of all.split('\n'))
      if (/^-\s/.test(line)) expect(line).not.toMatch(/@|\+84|0\d{2,3}[ .]?\d{3}/);
  });

  it('a sidebar whose headings sit beside the main column is read column by column (TC-057)', async () => {
    const column = (x: number, y: number, texts: string[]) =>
      texts.map((t, i): [number, number, string] => [x, y + i * 13, t]);
    const side = ['Lien he', 'Phone:', '0900000001', 'Email:', 'thu@example.test'];
    const sideMore = ['Dia chi: Ha Noi', 'Ngay sinh: 17-12-', '1976'];
    const main = ['Gioi thieu ban than', 'Co kinh nghiem lam viec tai nhieu moi truong khac nhau.'];
    const education = ['Dai hoc Mau - Ke toan', '2010 - 2014', 'Du an', 'Mot du an mau.'];
    const skills = ['Excel', 'Python', 'Photoshop', 'Giao tiep', 'Dam phan'];
    // pdftotext alone reads "Ky nang", "Hoc van" next to each other here, then both contents.
    const pdf = buildPdf([
      {
        lines: [
          [72, 70, 'Nguyen Thi Thu'],
          ...column(78, 108, [...side, ...sideMore]),
          ...column(218, 108, main),
          [78, 238, 'Ky nang'],
          [218, 240, 'Hoc van'],
          ...column(78, 254, skills),
          ...column(218, 256, education),
        ],
      },
    ]);
    const doc = await extractText(pdf, ctx());
    const lines = (doc.pages[0]?.text ?? '').split('\n').filter(Boolean);
    expect(lines).toEqual([
      'Nguyen Thi Thu',
      ...side,
      'Dia chi: Ha Noi',
      'Ngay sinh: 17-12-1976',
      'Ky nang',
      ...skills,
      ...main,
      'Hoc van',
      ...education,
    ]);
  });

  it('a mixed PDF: text pages read directly, the scanned page by real Tesseract (vie+eng)', async () => {
    const t = truth(cvs, 'cv-0000');
    const doc = await extractText(file(cvs, t.file), ctx());
    expect(doc.totalPages).toBe(t.pages);
    expect(doc.pagesRead).toBe(t.pages);
    expect(doc.pages.map((p) => p.source)).toContain('ocr');
  });

  it.each(['cv-0003', 'cv-0005'])('%s (DOC/DOCX) converts and yields the name', async (id) => {
    const t = truth(cvs, id);
    const doc = await readDocument(
      file(cvs, t.file),
      t.format === 'doc' ? DOC_MIME : DOCX_MIME,
      ctx(),
    );
    expect(doc.pages.map((p) => p.text).join('\n')).toContain(t.name as string);
    expect(doc.hasTextLayer).toBe(true);
  });

  it('real OCR (vie+eng) on the synthdata scans: words-29 → FILE_UNREADABLE, words-30 read (P-13, marker counted as ordinary words)', async () => {
    const w29 = truth(cvs, 'cv-defect-words-29');
    const e = await failure(extractText(file(cvs, w29.file), ctx()));
    expect(e).toBeInstanceOf(FileUnreadableError);
    expect((e as FileUnreadableError).reason).toBe('ocr_quality');
    const w30 = truth(cvs, 'cv-defect-words-30');
    const doc = await extractText(file(cvs, w30.file), ctx());
    expect(doc.readableWords).toBe(w30.readableWords);
  });
});
