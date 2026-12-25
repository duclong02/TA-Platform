// The no-AI rules (T-038, BE-031, ADR-0007): from the text of a CV (page by page, in reading
// order) to a TalentDraft with per-field provenance. Finds the name, phones, emails, birth date
// with its precision, address with a province hint, and the sections experience, education,
// skills, certificates and awards. Hobbies and lines with bank, social-insurance, ID-card or health
// data are never extracted (NFR-005, BE-010 AC2, TC-075). Pure functions: no I/O, no logging.
import { normalizeEmail, normalizePhoneVN } from '../../common/normalize/normalize.js';
import type { Provenance, TalentDraft } from '../cv-parser.js';

export interface SourcePage {
  page: number;
  text: string;
  source: 'text' | 'ocr';
}

export interface Province {
  code: string;
  name: string;
}

type Section =
  | 'header'
  | 'contact'
  | 'summary'
  | 'experience'
  | 'education'
  | 'skills'
  | 'certificates'
  | 'awards'
  | 'projects'
  | 'excluded';

interface Line {
  text: string;
  page: number;
  source: 'text' | 'ocr';
  section: Section;
  /** First line of a paragraph (after a blank line or a page break). */
  paragraphStart: boolean;
}

/** Lower-case, no diacritics, đ → d, single spaces: the key for headings and labels. */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[–—]/g, '-')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}@.+/: -]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const HEADINGS: Record<Exclude<Section, 'header'>, string[]> = {
  contact: [
    'lien he',
    'thong tin lien he',
    'contact',
    'contact information',
    'contacts',
    'thong tin ca nhan',
    'personal information',
    'personal details',
  ],
  summary: [
    'gioi thieu ban than',
    'gioi thieu',
    'summary',
    'profile',
    'about me',
    'muc tieu nghe nghiep',
    'career objective',
    'objective',
    'tom tat',
  ],
  experience: [
    'kinh nghiem lam viec',
    'kinh nghiem',
    'work experience',
    'experience',
    'employment history',
    'qua trinh cong tac',
    'professional experience',
  ],
  education: [
    'hoc van',
    'trinh do hoc van',
    'education',
    'qua trinh hoc tap',
    'academic background',
  ],
  skills: ['ky nang', 'skills', 'ky nang chuyen mon', 'technical skills', 'key skills'],
  certificates: ['chung chi', 'certificates', 'certifications', 'chung chi khoa hoc', 'licenses'],
  awards: ['giai thuong', 'awards', 'thanh tich', 'achievements', 'honors'],
  projects: ['du an', 'projects'],
  // Data minimisation: these sections are dropped entirely (TC-075).
  excluded: [
    'so thich',
    'hobbies',
    'so thich hobbies',
    'interests',
    'so thich ca nhan',
    'hoat dong ngoai khoa',
    'tinh trang suc khoe',
    'suc khoe',
    'health',
    'nguoi tham khao',
    'references',
    'thong tin khac',
  ],
};

const HEADING_INDEX = new Map<string, Exclude<Section, 'header'>>();
for (const [section, keys] of Object.entries(HEADINGS) as [Exclude<Section, 'header'>, string[]][])
  for (const k of keys) HEADING_INDEX.set(k, section);

/** A heading line: its folded text, without separators, is a known heading (alone or "a / b"). */
export function headingOf(line: string): Exclude<Section, 'header'> | null {
  const f = fold(line)
    .replace(/[:.]+$/, '')
    .trim();
  if (f === '' || f.length > 60) return null;
  const direct = HEADING_INDEX.get(f);
  if (direct) return direct;
  const parts = f.split(/\s*\/\s*/).filter(Boolean);
  if (parts.length > 1) {
    const found = parts.map((p) => HEADING_INDEX.get(p));
    if (found.includes('excluded')) return 'excluded';
    const first = found.find((s) => s !== undefined);
    if (first && found.every((s) => s === undefined || s === first)) return first;
  }
  return null;
}

/** Lines that must never reach a draft whatever section they are in (NFR-005, TC-075). */
const SENSITIVE =
  /\b(tai khoan ngan hang|so tai khoan|stk|bank account|account number|so so bhxh|bhxh|bao hiem xa hoi|social insurance|so bao hiem|insurance number|cmnd|cccd|can cuoc|chung minh nhan dan|id card|passport|ho chieu|suc khoe|health|thi luc|eyesight|so thich|hobbies)\b/;

