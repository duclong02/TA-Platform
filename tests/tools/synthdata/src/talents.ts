import { Rng } from './rng.ts';
import * as D from './data.ts';
import { asciiSlug, mixedForm, nfd, stripDiacritics } from './text.ts';
import { phoneForms, syntheticPhone, type SyntheticPhone } from './phones.ts';
import { REFERENCE_DATE } from './constants.ts';

export type Gender = 'm' | 'f';
export type Precision = 'day' | 'month' | 'year';

export interface NameForms {
  nfc: string;
  nfd: string;
  mixed: string;
  upper: string;
  noDiacritics: string;
  /** Double spaces and leading/trailing space (input trimming tests). */
  spaced: string;
}
export interface Experience {
  company: string;
  titleVi: string;
  titleEn: string;
  from: string;
  to: string | null;
  bulletsVi: string[];
  bulletsEn: string[];
}
export interface Education {
  school: string;
  majorVi: string;
  majorEn: string;
  from: number;
  to: number;
}
export interface HistoryEntry {
  field: string;
  oldValue: string | null;
  newValue: string | null;
  at: string;
}
export interface Canary {
  nameToken: string;
  phone: string;
  sentence: string;
}

export interface Talent {
  index: number;
  id: string;
  gender: Gender;
  family: string;
  middle: string;
  given: string;
  fullName: string; // NFC
  nameForms: NameForms;
  hasD: boolean;
  birth: { iso: string; precision: Precision };
  phones: SyntheticPhone[];
  phoneForms: string[][];
  emails: string[];
  emailInputs: string[];
  address: string;
  province: string;
  oldFormAddress: boolean;
  experiences: Experience[];
  educations: Education[];
  skills: string[];
  items: Array<{ kind: 'certificate' | 'award'; text: string }>;
  applications: Array<{ position: string; appliedAt: string }>;
  consent: { status: 'granted' | 'pending'; at: string };
  history: HistoryEntry[];
  reviewStatus: 'checked' | 'unchecked';
  updatedAt: string;
  summary: string;
  hostile: string | null;
  canary: Canary;
  /** Names the deliberate collision this record takes part in, if any. */
  collision: null | 'same-name' | 'diacritics-only' | 'shared-phone' | 'shared-email';
}

export interface TalentOptions {
  seed: number;
  canaryInName?: boolean;
}

