import { Rng } from './rng.ts';
import * as D from './data.ts';
import { makeTalent, fmtDate, type Talent } from './talents.ts';
import { stripDiacritics } from './text.ts';
import { MARKER } from './constants.ts';
import { PAGE_H, PAGE_W, type Doc, type DrawItem, type Page } from './doc.ts';
import { wrap } from './font.ts';

export const LAYOUTS = ['single', 'two-column', 'ats', 'compact', 'long'] as const;
export type Layout = (typeof LAYOUTS)[number];
export type Lang = 'vi' | 'en' | 'vi-nodiacritics' | 'mixed';
export type TextLayer = 'present' | 'absent' | 'mixed';
export type NameForm = 'nfc' | 'nfd' | 'upper' | 'noDiacritics';
export const DEFECTS = [
  'no-name',
  'no-contact',
  'neither',
  'phone-only',
  'email-only',
  'words-29',
  'words-30',
] as const;
export type Defect = (typeof DEFECTS)[number];

export interface CvSpec {
  id: string;
  index: number;
  layout: Layout;
  lang: Lang;
  textLayer: TextLayer;
  rasterDpi: 150 | 200 | 300;
  nameForm: NameForm;
  defect: Defect | null;
  sensitiveSection: boolean;
}

export type Block = {
  col: 'side' | 'main' | 'head';
  kind: 'name' | 'heading' | 'line' | 'bullet';
  text: string;
};

export interface CvContent {
  blocks: Block[];
  nameShown: string | null;
  phonesShown: string[];
  emailsShown: string[];
  experienceTitles: string[];
  educationMajors: string[];
  experienceCount: number;
  educationCount: number;
  wordsExcludingMarker: number | null;
  /** Readable words (P-13) on all pages, marker included (decision #30); null = count the doc. */
  readableWords?: number | null;
}

const HEAD = {
  exp: { vi: 'Kinh nghiệm làm việc', en: 'Work Experience' },
  edu: { vi: 'Học vấn', en: 'Education' },
  skills: { vi: 'Kỹ năng', en: 'Skills' },
  certs: { vi: 'Chứng chỉ', en: 'Certificates' },
  awards: { vi: 'Giải thưởng', en: 'Awards' },
  intro: { vi: 'Giới thiệu bản thân', en: 'Summary' },
  contact: { vi: 'Liên hệ', en: 'Contact' },
  projects: { vi: 'Dự án', en: 'Projects' },
} as const;

export function planCvs(
  seed: number,
  count: number,
  layouts: readonly Layout[] = LAYOUTS,
  withDefects = false,
  forceTextLayer: TextLayer | null = null,
): CvSpec[] {
  const specs: CvSpec[] = [];
  for (let i = 0; i < count; i++) {
    const r = Rng.for(seed, 'cvspec', i);
    // ~67% Vietnamese with diacritics, the rest English, no-diacritics, mixed (TEST_PLAN 7.7)
    const lang = r.weighted<Lang>([
      ['vi', 67],
      ['en', 15],
      ['vi-nodiacritics', 8],
      ['mixed', 10],
    ]);
    const textLayer = r.weighted<TextLayer>([
      ['present', 80],
      ['absent', 12],
      ['mixed', 8],
    ]);
    specs.push({
      id: `cv-${String(i).padStart(4, '0')}`,
      index: i,
      layout: layouts[i % layouts.length] as Layout,
      lang,
      textLayer: forceTextLayer ?? textLayer,
      rasterDpi: r.pick([150, 200, 300] as const),
      nameForm: r.weighted<NameForm>([
        ['nfc', 60],
        ['nfd', 20],
        ['upper', 10],
        ['noDiacritics', 10],
      ]),
      defect: null,
      sensitiveSection: false,
    });
  }
  if (withDefects) {
    DEFECTS.forEach((d, k) => {
      const textLayer: TextLayer = d.startsWith('words') ? 'absent' : 'present';
      specs.push({
        id: `cv-defect-${d}`,
        index: count + k,
        layout: 'single',
        lang: 'vi',
        textLayer,
        rasterDpi: 200,
        nameForm: 'nfc',
        defect: d,
        sensitiveSection: false,
      });
    });
    specs.push({
      id: 'cv-sensitive-hobbies',
      index: count + DEFECTS.length,
      layout: 'single',
      lang: 'vi',
      textLayer: 'present',
      rasterDpi: 200,
      nameForm: 'nfc',
      defect: null,
      sensitiveSection: true,
    });
  }
  return specs;
}