export function isSensitive(line: string): boolean {
  return SENSITIVE.test(fold(line));
}

const BULLET = /^\s*(?:[-•*+–·▪►✓]|\d{1,2}[.)])\s+/;

function stripBullet(s: string): string {
  return s.replace(BULLET, '').trim();
}

function toLines(pages: readonly SourcePage[]): Line[] {
  const out: Line[] = [];
  let section: Section = 'header';
  for (const p of pages) {
    let blank = true;
    for (const raw of p.text.normalize('NFC').split(/\r?\n/)) {
      const text = raw.replace(/\s+/g, ' ').trim();
      if (text === '') {
        blank = true;
        continue;
      }
      const h = headingOf(text);
      if (h) {
        section = h;
        blank = true;
        continue;
      }
      if (isSensitive(text)) {
        blank = false;
        continue;
      }
      if (section !== 'excluded')
        out.push({ text, page: p.page, source: p.source, section, paragraphStart: blank });
      blank = false;
    }
  }
  return out;
}

const LABEL = {
  name: /^(?:ho va ten|ho ten|ten|full name|name|candidate name|ung vien)\s*[:-]\s*/,
  phone: /^(?:dien thoai|dt|sdt|so dien thoai|di dong|phone|mobile|tel|telephone|cell)\s*[:-]/,
  email: /^(?:email|e-mail|mail|thu dien tu)\s*[:-]/,
  birth:
    /^(?:ngay sinh|ngay thang nam sinh|sinh ngay|nam sinh|date of birth|dob|birth date|birthday|born)\s*[:-]?/,
  address:
    /^(?:dia chi|dia chi lien he|noi o|cho o hien tai|cho o|address|current address|home address)\s*[:-]/,
};

/** The value after "Label:" in the original text (keeps diacritics and case). */
function afterLabel(text: string): string {
  const i = text.search(/[:-]/);
  return i < 0 ? '' : text.slice(i + 1).trim();
}

// ---------------------------------------------------------------- name

const NAME_STOP = new Set([
  'curriculum vitae',
  'cv',
  'resume',
  'so yeu ly lich',
  'ho so xin viec',
  'don xin viec',
  'thong tin ca nhan',
  'synthetic test data',
]);

/** 2-6 words of letters only, each capitalised (Title Case) or the whole line in capitals. */
export function looksLikeName(s: string): boolean {
  const t = s.trim();
  if (t.length < 4 || t.length > 80 || /[\d@:/|,;()]/.test(t)) return false;
  if (NAME_STOP.has(fold(t))) return false;
  const words = t.split(' ');
  if (words.length < 2 || words.length > 6) return false;
  const allCaps = t === t.toLocaleUpperCase('vi') && t !== t.toLocaleLowerCase('vi');
  return words.every(
    (w) =>
      /^\p{L}+$/u.test(w) &&
      (allCaps ||
        (w[0] === w[0]?.toLocaleUpperCase('vi') &&
          w.slice(1) === w.slice(1).toLocaleLowerCase('vi'))),
  );
}

function findName(lines: readonly Line[]): { value: string; line: Line } | null {
  for (const l of lines) {
    const f = fold(l.text);
    if (LABEL.name.test(f)) {
      const v = afterLabel(l.text);
      if (looksLikeName(v)) return { value: v, line: l };
    }
  }
  // The heading block: before the first body section; inside the sidebar (two-column layouts) a
  // name only counts at the start of a paragraph, so skill lines are not taken for it.
  for (const l of lines) {
    if (['summary', 'experience', 'education', 'projects'].includes(l.section)) break;
    if (l.section === 'certificates' || l.section === 'awards') continue;
    // In a sidebar (contact or skills block) a name starts its own paragraph, so a wrapped
    // address line or a skill is not taken for it.
    if ((l.section === 'skills' || l.section === 'contact') && !l.paragraphStart) continue;
    if (LABEL.address.test(fold(l.text))) continue;
    if (looksLikeName(l.text)) return { value: l.text, line: l };
  }
  return null;
}

// ---------------------------------------------------------------- contacts

