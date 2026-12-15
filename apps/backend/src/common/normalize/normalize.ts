// T-023 normalisers (BE-011 AC1-AC3, BE-013 TS side of ADR-0014). Pure functions, no I/O.
// Used by talent writes, the duplicate check and search (T-024/T-025) and later by the parser.
//
// Phones (BE-011): Vietnamese mobile numbers become E.164 (+84 + 9 digits) after removing
// spaces/dots/dashes/brackets and a leading `'`, restoring a lost leading 0, accepting 84 / +84 /
// 0084 / "+84 (0)", and converting the 2018 legacy 11-digit prefixes (LEGACY_MOBILE_PREFIXES).
// Default (Agent 5, TEST_PLAN §7.4 open point, CTO to confirm): Vietnamese landlines and foreign
// numbers are kept as entered (trimmed, NFC), are not normalised and are never used for duplicate
// matching (`matchKey` null). Everything else is "no valid phone"; nothing here throws.

/**
 * 2018 conversion of the 11-digit mobile prefixes to 10 digits (Ministry of Information and
 * Communications plan, applied 15 Sep - 15 Nov 2018), as listed in TEST_PLAN §7.4. Key: the old
 * prefix without the leading 0; value: the new prefix without the leading 0.
 */
export const LEGACY_MOBILE_PREFIXES: Readonly<Record<string, string>> = Object.freeze({
  // Viettel 0162..0169 -> 032..039
  '162': '32',
  '163': '33',
  '164': '34',
  '165': '35',
  '166': '36',
  '167': '37',
  '168': '38',
  '169': '39',
  // MobiFone
  '120': '70',
  '121': '79',
  '122': '77',
  '126': '76',
  '128': '78',
  // VinaPhone
  '123': '83',
  '124': '84',
  '125': '85',
  '127': '81',
  '129': '82',
  // Vietnamobile
  '186': '56',
  '188': '58',
  // Gmobile
  '199': '59',
});

/** First digit of a current (10-digit, 0-prefixed) Vietnamese mobile number after the 0. */
const MOBILE_FIRST_DIGITS = new Set(['3', '5', '7', '8', '9']);

export type PhoneKind = 'mobile' | 'landline' | 'foreign';

export type PhoneResult =
  | {
      ok: true;
      kind: PhoneKind;
      /** What is stored: E.164 for a mobile number, the trimmed input otherwise. */
      value: string;
      /** Duplicate-matching and search key: the E.164 mobile number, or null (never matched). */
      matchKey: string | null;
    }
  | { ok: false; reason: 'empty' | 'invalid' };

const MAX_INPUT = 64;
/** Characters people and spreadsheets put inside a phone number. Anything else is invalid. */
const SEPARATORS = /[\s.\-()/\u00a0\u2007\u202f]/g;

/**
 * BE-011 phone normalisation. Accepts a string, or a number from a spreadsheet cell (whose
 * leading 0 is lost).
 */