export function talentForCv(seed: number, spec: CvSpec, canaryInName = false): Talent {
  // CV talents come from a separate index space so CVs and the 20k dataset do not alias.
  return makeTalent({ seed: seed + 1_000_003, canaryInName }, spec.index);
}

function localise(lang: Lang, k: keyof typeof HEAD, n: number): string {
  if (lang === 'en') return HEAD[k].en;
  if (lang === 'mixed') return n % 2 === 0 ? HEAD[k].vi : HEAD[k].en;
  return HEAD[k].vi;
}

export function buildContent(seed: number, spec: CvSpec, talent: Talent): CvContent {
  const rng = Rng.for(seed, 'cvcontent', spec.index);
  const en = spec.lang === 'en';
  const t = talent;
  const expList = t.experiences.map((e) => ({ ...e }));
  if (spec.layout === 'long') {
    while (expList.length < 8) {
      const k = rng.int(0, D.TITLES_VI.length - 1);
      expList.push({
        company: rng.pick(D.COMPANIES),
        titleVi: D.TITLES_VI[k] as string,
        titleEn: D.TITLES_EN[k] as string,
        from: `0${rng.int(1, 9)}/${rng.int(2000, 2007)}`,
        to: `1${rng.int(0, 2)}/${rng.int(2008, 2012)}`,
        bulletsVi: rng.shuffle(D.BULLETS_VI).slice(0, 3),
        bulletsEn: rng.shuffle(D.BULLETS_EN).slice(0, 3),
      });
    }
  }
  if (spec.layout === 'compact') {
    expList.splice(2);
    expList.forEach((e) => {
      e.bulletsVi = e.bulletsVi.slice(0, 1);
      e.bulletsEn = e.bulletsEn.slice(0, 1);
    });
  }
  const skills = spec.layout === 'compact' ? t.skills.slice(0, 6) : t.skills;
  const shownName =
    spec.defect === 'no-name' || spec.defect === 'neither'
      ? null
      : t.nameForms[spec.nameForm === 'noDiacritics' ? 'noDiacritics' : spec.nameForm];
  let phones = t.phoneForms.map((forms, i) => {
    const pick = [0, 1, 5][Rng.for(seed, 'phoneform', spec.index, i).int(0, 2)] as number;
    return forms[Math.min(pick, forms.length - 1)] as string;
  });
  let emails = t.emails.length ? t.emails : [];
  if (spec.defect === 'no-contact' || spec.defect === 'neither') {
    phones = [];
    emails = [];
  }
  if (spec.defect === 'phone-only') emails = [];
  if (spec.defect === 'email-only') phones = [];
  if (spec.defect === 'phone-only' || spec.defect === 'email-only') {
    if (spec.defect === 'email-only' && emails.length === 0)
      emails = [`${t.canary.nameToken.toLowerCase()}@example.test`];
  }

  const dateTo = (e: (typeof expList)[number], n: number): string =>
    e.to ?? (en ? 'Present' : n % 2 === 0 ? 'nay' : 'Hiện tại');
  const blocks: Block[] = [];
  const ex = (s: string): string => (spec.lang === 'vi-nodiacritics' ? stripDiacritics(s) : s);
  const push = (col: Block['col'], kind: Block['kind'], text: string): void =>
    void blocks.push({ col, kind, text: ex(text) });

  if (spec.defect?.startsWith('words-')) {
    const n = Number(spec.defect.slice(6));
    const tokens: string[] = [];
    const nm = (shownName ?? t.fullName).split(' ');
    tokens.push(...nm.slice(0, 3));
    tokens.push(phones[0]?.replace(/\s/g, '') ?? t.phones[0]!.national);
    tokens.push(emails[0] ?? `${t.canary.nameToken.toLowerCase()}@example.test`);
    // Exactly n READABLE words on the page (P-13: a token with at least 2 letters; the phone token
    // has none), the "SYNTHETIC TEST DATA" marker INCLUDED as three ordinary words (decision #30:
    // production code must not know the marker). The marker is a normal-size body line here, not
    // the small grey footer, so OCR reads it like any other line; these documents get no footer.
    const markerWords = readableWords(MARKER);
    while (readableWords(tokens.join(' ')) + markerWords < n)
      tokens.push(rng.pick(['kinh', 'nghiệm', 'làm', 'việc', 'quản', 'lý', 'hồ', 'sơ', 'thử']));
    const nameTokens = tokens.slice(0, 3);
    push('head', 'name', nameTokens.join(' '));
    for (let i = 3; i < tokens.length; i += 6)
      push('main', 'line', tokens.slice(i, i + 6).join(' '));
    push('main', 'line', MARKER);
    return {
      blocks,
      nameShown: nameTokens.join(' '),
      phonesShown: [tokens[3] as string],
      emailsShown: [tokens[4] as string],
      experienceTitles: [],
      educationMajors: [],
      experienceCount: 0,
      educationCount: 0,
      wordsExcludingMarker: n - markerWords,
      readableWords: n,
    };
  }

  if (shownName) push('head', 'name', shownName);
  const contactCol: Block['col'] = spec.layout === 'two-column' ? 'side' : 'main';
  if (spec.layout === 'two-column') push('side', 'heading', localise(spec.lang, 'contact', 0));
  phones.forEach((p) => push(contactCol, 'line', `${en ? 'Phone' : 'Điện thoại'}: ${p}`));
  emails.forEach((e) => push(contactCol, 'line', `Email: ${e}`));
  push(contactCol, 'line', `${en ? 'Address' : 'Địa chỉ'}: ${t.address}`);
  push(
    contactCol,
    'line',
    `${en ? 'Date of birth' : 'Ngày sinh'}: ${fmtDate(t.birth.iso, t.birth.precision, spec.index)}`,
  );

  let h = 0;
  push('main', 'heading', localise(spec.lang, 'intro', h++));
  push('main', 'line', t.hostile ?? t.summary);
  push('main', 'heading', localise(spec.lang, 'exp', h++));
  expList.forEach((e, n) => {
    push('main', 'line', `${en ? e.titleEn : e.titleVi} - ${e.company}`);
    push('main', 'line', `${e.from} - ${dateTo(e, n)}`);
    (en ? e.bulletsEn : e.bulletsVi).forEach((b) => push('main', 'bullet', b));
  });
  push('main', 'heading', localise(spec.lang, 'edu', h++));
  t.educations.forEach((e) => {
    push('main', 'line', `${e.school} - ${en ? e.majorEn : e.majorVi}`);
    push('main', 'line', `${e.from} - ${e.to}`);
  });
  const skillCol: Block['col'] = spec.layout === 'two-column' ? 'side' : 'main';
  if (skills.length) {
    push(skillCol, 'heading', localise(spec.lang, 'skills', h++));
    skills.forEach((s) => push(skillCol, spec.layout === 'two-column' ? 'line' : 'bullet', s));
  }
  const certs = t.items.filter((i) => i.kind === 'certificate');
  const awards = t.items.filter((i) => i.kind === 'award');
  if (certs.length) {
    push('main', 'heading', localise(spec.lang, 'certs', h++));
    certs.forEach((c) => push('main', 'bullet', c.text));
  }
  if (awards.length) {
    push('main', 'heading', localise(spec.lang, 'awards', h++));
    awards.forEach((c) => push('main', 'bullet', c.text));
  }
  if (spec.sensitiveSection) {
    push('main', 'heading', 'Sở thích / Hobbies');
    push('main', 'line', D.HOBBY_LINE);
    push('main', 'line', D.BANK_LINE);
  }
  return {
    blocks,
    nameShown: shownName,
    phonesShown: phones,
    emailsShown: emails,
    experienceTitles: expList.map((e) => ex(en ? e.titleEn : e.titleVi)),
    educationMajors: t.educations.map((e) => ex(en ? e.majorEn : e.majorVi)),
    experienceCount: expList.length,
    educationCount: t.educations.length,
    wordsExcludingMarker: null,
  };
}