const PHONE_CANDIDATE = /(?:\+|\b)(?:84|0)[\d .\-()]{7,18}\d\b/g;
/** A line that holds only phone numbers (one, or several with a separator). */
const PHONE_ONLY_LINE = /^[\d +.\-()/,;|]+$/;
const EMAIL_CANDIDATE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** An address that ends in a common top-level domain: most likely not cut. */
const COMPLETE_EMAIL =
  /@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|vn|net|org|edu|info|io|me|co|sg|jp|kr|au|uk|us|de|fr|test|invalid)$/i;
const EMAIL_FRAGMENT = /^[A-Za-z0-9._%+@-]+$/;

/**
 * Is `next` the rest of the email that `text` ends with? A narrow sidebar cuts an address before
 * its "@", in the domain or in the top-level domain.
 */
function continuesEmail(text: string, next: string, labelled: boolean): boolean {
  if (!EMAIL_FRAGMENT.test(next) || headingOf(next)) return false;
  const tail = text.slice(text.lastIndexOf(' ') + 1);
  if (!tail.includes('@')) {
    // Only a token shaped like a local part is completed by the following "@domain".
    if (!EMAIL_FRAGMENT.test(tail) || !next.includes('@')) return false;
    return next.startsWith('@') ? /[._\d]/.test(tail) || labelled : labelled && /[._]/.test(tail);
  }
  if (COMPLETE_EMAIL.test(tail)) return next.startsWith('.') || /^[a-z]{1,2}$/.test(next);
  return /^[a-z\d.@-]/.test(next);
}

/** A labelled phone value with no complete number at its end: it goes on in the next line. */
function isCutPhone(value: string): boolean {
  const last = value.split(/[,;/|]/).at(-1) ?? '';
  return ![...last.matchAll(PHONE_CANDIDATE)].some((m) => normalizePhoneVN(m[0]).ok);
}

function findContacts(lines: readonly Line[]): {
  contacts: NonNullable<TalentDraft['contacts']>;
  pages: Set<number>;
} {
  const contacts: NonNullable<TalentDraft['contacts']> = [];
  const seen = new Set<string>();
  const pages = new Set<number>();
  const push = (type: 'phone' | 'email', value: string, page: number): void => {
    const k = `${type}:${value}`;
    if (seen.has(k)) return;
    seen.add(k);
    pages.add(page);
    contacts.push({ type, value, isPrimary: !contacts.some((c) => c.type === type) });
  };
  /** Lines already read as part of an earlier line's email: not an address of their own. */
  const emailRead = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] as Line;
    const f = fold(l.text);
    // Emails anywhere outside the dropped sections. In a narrow sidebar an address wraps: an
    // "Email:" label alone on its line, and an address split over lines without spaces.
    const emailLabelled = LABEL.email.test(f);
    let emailText = emailRead.has(i) || (emailLabelled && afterLabel(l.text) === '') ? '' : l.text;
    let j = i;
    if (emailText === '' && !emailRead.has(i) && lines[i + 1])
      emailText = (lines[(j = i + 1)] as Line).text;
    for (let k = 0; k < 3; k++) {
      const next = lines[j + 1];
      if (!next || !continuesEmail(emailText, next.text, emailLabelled)) break;
      emailText += next.text;
      j += 1;
    }
    for (const m of emailText.matchAll(EMAIL_CANDIDATE)) {
      const e = normalizeEmail(m[0]);
      if (!e) continue;
      push('email', e, l.page);
      for (let k = i + 1; k <= j; k++) emailRead.add(k);
    }
    // Phones: on a phone-labelled line anywhere, or any line of the heading/contact block (not in
    // experience text, where figures like years or amounts could look like numbers).
    const labelled = LABEL.phone.test(f);
    if (!labelled && !['header', 'contact'].includes(l.section)) continue;
    if (!labelled && (LABEL.birth.test(f) || LABEL.address.test(f))) continue;
    // As for emails: in a narrow sidebar the number is on the line(s) after its label.
    let phoneText = l.text;
    if (labelled) {
      phoneText = afterLabel(l.text);
      for (let k = i + 1; k <= i + 2 && isCutPhone(phoneText); k++) {
        const next = lines[k]?.text ?? '';
        if (!PHONE_ONLY_LINE.test(next)) break;
        phoneText = `${phoneText} ${next}`.trim();
      }
    }
    for (const m of phoneText.matchAll(PHONE_CANDIDATE)) {
      const digits = m[0].replace(/\D/g, '');
      if (digits.length < 9 || digits.length > 13) continue;
      const r = normalizePhoneVN(m[0]);
      if (r.ok) push('phone', r.value, l.page);
    }
  }
  return { contacts, pages };
}

