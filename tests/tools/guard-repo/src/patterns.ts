// Personal-data patterns of TC-120. Shared with the synthdata unit tests (a generated value must never match).

export type FindingKind = 'phone' | 'email' | 'national-id';

export interface Finding {
  kind: FindingKind;
  line: number;
  /** Masked: the guard never prints the value it found. */
  masked: string;
}

const MOBILE_NOW = /^0(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9\d)\d{7}$/;
const MOBILE_LEGACY = /^01(?:2\d|6[2-9]|86|88|99)\d{7}$/;

/** Synthetic shape (see synthdata): the 7 subscriber digits start with 000. Safe anywhere. */
const SYNTHETIC_SUBSCRIBER = /000\d{4}$/;

const PHONE_CANDIDATE = /(?<![\w+])(?:\+\s?84|84|0)[\d ().-]{8,17}\d(?!\d)/g;
const EMAIL_CANDIDATE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const NATIONAL_ID_12 = /(?<!\d)0(?:0[1-9]|[1-8]\d|9[0-6])\d{9}(?!\d)/g;
const NATIONAL_ID_KEYWORD = /(?:CCCD|CMND|CMT|căn cước|chứng minh)[^\n]{0,30}?(?<!\d)\d{9}(?!\d)/gi;

export const SAFE_EMAIL_DOMAINS = ['example.test', 'example.com'];

export function normaliseVnPhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('840')) d = d.slice(2);
  else if (d.startsWith('84')) d = '0' + d.slice(2);
  return d;
}

/** True for a real-looking Vietnamese mobile number that is not in the synthetic shape. */
export function isRealLookingPhone(raw: string): boolean {
  const n = normaliseVnPhone(raw);
  if (n === null) return false;
  if (!(MOBILE_NOW.test(n) || MOBILE_LEGACY.test(n))) return false;
  return !SYNTHETIC_SUBSCRIBER.test(n);
}

export function isSafeEmail(email: string): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  return (
    SAFE_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`)) ||
    domain.endsWith('.invalid') ||
    domain === 'invalid'
  );
}

const mask = (s: string): string =>
  s.length <= 4
    ? '*'.repeat(s.length)
    : `${s.slice(0, 2)}${'*'.repeat(s.length - 4)}${s.slice(-2)}`;

export function scanText(
  text: string,
  opts: { allowedEmails?: ReadonlySet<string>; allowedPhones?: ReadonlySet<string> } = {},
): Finding[] {
  const out: Finding[] = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const m of line.matchAll(PHONE_CANDIDATE)) {
      const norm = normaliseVnPhone(m[0]);
      if (isRealLookingPhone(m[0]) && !(norm && opts.allowedPhones?.has(norm)))
        out.push({ kind: 'phone', line: i + 1, masked: mask(m[0].replace(/\D/g, '')) });
    }
    for (const m of line.matchAll(EMAIL_CANDIDATE)) {
      if (!isSafeEmail(m[0]) && !opts.allowedEmails?.has(m[0].toLowerCase()))
        out.push({
          kind: 'email',
          line: i + 1,
          masked: mask(m[0].split('@')[0] as string) + '@' + m[0].split('@')[1],
        });
    }
    for (const re of [NATIONAL_ID_12, NATIONAL_ID_KEYWORD]) {
      for (const m of line.matchAll(re))
        out.push({ kind: 'national-id', line: i + 1, masked: mask(m[0].replace(/\D/g, '')) });
    }
  });
  return out;
}