const isoDay = (daysBack: number): string => {
  const d = new Date(`${REFERENCE_DATE}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysBack);
  return d.toISOString().slice(0, 10);
};

function normKey(full: string): string {
  return stripDiacritics(full).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Names with Đ are in the lists on purpose but drawn less often, so the share of talents with Đ stays near 15-20%. */
function pickLowD(rng: Rng, list: readonly string[]): string {
  return rng.weighted(list.map((n) => [n, /Đ/.test(n) ? 0.12 : 1] as const));
}

function pickName(
  rng: Rng,
  index: number,
): { gender: Gender; family: string; middle: string; given: string } {
  for (let attempt = 0; attempt < 20; attempt++) {
    const gender: Gender = rng.chance(0.5) ? 'm' : 'f';
    let family = rng.weighted(D.FAMILY_NAMES);
    let middle = pickLowD(rng, gender === 'm' ? D.MIDDLE_MALE : D.MIDDLE_FEMALE);
    let given = pickLowD(rng, gender === 'm' ? D.GIVEN_MALE : D.GIVEN_FEMALE);
    // TEST_PLAN 7.3: at least 15% of talents contain Đ/đ. Natural share is below that, so top up deterministically.
    if (index % 8 === 0 && !/[Đđ]/.test(`${family}${middle}${given}`)) {
      const withD = (gender === 'm' ? D.GIVEN_MALE : D.GIVEN_FEMALE).filter((g) => /Đ/.test(g));
      const pickMode = rng.int(0, 2);
      if (pickMode === 0) family = rng.pick(['Đặng', 'Đỗ', 'Đinh', 'Đào', 'Đoàn', 'Đàm', 'Đậu']);
      else if (pickMode === 1) middle = rng.pick(['Đức', 'Đình', 'Đăng']);
      else given = rng.pick(withD);
    }
    const full = `${family} ${middle} ${given}`;
    if (!D.DENY_LIST_PUBLIC_FIGURES.includes(normKey(full)))
      return { gender, family, middle, given };
  }
  return { gender: 'm', family: 'Nguyễn', middle: 'Văn', given: 'Mẫu' };
}

function nameForms(full: string): NameForms {
  return {
    nfc: full.normalize('NFC'),
    nfd: nfd(full),
    mixed: mixedForm(full),
    upper: full.normalize('NFC').toLocaleUpperCase('vi'),
    noDiacritics: stripDiacritics(full),
    spaced: `  ${full.replace(/ /g, '  ')} `,
  };
}

function fmtDate(iso: string, precision: Precision, style: number): string {
  const [y, m, d] = iso.split('-') as [string, string, string];
  if (precision === 'year') return y;
  if (precision === 'month') return `${m}/${y}`;
  const styles = [`${d}/${m}/${y}`, `${Number(d)}/${Number(m)}/${y}`, `${d}-${m}-${y}`];
  return styles[style % styles.length] as string;
}
export { fmtDate };

/** Everything about talent `index` depends only on (seed, index) except for deliberate collisions, which look at neighbours. */
export function makeTalent(opts: TalentOptions, index: number): Talent {
  const rng = Rng.for(opts.seed, 'talent', index);
  let name = pickName(rng, index);
  let collision: Talent['collision'] = null;

  // Deliberate collisions (TEST_PLAN 7.3): same name pair ~5%, diacritics-only difference, shared phone/email.
  if (index > 0 && index % 20 === 7) {
    const prev = pickName(Rng.for(opts.seed, 'talent', index - 1), index - 1);
    name = { ...prev, gender: name.gender };
    collision = 'same-name';
  } else if (index > 0 && index % 300 === 5) {
    const prev = pickName(Rng.for(opts.seed, 'talent', index - 1), index - 1);
    const stripped = stripDiacritics(`${prev.family} ${prev.middle} ${prev.given}`).split(' ');
    name = {
      gender: prev.gender,
      family: stripped[0] as string,
      middle: stripped[1] as string,
      given: stripped[2] as string,
    };
    collision = 'diacritics-only';
  }
  const full = `${name.family} ${name.middle} ${name.given}`.normalize('NFC');
  const hasD = /[Đđ]/.test(full);

  const precision = rng.weighted<Precision>([
    ['day', 70],
    ['month', 15],
    ['year', 15],
  ]);
  const birthYear = rng.int(1965, 1999);
  const birthIso = `${birthYear}-${String(rng.int(1, 12)).padStart(2, '0')}-${String(rng.int(1, 28)).padStart(2, '0')}`;

  const phoneCount = rng.int(1, 2);
  const phones: SyntheticPhone[] = [];
  for (let k = 0; k < phoneCount; k++) phones.push(syntheticPhone(index * 2 + k, rng, true));
  if (index > 0 && index % 500 === 11) {
    // shares the first phone with the previous talent (TC-034, TC-079, TC-080)
    phones[0] = syntheticPhone(
      (index - 1) * 2,
      Rng.for(opts.seed, 'talent', index - 1, 'legacy'),
      false,
    );
    collision = 'shared-phone';
  }
  const canaryPhone = syntheticPhone(index * 2, Rng.for(opts.seed, 'canary'), false).e164;

  const slug = asciiSlug(full);
  const emailCount = rng.int(0, 2);
  const emails: string[] = [];
  const emailInputs: string[] = [];
  for (let k = 0; k < emailCount; k++) {
    const domain = rng.pick(['example.test', 'example.test', 'example.com', 'mail.invalid']);
    const e = `${slug}.${index}${k === 0 ? '' : 'b'}@${domain}`;
    emails.push(e);
    emailInputs.push(rng.chance(0.15) ? ` ${e.replace(/^./, (c) => c.toUpperCase())} ` : e);
  }
  if (index % 700 === 12 || index % 700 === 13) {
    // two neighbours share one e-mail address (TC-034, TC-079, TC-080)
    const shared = `shared.${index - (index % 700 === 13 ? 1 : 0)}@example.test`;
    if (emails.length === 0) {
      emails.push(shared);
      emailInputs.push(shared);
    } else {
      emails[0] = shared;
      emailInputs[0] = shared;
    }
    if (index % 700 === 13) collision = 'shared-email';
  }

  const oldForm = rng.chance(0.2);
  const province = oldForm ? rng.pick(D.OLD_PROVINCES) : rng.pick(D.PROVINCES);
  const address = `${rng.int(1, 300)} ${rng.pick(D.STREETS)} ${rng.int(1, 40)}, ${rng.pick(D.WARDS)}, ${province}`;

  const experiences: Experience[] = [];
  let year = rng.int(2008, 2016);
  const expCount = rng.int(0, 6);
  for (let k = 0; k < expCount; k++) {
    const t = rng.int(0, D.TITLES_VI.length - 1);
    const from = `${String(rng.int(1, 12)).padStart(2, '0')}/${year}`;
    year += rng.int(1, 3);
    const open = k === expCount - 1 && rng.chance(0.4);
    experiences.push({
      company: rng.pick(D.COMPANIES),
      titleVi: D.TITLES_VI[t] as string,
      titleEn: D.TITLES_EN[t] as string,
      from,
      to: open ? null : `${String(rng.int(1, 12)).padStart(2, '0')}/${year}`,
      bulletsVi: rng.shuffle(D.BULLETS_VI).slice(0, rng.int(1, 3)),
      bulletsEn: rng.shuffle(D.BULLETS_EN).slice(0, rng.int(1, 3)),
    });
  }
  const educations: Education[] = [];
  const eduCount = rng.int(1, 3);
  let ey = birthYear + 18;
  for (let k = 0; k < eduCount; k++) {
    const m = rng.int(0, D.MAJORS_VI.length - 1);
    educations.push({
      school: rng.pick(D.SCHOOLS),
      majorVi: D.MAJORS_VI[m] as string,
      majorEn: D.MAJORS_EN[m] as string,
      from: ey,
      to: ey + rng.int(2, 4),
    });
    ey += 4;
  }
  const skills = rng.shuffle(D.SKILLS).slice(0, rng.int(0, 12));
  const items = Array.from({ length: rng.int(0, 3) }, () =>
    rng.chance(0.6)
      ? { kind: 'certificate' as const, text: rng.pick(D.CERTS) }
      : { kind: 'award' as const, text: rng.pick(D.AWARDS) },
  );
  const applications = Array.from({ length: rng.int(1, 3) }, () => ({
    position: rng.pick(D.POSITIONS),
    appliedAt: isoDay(rng.int(0, 1460)),
  }));
  const updatedAt = `${isoDay(rng.int(0, 1460))}T${String(rng.int(0, 23)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:00Z`;
  const history: HistoryEntry[] = Array.from({ length: rng.int(0, 10) }, () => ({
    field: rng.pick(['phone', 'email', 'address', 'skills', 'review_status', 'position']),
    oldValue: rng.chance(0.2) ? null : `old-${rng.hex(4)}`,
    newValue: `new-${rng.hex(4)}`,
    at: `${isoDay(rng.int(0, 1460))}T08:00:00Z`,
  }));

  const nameToken = `Xq${index.toString(36)}z${Rng.for(opts.seed, 'canary-token', index).hex(3)}`;
  const sentence = `Canary sentence ${Rng.for(opts.seed, 'canary-sentence', index).hex(10)} for synthetic talent ${index}.`;
  const hostile = rng.chance(0.03) ? rng.pick(D.HOSTILE_TEXT) : null;
  const summary = `${rng.pick(['Có kinh nghiệm làm việc tại nhiều môi trường.', 'Experienced in several work settings.', 'Mong muốn phát triển lâu dài 🙂'])} ${sentence}`;

  return {
    index,
    id: Rng.for(opts.seed, 'talent-id', index).uuid(),
    gender: name.gender,
    family: name.family,
    middle: name.middle,
    given: name.given,
    fullName: full,
    nameForms: nameForms(opts.canaryInName ? `${full} ${nameToken}` : full),
    hasD,
    birth: { iso: birthIso, precision },
    phones,
    phoneForms: phones.map(phoneForms),
    emails,
    emailInputs,
    address,
    province,
    oldFormAddress: oldForm,
    experiences,
    educations,
    skills,
    items,
    applications,
    consent: { status: rng.chance(0.9) ? 'granted' : 'pending', at: isoDay(rng.int(0, 1460)) },
    history,
    reviewStatus: rng.chance(0.8) ? 'checked' : 'unchecked',
    updatedAt,
    summary,
    hostile,
    canary: { nameToken, phone: canaryPhone, sentence },
    collision,
  };
}

// ---- SQL COPY / JSON output -------------------------------------------------------------------

const esc = (v: unknown): string => {
  if (v === null || v === undefined) return '\\N';
  return String(v)
    .replace(/\\/g, '\\\\')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
};
const row = (cols: unknown[]): string => cols.map(esc).join('\t') + '\n';

const TABLES: Array<[string, string[]]> = [
  [
    'talents',
    [
      'id',
      'family_name',
      'middle_name',
      'given_name',
      'full_name',
      'birth_date',
      'birth_precision',
      'address',
      'province',
      'review_status',
      'summary',
      'updated_at',
      'canary_token',
    ],
  ],
  ['talent_contacts', ['talent_id', 'kind', 'value', 'normalized_value']],
  ['talent_experiences', ['talent_id', 'seq', 'company', 'title', 'date_from', 'date_to']],
  ['talent_educations', ['talent_id', 'seq', 'school', 'major', 'year_from', 'year_to']],
  ['talent_skills', ['talent_id', 'skill']],
  ['talent_items', ['talent_id', 'kind', 'text']],
  ['consents', ['talent_id', 'status', 'given_at']],
  ['applications', ['talent_id', 'position', 'applied_at']],
  ['talent_history', ['talent_id', 'field', 'old_value', 'new_value', 'changed_at']],
];

export function talentRows(t: Talent): Record<string, string[]> {
  const r: Record<string, string[]> = Object.fromEntries(TABLES.map(([n]) => [n, []]));
  const push = (table: string, cols: unknown[]): void =>
    void (r[table] as string[]).push(row(cols));
  push('talents', [
    t.id,
    t.family,
    t.middle,
    t.given,
    t.fullName,
    t.birth.iso,
    t.birth.precision,
    t.address,
    t.province,
    t.reviewStatus,
    t.hostile ?? t.summary,
    t.updatedAt,
    t.canary.nameToken,
  ]);
  t.phones.forEach((p) => push('talent_contacts', [t.id, 'phone', p.national, p.e164]));
  t.emails.forEach((e) => push('talent_contacts', [t.id, 'email', e, e.toLowerCase()]));
  t.experiences.forEach((e, i) =>
    push('talent_experiences', [t.id, i, e.company, e.titleVi, e.from, e.to]),
  );
  t.educations.forEach((e, i) =>
    push('talent_educations', [t.id, i, e.school, e.majorVi, e.from, e.to]),
  );
  t.skills.forEach((s) => push('talent_skills', [t.id, s]));
  t.items.forEach((s) => push('talent_items', [t.id, s.kind, s.text]));
  push('consents', [t.id, t.consent.status, t.consent.at]);
  t.applications.forEach((a) => push('applications', [t.id, a.position, a.appliedAt]));
  t.history.forEach((h) => push('talent_history', [t.id, h.field, h.oldValue, h.newValue, h.at]));
  return r;
}

export function* talentsSql(opts: TalentOptions, count: number): Generator<string> {
  yield '-- SYNTHETIC TEST DATA. Generated by @tahub/synthdata; never contains real people.\n';
  yield `-- seed=${opts.seed} count=${count}\nSET client_encoding = 'UTF8';\n`;
  const buffers: Record<string, string[]> = Object.fromEntries(TABLES.map(([n]) => [n, []]));
  for (let i = 0; i < count; i++) {
    const rows = talentRows(makeTalent(opts, i));
    for (const [n, lines] of Object.entries(rows)) (buffers[n] as string[]).push(...lines);
  }
  for (const [name, cols] of TABLES) {
    yield `COPY ${name} (${cols.join(', ')}) FROM stdin;\n`;
    yield (buffers[name] as string[]).join('');
    yield '\\.\n\n';
  }
}

export function talentToApiJson(t: Talent): Record<string, unknown> {
  return {
    id: t.id,
    fullName: t.fullName,
    birthDate: t.birth.iso,
    birthPrecision: t.birth.precision,
    contacts: [
      ...t.phones.map((p) => ({ kind: 'phone', value: p.national, normalizedValue: p.e164 })),
      ...t.emails.map((e) => ({ kind: 'email', value: e })),
    ],
    address: t.address,
    province: t.province,
    experiences: t.experiences,
    educations: t.educations,
    skills: t.skills,
    items: t.items,
    applications: t.applications,
    consent: t.consent,
    history: t.history,
    reviewStatus: t.reviewStatus,
    updatedAt: t.updatedAt,
    summary: t.summary,
    canary: t.canary,
    marker: 'SYNTHETIC TEST DATA',
  };
}