// ---------------------------------------------------------------- birth date

export function parseBirthDate(
  s: string,
  thisYear: number,
): { birthDate: string; birthDatePrecision: 'day' | 'month' | 'year' } | null {
  const t = s.trim();
  const valid = (y: number) => y >= thisYear - 90 && y <= thisYear - 14;
  const pad = (n: number) => String(n).padStart(2, '0');
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(t);
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (valid(y) && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d)
      return { birthDate: `${y}-${pad(mo)}-${pad(d)}`, birthDatePrecision: 'day' };
    return null;
  }
  m = /^(\d{1,2})[/.-](\d{4})\b/.exec(t);
  if (m) {
    const [mo, y] = [Number(m[1]), Number(m[2])];
    if (valid(y) && mo >= 1 && mo <= 12)
      return { birthDate: `${y}-${pad(mo)}-01`, birthDatePrecision: 'month' };
    return null;
  }
  m = /^(\d{4})\b/.exec(t);
  if (m && valid(Number(m[1]))) return { birthDate: `${m[1]}-01-01`, birthDatePrecision: 'year' };
  return null;
}

/** The birth value may be on the line after its label, or be cut after a separator. */
function birthOf(
  line: Line,
  next: Line | undefined,
  thisYear: number,
): ReturnType<typeof parseBirthDate> {
  const value = afterLabel(line.text) || line.text.replace(/^\D+/, '');
  const whole = parseBirthDate(value, thisYear);
  if (whole) return whole;
  if (!next || !(value === '' || /[/.-]$/.test(value)) || !/^[\d/. -]+$/.test(next.text))
    return null;
  return parseBirthDate(`${value}${next.text}`, thisYear);
}

// ---------------------------------------------------------------- address

const WARD = /^(?:phuong|xa|thi tran|quan|huyen|thi xa|ward|district|commune|town)\b/;

function provinceOf(segment: string, provinces: readonly Province[]): Province | null {
  const s = fold(segment).replace(/^(?:tinh|thanh pho|tp\.?|province|city)\s+/, '');
  if (s === '') return null;
  for (const p of provinces) {
    const name = fold(p.name).replace(/^(?:tinh|thanh pho)\s+/, '');
    if (s === name) return p;
  }
  return null;
}

function findAddress(
  lines: readonly Line[],
  provinces: readonly Province[],
): {
  locationText: string;
  provinceCode: string | null;
  wardDistrictText: string | null;
  line: Line;
} | null {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] as Line;
    if (!LABEL.address.test(fold(l.text))) continue;
    let value = afterLabel(l.text);
    // A wrapped address (narrow sidebar) continues on up to two lines without a label.
    for (let k = 1; k <= 2; k++) {
      const next = lines[i + k];
      if (!next || next.section !== l.section || /[:@]/.test(next.text) || headingOf(next.text))
        break;
      if (!(value.endsWith(',') || next.text.split(' ').length <= 3)) break;
      value = `${value} ${next.text}`;
    }
    value = value.slice(0, 500);
    if (value === '') return null;
    const segments = value
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    let province: Province | null = null;
    for (let k = segments.length - 1; k >= 0 && province === null; k--)
      province = provinceOf(segments[k] as string, provinces);
    const ward = segments.find((x) => WARD.test(fold(x))) ?? null;
    return {
      locationText: value,
      provinceCode: province?.code ?? null,
      wardDistrictText: ward ? ward.slice(0, 300) : null,
      line: l,
    };
  }
  return null;
}

// ---------------------------------------------------------------- sections

// On the original text (dates may end in "Hiện tại", "đến nay", "Present", …).
const MONTH_RANGE =
  /(\d{1,2})[/.-](\d{4})\s*[-–—]\s*(?:(\d{1,2})[/.-](\d{4})|(hiện tại|hiện nay|đến nay|hien tai|hien nay|den nay|nay|present|now|current))/iu;
const YEAR_RANGE =
  /((?:19|20)\d{2})\s*[-–—]\s*(?:((?:19|20)\d{2})|(hiện tại|hiện nay|đến nay|hien tai|hien nay|den nay|nay|present|now|current))/iu;