// ---- layout --------------------------------------------------------------------------------------

interface Column {
  x: number;
  w: number;
  top: number;
  bottom: number;
  pageIdx: number;
  y: number;
}

class Flow {
  pages: Page[] = [];
  constructor() {
    this.ensure(0);
  }
  ensure(i: number): Page {
    while (this.pages.length <= i) this.pages.push({ items: [] });
    return this.pages[i] as Page;
  }
  line(
    col: Column,
    text: string,
    size: number,
    opts: { gray?: number; indent?: number; gap?: number } = {},
  ): void {
    const indent = opts.indent ?? 0;
    for (const ln of wrap(text, size, col.w - indent)) {
      if (col.y + size * 1.25 > col.bottom) {
        col.pageIdx++;
        col.y = col.top;
      }
      const page = this.ensure(col.pageIdx);
      page.items.push({
        t: 'text',
        x: col.x + indent,
        y: col.y + size,
        size,
        text: ln,
        gray: opts.gray,
      });
      col.y += size * 1.35;
    }
    col.y += opts.gap ?? 0;
  }
}

function footer(doc: Doc, withNumber: boolean): void {
  doc.pages.forEach((p, i) => {
    p.items.push({ t: 'text', x: 40, y: PAGE_H - 18, size: 7, text: MARKER, gray: 0.4 });
    if (withNumber)
      p.items.push({
        t: 'text',
        x: PAGE_W - 70,
        y: PAGE_H - 18,
        size: 7,
        text: `${i + 1}/${doc.pages.length}`,
        gray: 0.4,
      });
  });
}

