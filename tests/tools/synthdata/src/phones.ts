import { Rng } from './rng.ts';

/** Legacy 11-digit prefix (after the leading 0) -> current 2-digit prefix (2018 conversion, TEST_PLAN 7.4). */
export const LEGACY_PREFIX_MAP: Readonly<Record<string, string>> = {
  '162': '32',
  '163': '33',
  '164': '34',
  '165': '35',
  '166': '36',
  '167': '37',
  '168': '38',
  '169': '39',
  '120': '70',
  '121': '79',
  '122': '77',
  '126': '76',
  '128': '78',
  '123': '83',
  '124': '84',
  '125': '85',
  '127': '81',
  '129': '82',
  '186': '56',
  '188': '58',
  '199': '59',
};
const CURRENT_PREFIXES = [
  '32',
  '33',
  '34',
  '35',
  '36',
  '37',
  '38',
  '39',
  '56',
  '58',
  '59',
  '70',
  '76',
  '77',
  '78',
  '79',
  '81',
  '82',
  '83',
  '84',
  '85',
  '86',
  '88',
  '89',
  '90',
  '91',
  '92',
  '93',
  '94',
  '96',
  '97',
  '98',
  '99',
];

/**
 * Synthetic shape (the "allowlisted synthetic shape" of TC-120): the 7 subscriber digits are
 * `000` + 4 digits. Real subscriber blocks are not issued with a 000 start in practice, and the
 * repository guard treats this shape as safe anywhere.
 */
export const SYNTHETIC_SUBSCRIBER = /^000\d{4}$/;

export interface PhoneCase {
  /** What a human or Sheet would type. */
  input: string;
  /** Expected E.164 or null when no valid phone must be found. */
  e164: string | null;
  note: string;
}

export interface SyntheticPhone {
  /** Canonical national number, 10 digits (or 11 for legacy prefixes). */
  national: string;
  e164: string;
  legacy: boolean;
}

function subscriber(n: number): string {
  return '000' + String(n % 10000).padStart(4, '0');
}

/** Unique per `ordinal` across the whole dataset (the prefix cycles after 10,000). */
export function syntheticPhone(ordinal: number, rng: Rng, allowLegacy = false): SyntheticPhone {
  const sub = subscriber(ordinal);
  const block = Math.floor(ordinal / 10000);
  const prefix = CURRENT_PREFIXES[block % CURRENT_PREFIXES.length] as string;
  // Legacy spelling of the very same number keeps the E.164 unique per ordinal.
  const legacyKey = Object.keys(LEGACY_PREFIX_MAP).find((k) => LEGACY_PREFIX_MAP[k] === prefix);
  if (allowLegacy && legacyKey && rng.chance(0.08)) {
    return { national: `0${legacyKey}${sub}`, e164: `+84${prefix}${sub}`, legacy: true };
  }
  return { national: `0${prefix}${sub}`, e164: `+84${prefix}${sub}`, legacy: false };
}

/** The "same number in several forms" family of TEST_PLAN 7.4 for a current-format number. */
export function phoneForms(p: SyntheticPhone): string[] {
  const n = p.national; // 0PPSSSSSSS
  const body = n.slice(1);
  if (p.legacy) {
    return [n, `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}`, `+84${body}`];
  }
  return [
    `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}`,
    `${n.slice(0, 4)}.${n.slice(4, 7)}.${n.slice(7)}`,
    `'${n}`,
    body, // lost leading 0 (number cell)
    `84${body}`,
    `+84${body}`,
    `+84 (0) ${body.slice(0, 2)} ${body.slice(2, 5)} ${body.slice(5)}`,
  ];
}

/** Full normalisation fixture table (TC-029, TC-030). */
export function phoneNormalisationCases(): PhoneCase[] {
  const base = syntheticPhone(1234, new Rng('phone-cases'));
  const out: PhoneCase[] = phoneForms(base).map((input) => ({
    input,
    e164: base.e164,
    note: 'same number, other form',
  }));
  for (const [legacy, now] of Object.entries(LEGACY_PREFIX_MAP)) {
    const sub = subscriber(4321);
    out.push({
      input: `0${legacy}${sub}`,
      e164: `+84${now}${sub}`,
      note: `legacy prefix 0${legacy} -> 0${now}`,
    });
  }
  out.push(
    { input: '12345', e164: null, note: 'too short' },
    { input: '0901234567890123', e164: null, note: 'too long' },
    { input: 'abc-def-ghij', e164: null, note: 'letters' },
    { input: '000000000', e164: null, note: 'all zeros' },
    { input: '', e164: null, note: 'empty' },
    {
      input: `024 3${subscriber(1).slice(0, 3)} ${subscriber(1).slice(3)}`,
      e164: null,
      note: 'landline (kept or rejected per open point 11.2)',
    },
    {
      input: `+1 202 ${subscriber(7).slice(0, 3)} ${subscriber(7).slice(3)}`,
      e164: null,
      note: 'foreign (kept or rejected per open point 11.2)',
    },
  );
  return out;
}