const COMPANY_HINT =
  /\b(cong ty|cty|tnhh|co phan|tap doan|ngan hang|bank|co\.?|ltd|jsc|group|corp|corporation|inc|company|llc|plc|tong cong ty|chi nhanh)\b/;

const pad2 = (n: string) => n.padStart(2, '0');

function splitPair(s: string): [string, string] | null {
  const m = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(s);
  return m ? [(m[1] as string).trim(), (m[2] as string).trim()] : null;
}

/**
 * The head line of an entry, joined with its wrapped rest when a short line without a date, pair or
 * label sits between a "a - b" line and the line with its dates.
 */
function entryHead(own: readonly Line[], i: number, dates: RegExp): { text: string; used: number } {
  const head = (own[i] as Line).text;
  const rest = own[i + 1]?.text;
  const wrapped =
    rest !== undefined &&
    !dates.test(head) &&
    dates.test(own[i + 2]?.text ?? '') &&
    splitPair(head) !== null &&
    splitPair(rest) === null &&
    !BULLET.test(rest) &&
    !/[\d:@]/.test(rest) &&
    rest.split(' ').length <= 6;
  return wrapped ? { text: `${head} ${rest}`, used: 2 } : { text: head, used: 1 };
}

function experiences(lines: readonly Line[]): NonNullable<TalentDraft['experiences']> {
  const own = lines.filter((l) => l.section === 'experience');
  const out: NonNullable<TalentDraft['experiences']> = [];
  for (let i = 0; i < own.length; i++) {
    const head = own[i] as Line;
    if (BULLET.test(head.text)) continue;
    const { text, used } = entryHead(own, i, MONTH_RANGE);
    const pair = splitPair(text.replace(MONTH_RANGE, '').replace(/[()]/g, '').trim());
    const dateLine = MONTH_RANGE.test(head.text) ? head : own[i + used];
    const range = dateLine ? MONTH_RANGE.exec(dateLine.text) : null;
    if (!pair || !range) continue;
    let [title, company] = pair;
    if (COMPANY_HINT.test(fold(title)) && !COMPANY_HINT.test(fold(company)))
      [title, company] = [company, title];
    const bullets: string[] = [];
    for (let j = i + (dateLine === head ? 1 : used + 1); j < own.length; j++) {
      const b = own[j] as Line;
      if (!BULLET.test(b.text)) break;
      bullets.push(stripBullet(b.text).slice(0, 1000));
    }
    const current = range[5] !== undefined;
    out.push({
      company: company.slice(0, 200),
      title: title.slice(0, 200),
      startMonth: `${range[2]}-${pad2(range[1] as string)}`,
      endMonth: current ? null : `${range[4]}-${pad2(range[3] as string)}`,
      datePrecision: 'month',
      isCurrent: current,
      bullets: bullets.slice(0, 50),
    });
  }
  return out.slice(0, 50);
}

const LEVELS: [RegExp, NonNullable<NonNullable<TalentDraft['educations']>[number]['level']>][] = [
  [/\b(thac si|tien si|master|mba|phd|doctor|sau dai hoc|cao hoc)\b/, 'SAU_DAI_HOC'],
  [/\b(dai hoc|university|bachelor|cu nhan|ky su)\b/, 'DAI_HOC'],
  [/\b(cao dang|college)\b/, 'CAO_DANG'],
  [/\b(trung cap|vocational)\b/, 'TRUNG_CAP'],
  [/\b(thpt|trung hoc pho thong|high school)\b/, 'THPT'],
  [/\b(thcs|trung hoc co so)\b/, 'THCS'],
];

function educations(lines: readonly Line[]): NonNullable<TalentDraft['educations']> {
  const own = lines.filter((l) => l.section === 'education');
  const out: NonNullable<TalentDraft['educations']> = [];
  for (const [i, head] of own.entries()) {
    if (BULLET.test(head.text)) continue;
    const { text } = entryHead(own, i, YEAR_RANGE);
    const rest = text.replace(YEAR_RANGE, '').replace(/[()]/g, '').trim();
    const pair = splitPair(rest);
    if (!pair) continue; // a date line or free text
    const [school, major] = pair;
    const level = LEVELS.find(([re]) => re.test(fold(school)))?.[1];
    out.push({
      ...(level ? { level } : {}),
      school: school.slice(0, 200),
      major: major.slice(0, 200),
      // Years only: the month is not invented (the contract wants YYYY-MM); TA can add it.
      startMonth: null,
      endMonth: null,
    });
  }
  return out.slice(0, 20);
}