export function normalizePhoneVN(input: string | number | null | undefined): PhoneResult {
  if (input === null || input === undefined) return { ok: false, reason: 'empty' };
  let raw: string;
  if (typeof input === 'number') {
    if (!Number.isSafeInteger(input) || input <= 0) return { ok: false, reason: 'invalid' };
    raw = String(input);
  } else {
    raw = input.normalize('NFC').trim();
  }
  if (raw === '') return { ok: false, reason: 'empty' };
  if (raw.length > MAX_INPUT) return { ok: false, reason: 'invalid' };

  // A leading apostrophe is how spreadsheets force text; it is not part of the number.
  const asEntered = raw.replace(/^['\u2019]+/, '').trim();
  let compact = asEntered.replace(SEPARATORS, '');
  let international = false;
  if (compact.startsWith('+')) {
    international = true;
    compact = compact.slice(1);
  } else if (compact.startsWith('00')) {
    international = true;
    compact = compact.slice(2);
  }
  if (!/^\d+$/.test(compact)) return { ok: false, reason: 'invalid' };

  let national: string;
  if (international) {
    if (!compact.startsWith('84')) {
      // Foreign number (country codes start with 1-9; E.164 allows 15 digits in all): kept as
      // entered, never matched.
      if (!/^[1-9]\d{7,14}$/.test(compact)) return { ok: false, reason: 'invalid' };
      return { ok: true, kind: 'foreign', value: asEntered, matchKey: null };
    }
    national = stripTrunkZero(compact.slice(2));
  } else if (compact.startsWith('0')) {
    national = compact.slice(1);
  } else if (compact.startsWith('84') && (compact.length === 11 || compact.length === 12)) {
    // 84 + 9-digit number, 84 + legacy 10-digit number, or 84 + 0 + 9 digits.
    national = stripTrunkZero(compact.slice(2));
  } else {
    // Lost leading 0 (a number cell): the digits are the national number.
    national = compact;
  }
  return classifyNational(national, asEntered);
}

/** "+84 (0) 90..." and "840901..." carry the domestic trunk 0 after the country code. */
const stripTrunkZero = (n: string): string => (n.startsWith('0') ? n.slice(1) : n);

function classifyNational(national: string, asEntered: string): PhoneResult {
  if (national.length === 10 && national.startsWith('1')) {
    const converted = LEGACY_MOBILE_PREFIXES[national.slice(0, 3)];
    if (converted === undefined) return { ok: false, reason: 'invalid' };
    return mobile(converted + national.slice(3));
  }
  if (national.length === 9 && MOBILE_FIRST_DIGITS.has(national[0] as string)) {
    return mobile(national);
  }
  // Fixed lines since 2017: 0 + 2x(x) area code, 10 national digits in all, starting with 2.
  if (national.length === 10 && national.startsWith('2')) {
    return { ok: true, kind: 'landline', value: asEntered, matchKey: null };
  }
  return { ok: false, reason: 'invalid' };
}

function mobile(national9: string): PhoneResult {
  const e164 = `+84${national9}`;
  return { ok: true, kind: 'mobile', value: e164, matchKey: e164 };
}

/** The E.164 key used to find a talent by phone (search, duplicates), or null. */
export function phoneMatchKey(input: string | number | null | undefined): string | null {
  const r = normalizePhoneVN(input);
  return r.ok ? r.matchKey : null;
}

const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;

/** BE-011: trimmed and lower-cased; null when it is not an email address. */
export function normalizeEmail(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const e = input.normalize('NFC').trim().toLowerCase();
  if (e === '' || e.length > 254 || !EMAIL.test(e)) return null;
  return e;
}

/** BE-011 AC3: every stored text is Unicode NFC. */
export function toNFC(input: string): string {
  return input.normalize('NFC');
}

/**
 * Letters that have no Unicode decomposition but that PostgreSQL's unaccent.rules maps (checked
 * by the parity test). `đ` is the one that matters for Vietnamese (ADR-0014, BE-013 AC1).
 */
const UNACCENT_EXTRA: Readonly<Record<string, string>> = {
  đ: 'd',
  ð: 'd',
  ø: 'o',
  ł: 'l',
  ħ: 'h',
  ŧ: 't',
  ı: 'i',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
};
const EXTRA_RE = new RegExp(`[${Object.keys(UNACCENT_EXTRA).join('')}]`, 'gu');

/**
 * ADR-0014 search key, the TS twin of the stored column `lower(f_unaccent(full_name))`:
 * NFC -> lower case -> strip combining marks -> đ to d. `searchKey('Nguyễn Văn Đức')` is
 * `'nguyen van duc'`. Whitespace is left as it is (the column does the same).
 */
export function searchKey(input: string): string {
  return input
    .normalize('NFC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(EXTRA_RE, (ch) => UNACCENT_EXTRA[ch] as string)
    .normalize('NFC');
}