export function layoutDoc(spec: CvSpec, c: CvContent, seed: number): Doc {
  const flow = new Flow();
  const base = spec.layout === 'compact' ? 8.5 : 10.5;
  const bottom = PAGE_H - 36;
  const nameBlock = c.blocks.find((b) => b.kind === 'name');
  const two = spec.layout === 'two-column';
  const sideW = 230;
  const side: Column = { x: 18, w: sideW - 30, top: 40, bottom, pageIdx: 0, y: 40 };
  const main: Column = two
    ? { x: sideW + 16, w: PAGE_W - sideW - 16 - 30, top: 40, bottom, pageIdx: 0, y: 40 }
    : { x: 40, w: PAGE_W - 80, top: 40, bottom, pageIdx: 0, y: 40 };

  if (nameBlock) {
    flow.line(main, nameBlock.text, spec.layout === 'compact' ? 18 : 22, { gap: 4 });
  }
  if (spec.layout === 'ats') {
    flow.pages[0]!.items.push({ t: 'rule', x1: 40, y1: main.y, x2: PAGE_W - 40, y2: main.y, w: 1 });
    main.y += 6;
  }
  const flowBlock = (col: Column, b: Block): void => {
    if (b.kind === 'heading') {
      col.y += 6;
      flow.line(col, b.text.toLocaleUpperCase(spec.lang === 'en' ? 'en' : 'vi'), base + 1.5, {
        gap: 2,
      });
      if (spec.layout === 'ats' || spec.layout === 'single') {
        const pg = flow.ensure(col.pageIdx);
        pg.items.push({
          t: 'rule',
          x1: col.x,
          y1: col.y - 2,
          x2: col.x + col.w,
          y2: col.y - 2,
          w: 0.5,
        });
      }
    } else if (b.kind === 'bullet') flow.line(col, `- ${b.text}`, base, { indent: 8 });
    else flow.line(col, b.text, base);
  };
  for (const b of c.blocks) {
    if (b.kind === 'name') continue;
    if (two && b.col === 'side') flowBlock(side, b);
    else flowBlock(main, b);
  }
  if (spec.layout === 'long') {
    // pad with project paragraphs (not counted in the truth) until the document has 4 pages
    const filler = Rng.for(seed, 'long', spec.index);
    while (main.pageIdx < 3 || main.y < 300) {
      flowBlock(main, {
        col: 'main',
        kind: 'heading',
        text: `${localise(spec.lang, 'projects', 0)} ${filler.int(1, 99)}`,
      });
      for (let i = 0; i < 4; i++)
        flowBlock(main, {
          col: 'main',
          kind: 'line',
          text: filler.pick(D.BULLETS_VI) + ' ' + filler.pick(D.BULLETS_VI),
        });
    }
    flow.pages.length = 4;
  }
  const pages = flow.pages;
  if (two) {
    for (const p of pages)
      p.items.unshift({ t: 'rect', x: 0, y: 0, w: sideW, h: PAGE_H, gray: 0.92 });
  }
  const doc: Doc = { title: `${spec.id} (${MARKER})`, pages };
  // The words-N boundary documents carry the marker as a body line instead (decision #30).
  if (!spec.defect?.startsWith('words-')) footer(doc, pages.length > 1);
  return doc;
}

/** P-13 (approved, Q-053): a readable word is a whitespace-separated token with >= 2 letters. */
export function readableWords(text: string): number {
  return text.split(/\s+/).filter((tok) => (tok.match(/\p{L}/gu) ?? []).length >= 2).length;
}

/** Readable words of a document (P-13); the "SYNTHETIC TEST DATA" marker lines excluded unless asked. */
export function wordsInDoc(doc: Doc, includeMarker = false): number {
  return doc.pages.reduce(
    (n, p) =>
      n +
      p.items
        .filter(
          (i): i is Extract<DrawItem, { t: 'text' }> =>
            i.t === 'text' && (includeMarker || i.text !== MARKER),
        )
        .reduce((m, i) => m + readableWords(i.text), 0),
    0,
  );
}