function listItems(lines: readonly Line[], section: Section, skip: ReadonlySet<Line>): string[] {
  const out: string[] = [];
  for (const l of lines.filter((x) => x.section === section && !skip.has(x))) {
    const t = stripBullet(l.text);
    if (t === '' || fold(t) === 'synthetic test data') continue;
    for (const part of section === 'skills' ? t.split(/\s*[,;]\s*/) : [t])
      if (part !== '') out.push(part);
  }
  return out;
}

function yearOf(s: string): number | null {
  const m = /\b(19[5-9]\d|20\d{2})\b/.exec(s);
  return m ? Number(m[1]) : null;
}

function pagesOf(ls: readonly Line[]): string {
  const ps = [...new Set(ls.map((l) => l.page))].sort((a, b) => a - b);
  const src = ls.some((l) => l.source === 'ocr') ? ':ocr' : '';
  return ps.length === 0
    ? ''
    : `page ${ps.length === 1 ? ps[0] : `${ps[0]}-${ps[ps.length - 1]}`}${src}`;
}

export interface RulesOutput {
  draft: TalentDraft;
  provenance: Provenance;
}

/** BE-031 rules over the pages read. `today` fixes the plausible birth years (injected clock). */
export function applyRules(
  pages: readonly SourcePage[],
  provinces: readonly Province[],
  today: Date,
): RulesOutput {
  const lines = toLines(pages);
  const draft: TalentDraft = {};
  const provenance: Provenance = {};
  const name = findName(lines);
  draft.fullName = name ? name.value.normalize('NFC').slice(0, 200) : null;
  if (name) provenance.fullName = pagesOf([name.line]);

  const { contacts, pages: contactPages } = findContacts(lines);
  draft.contacts = contacts.slice(0, 20);
  if (contacts.length > 0)
    provenance.contacts = `page ${[...contactPages].sort((a, b) => a - b).join(',')}`;

  for (const [i, l] of lines.entries()) {
    if (!LABEL.birth.test(fold(l.text))) continue;
    const b = birthOf(l, lines[i + 1], today.getUTCFullYear());
    if (b) {
      draft.birthDate = b.birthDate;
      draft.birthDatePrecision = b.birthDatePrecision;
      provenance.birthDate = pagesOf([l]);
      break;
    }
  }

  const addr = findAddress(lines, provinces);
  if (addr) {
    draft.locationText = addr.locationText;
    draft.provinceCode = addr.provinceCode;
    draft.wardDistrictText = addr.wardDistrictText;
    provenance.locationText = pagesOf([addr.line]);
    if (addr.provinceCode) provenance.provinceCode = pagesOf([addr.line]);
  }

  const summary = lines
    .filter((l) => l.section === 'summary')
    .map((l) => l.text)
    .join(' ');
  if (summary !== '') {
    draft.summary = summary.slice(0, 5000);
    provenance.summary = pagesOf(lines.filter((l) => l.section === 'summary'));
  }

  draft.experiences = experiences(lines);
  draft.educations = educations(lines);
  const used = new Set<Line>(name ? [name.line] : []);
  draft.skills = listItems(lines, 'skills', used)
    .slice(0, 200)
    .map((rawText) => ({ rawText: rawText.slice(0, 200) }));
  draft.items = [
    ...listItems(lines, 'certificates', used).map((n) => ({
      kind: 'certificate' as const,
      name: n.slice(0, 300),
      year: yearOf(n),
    })),
    ...listItems(lines, 'awards', used).map((n) => ({
      kind: 'award' as const,
      name: n.slice(0, 300),
      year: yearOf(n),
    })),
  ].slice(0, 100);
  for (const [field, section] of [
    ['experiences', 'experience'],
    ['educations', 'education'],
    ['skills', 'skills'],
    ['items', 'certificates'],
  ] as const) {
    const ls = lines.filter(
      (l) => l.section === section || (field === 'items' && l.section === 'awards'),
    );
    if (ls.length > 0 && (draft[field]?.length ?? 0) > 0) provenance[field] = pagesOf(ls);
  }
  return { draft, provenance };
}
