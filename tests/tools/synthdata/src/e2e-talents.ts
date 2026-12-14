// Synthetic talents for the M1.2 E2E specs (T-021, TEST_PLAN §7.3): request bodies in the shape of
// the contract's `TalentInput` (contracts/openapi.yaml), so a spec can create them with
// `createTalent`. Seeded and deterministic per (seed, tag); the tag (project, worker, run) keeps
// e-mail addresses unique when several workers share one database.
//
// Search fixtures of BE-013 AC1 / ADR-0014: `nguyen van a` finds `Nguyễn Văn A`, `duc` finds `Đức`.
// Decoys share letters but not the searched key; the filler talents never contain either key, so
// "every result matches" can be checked even with other workers' rows in the same database.
// Phones have the synthetic subscriber shape (`000dddd`, TC-120); e-mails are `@example.test`.
import * as D from './data.ts';
import { Rng, hashSeed } from './rng.ts';
import { phoneForms, syntheticPhone, type SyntheticPhone } from './phones.ts';
import { stripDiacritics } from './text.ts';

export const SEARCH_QUERIES = { nguyenVanA: 'nguyen van a', duc: 'duc' } as const;

/** The same key the backend searches on (ADR-0014): NFC, lower case, no marks, đ -> d, one space. */
export function searchKey(s: string): string {
  return stripDiacritics(s.normalize('NFC')).toLowerCase().replace(/\s+/g, ' ').trim();
}

export interface E2eContact {
  type: 'phone' | 'email';
  value: string;
  isPrimary: boolean;
}

/** Contract `TalentInput` (subset the specs fill). */
export interface E2eTalentInput {
  fullName: string;
  headline: string;
  summary: string;
  selfIntroduction: string;
  contacts: E2eContact[];
  experiences: { company: string; title: string; startMonth: string; endMonth: string | null }[];
  educations: {
    level: 'DAI_HOC';
    school: string;
    major: string;
    startMonth: string;
    endMonth: string;
  }[];
  skills: { rawText: string }[];
  items: { kind: 'certificate' | 'award'; name: string; year: number }[];
}

export interface E2eTalent {
  key: string;
  fullName: string;
  phone: SyntheticPhone;
  /** The phone as people type it (spaces, dots, +84, ...): for duplicate checks (TC-039). */
  phoneForms: string[];
  email: string;
  input: E2eTalentInput;
}

export interface E2eTalentSet {
  tag: string;
  nguyenVanA: E2eTalent;
  duc: E2eTalent;
  decoys: E2eTalent[];
  filler: E2eTalent[];
  all: E2eTalent[];
}

function slug(s: string): string {
  return searchKey(s)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function talent(seed: number, tag: string, key: string, fullName: string): E2eTalent {
  const rng = Rng.for(seed, 'e2e-talent', tag, key);
  // Spread over all prefix blocks: ordinals collide only by chance (then the seeding keeps both).
  const phone = syntheticPhone(hashSeed(`${seed}|${tag}|${key}`) % 100_000, rng, false);
  const email = `${slug(key)}-${slug(tag)}@example.test`;
  const year = rng.int(2015, 2022);
  const input: E2eTalentInput = {
    fullName,
    headline: `${rng.pick(D.TITLES_VI)} (mẫu)`,
    summary: 'Hồ sơ mẫu cho kiểm thử tự động. SYNTHETIC TEST DATA',
    selfIntroduction: 'Giới thiệu bản thân (mẫu).',
    contacts: [
      { type: 'phone', value: phone.national, isPrimary: true },
      { type: 'email', value: email, isPrimary: true },
    ],
    experiences: [
      {
        company: rng.pick(D.COMPANIES),
        title: rng.pick(D.TITLES_VI),
        startMonth: `${year}-0${rng.int(1, 9)}`,
        endMonth: null,
      },
    ],
    educations: [
      {
        level: 'DAI_HOC',
        school: rng.pick(D.SCHOOLS),
        major: rng.pick(D.MAJORS_VI),
        startMonth: `${year - 4}-09`,
        endMonth: `${year}-06`,
      },
    ],
    skills: rng
      .shuffle(D.SKILLS)
      .slice(0, 3)
      .map((rawText) => ({ rawText })),
    items: [{ kind: 'certificate', name: rng.pick(D.CERTS), year }],
  };
  return { key, fullName, phone, phoneForms: phoneForms(phone), email, input };
}

function fillerName(rng: Rng): string {
  for (;;) {
    const male = rng.chance(0.5);
    const name = [
      rng.weighted(D.FAMILY_NAMES),
      rng.pick(male ? D.MIDDLE_MALE : D.MIDDLE_FEMALE),
      rng.pick(male ? D.GIVEN_MALE : D.GIVEN_FEMALE),
    ].join(' ');
    const k = searchKey(name);
    if (!k.includes(SEARCH_QUERIES.duc) && !k.includes(SEARCH_QUERIES.nguyenVanA)) return name;
  }
}

/** 4 fixed search talents + `fillerCount` others (TC-037: "Given 30 seeded talents"). */
export function makeE2eTalents(seed: number, tag: string, fillerCount = 26): E2eTalentSet {
  const nguyenVanA = talent(seed, tag, 'nguyen-van-a', 'Nguyễn Văn A');
  const duc = talent(seed, tag, 'le-minh-duc', 'Lê Minh Đức');
  const decoys = [
    talent(seed, tag, 'nguyen-van-binh', 'Nguyễn Văn Bình'),
    talent(seed, tag, 'duong-thi-hoa', 'Dương Thị Hoa'),
  ];
  const rng = Rng.for(seed, 'e2e-filler', tag);
  const filler = Array.from({ length: fillerCount }, (_, i) =>
    talent(seed, tag, `filler-${i}`, fillerName(rng)),
  );
  return { tag, nguyenVanA, duc, decoys, filler, all: [nguyenVanA, duc, ...decoys, ...filler] };
}
