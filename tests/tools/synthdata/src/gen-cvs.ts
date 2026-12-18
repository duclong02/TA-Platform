import sharp from 'sharp';
import { Rng } from './rng.ts';
import { OutDir } from './manifest.ts';
import { buildPdf, type PdfImagePage } from './pdf.ts';
import { buildDocx } from './docx.ts';
import {
  buildContent,
  layoutDoc,
  planCvs,
  talentForCv,
  wordsInDoc,
  type CvSpec,
  type Layout,
  LAYOUTS,
} from './cv.ts';
import { renderPage } from './raster.ts';
import { MARKER } from './constants.ts';
import type { Doc } from './doc.ts';
import { stripDiacritics } from './text.ts';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface CvOptions {
  count: number;
  seed: number;
  layouts: readonly Layout[];
  defects: boolean;
  formats: ReadonlySet<'pdf' | 'docx' | 'doc'>;
  canaryInName: boolean;
  forceTextLayer?: 'present' | 'absent' | 'mixed' | null;
}

/** Scan simulation: slight skew, noise and JPEG artefacts, all seeded. */
export async function scanJpeg(
  doc: Doc,
  pageIdx: number,
  dpi: number,
  rng: Rng,
): Promise<PdfImagePage> {
  const { data, width, height } = await renderPage(doc.pages[pageIdx]!, dpi);
  const px = Buffer.from(data);
  const amp = rng.int(6, 18);
  for (let i = 0; i < px.length; i++) {
    px[i] = Math.max(0, Math.min(255, (px[i] as number) + rng.int(-amp, amp)));
  }
  const angle = (rng.next() - 0.5) * 3; // +-1.5 degrees
  const jpeg = await sharp(px, { raw: { width, height, channels: 3 } })
    .rotate(angle, { background: '#ffffff' })
    .resize(width, height, { fit: 'fill' })
    .jpeg({ quality: rng.int(55, 80), mozjpeg: false })
    .toBuffer();
  return { jpeg, widthPx: width, heightPx: height };
}

export async function generateCvs(out: OutDir, o: CvOptions): Promise<void> {
  const specs = planCvs(o.seed, o.count, o.layouts, o.defects, o.forceTextLayer ?? null);
  for (const spec of specs) {
    const talent = talentForCv(o.seed, spec, o.canaryInName);
    const baseName = talent.nameForms.nfc; // includes the canary token when --canary-in-name
    const content = buildContent(o.seed, spec, talent);
    const doc = layoutDoc(spec, content, o.seed);
    const pdfOnly = spec.defect !== null || spec.index >= o.count;
    const wantDocx =
      !pdfOnly && o.formats.has('docx') && (!o.formats.has('pdf') || spec.index % 6 === 5);
    const wantDoc = !pdfOnly && o.formats.has('doc') && spec.index % 6 === 3;
    let textLayer = spec.textLayer;
    let file: string;
    let pages = doc.pages.length;

    if (wantDocx || wantDoc) {
      textLayer = 'present';
      const docx = buildDocx(spec, content);
      if (wantDoc) {
        const tmp = mkdtempSync(join(tmpdir(), 'synthdata-doc-'));
        try {
          writeFileSync(join(tmp, `${spec.id}.docx`), docx);
          execFileSync(
            'soffice',
            ['--headless', '--convert-to', 'doc', '--outdir', tmp, join(tmp, `${spec.id}.docx`)],
            { stdio: 'ignore', timeout: 120000 },
          );
          file = `${spec.id}.doc`;
          out.write(file, readFileSync(join(tmp, file)), 'cv-doc', 'manifest-only', {
            deterministic: false,
          });
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      } else {
        file = `${spec.id}.docx`;
        out.write(file, docx, 'cv-docx', 'docx-core');
      }
    } else {
      const r = Rng.for(o.seed, 'scan', spec.index);
      const imagePages = new Map<number, PdfImagePage>();
      const d2: Doc = doc;
      if (textLayer === 'mixed' && d2.pages.length < 2) {
        d2.pages.push({
          items: [
            {
              t: 'text',
              x: 40,
              y: 60,
              size: 11,
              text: 'Thông tin bổ sung / Additional information',
            },
            { t: 'text', x: 40, y: PAGE_H_FOOT, size: 7, text: MARKER, gray: 0.4 },
          ],
        });
        pages = d2.pages.length;
      }
      if (textLayer === 'absent')
        for (let i = 0; i < d2.pages.length; i++)
          imagePages.set(i, await scanJpeg(d2, i, spec.rasterDpi, r));
      if (textLayer === 'mixed')
        for (let i = 1; i < d2.pages.length; i++)
          imagePages.set(i, await scanJpeg(d2, i, spec.rasterDpi, r));
      file = `${spec.id}.pdf`;
      out.write(file, buildPdf(d2, { imagePages, keywords: [spec.id] }), 'cv-pdf', 'pdf-info', {
        textLayer,
      });
      out.write(`${spec.id}.draw.json`, JSON.stringify(d2) + '\n', 'draw-list', 'json-field');
    }

    const reasons: string[] = [];
    let status: 'PARSED' | 'FAILED' = 'PARSED';
    if (spec.defect === 'no-name') {
      status = 'FAILED';
      reasons.push('NAME_MISSING');
    }
    if (spec.defect === 'no-contact') {
      status = 'FAILED';
      reasons.push('CONTACT_MISSING');
    }
    if (spec.defect === 'neither') {
      status = 'FAILED';
      reasons.push('NAME_MISSING', 'CONTACT_MISSING');
    }
    if (spec.defect === 'words-29') {
      status = 'FAILED';
      reasons.push('FILE_UNREADABLE');
    }
    const emailsLower = content.emailsShown.map((e) => e.trim().toLowerCase());
    const truth = {
      marker: MARKER,
      id: spec.id,
      file: file!,
      layout: spec.layout,
      language: spec.lang,
      textLayer,
      format: file!.split('.').pop(),
      pages,
      rasterDpi: textLayer === 'present' ? null : spec.rasterDpi,
      defect: spec.defect,
      sensitiveSection: spec.sensitiveSection,
      nameForm: spec.nameForm,
      nameDisplayed:
        content.nameShown !== null && spec.lang === 'vi-nodiacritics'
          ? stripDiacritics(content.nameShown)
          : content.nameShown,
      /** Expected stored name: NFC, original diacritics are only recoverable when the document carries them. */
      // One rule for every form (T-032 wave 2): the name as the document shows it, in NFC, with
      // single spaces. Diacritics only where the document carries them; capitals kept as shown
      // (upper stays upper, with or without diacritics: before, upper + no diacritics expected
      // Title Case, unlike upper with diacritics).
      name:
        content.nameShown === null
          ? null
          : (() => {
              const noMarks = spec.nameForm === 'noDiacritics' || spec.lang === 'vi-nodiacritics';
              const n = noMarks ? stripDiacritics(baseName) : baseName;
              return spec.nameForm === 'upper' ? n.toLocaleUpperCase('vi') : n;
            })(),
      nameFull: baseName,
      phones: talent.phones.slice(0, content.phonesShown.length).map((p) => p.e164),
      emails: emailsLower,
      birth: talent.birth,
      experienceCount: content.experienceCount,
      firstExperienceTitle: content.experienceTitles[0] ?? null,
      educationCount: content.educationCount,
      firstEducationMajor: content.educationMajors[0] ?? null,
      wordsExcludingMarker: content.wordsExcludingMarker ?? wordsInDoc(doc),
      /** All readable words (P-13) on the pages, marker included: what a parser sees (decision #30). */
      readableWords: content.readableWords ?? wordsInDoc(doc, true),
      expected: { status, reasons },
      canary: talent.canary,
    };
    out.write(
      `${spec.id}.truth.json`,
      JSON.stringify(truth, null, 2) + '\n',
      'truth',
      'json-field',
    );
  }
}
const PAGE_H_FOOT = 842 - 18;
export { LAYOUTS };
export type { CvSpec };
