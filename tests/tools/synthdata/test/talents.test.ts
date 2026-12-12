import { describe, expect, it } from 'vitest';
import { makeTalent, talentsSql, talentToApiJson } from '../src/talents.ts';
import { FAMILY_NAMES, GIVEN_FEMALE, GIVEN_MALE } from '../src/data.ts';
import { nfc, nfd, stripDiacritics } from '../src/text.ts';
import { LEGACY_PREFIX_MAP, phoneNormalisationCases, syntheticPhone } from '../src/phones.ts';
import { Rng } from '../src/rng.ts';
import { makeUsers } from '../src/users.ts';
import { isRealLookingPhone, isSafeEmail, scanText } from '../../guard-repo/src/patterns.ts';

const SEED = 20201211;
const N = 20000;

describe('determinism (TEST_PLAN 7.1 rule 2)', () => {
  it('same seed gives byte-identical SQL, a different seed does not', () => {
    const a = [...talentsSql({ seed: 7 }, 300)].join('');
    const b = [...talentsSql({ seed: 7 }, 300)].join('');
    const c = [...talentsSql({ seed: 8 }, 300)].join('');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
  it('talent i depends only on (seed, i): a 10,000 subset is the first 10,000 rows', () => {
    for (const i of [0, 1, 17, 9999]) {
      expect(JSON.stringify(makeTalent({ seed: SEED }, i))).toBe(
        JSON.stringify(makeTalent({ seed: SEED }, i)),
      );
    }
    const small = [...talentsSql({ seed: SEED }, 5)].join('');
    const big = [...talentsSql({ seed: SEED }, 50)].join('');
    const firstTalentRow = (s: string): string =>
      s.split('\n').find((l) => l.startsWith(makeTalent({ seed: SEED }, 0).id)) as string;
    expect(firstTalentRow(small)).toBe(firstTalentRow(big));
  });
  it('Rng streams are stable', () => {
    const r = new Rng('x');
    expect([r.int(0, 99), r.int(0, 99), r.int(0, 99)]).toEqual([
      ...[new Rng('x')].flatMap((q) => [q.int(0, 99), q.int(0, 99), q.int(0, 99)]),
    ]);
  });
});

describe('names (TEST_PLAN 7.3)', () => {
  const talents = Array.from({ length: N }, (_, i) => makeTalent({ seed: SEED }, i));

  it('curated lists are large enough', () => {
    expect(FAMILY_NAMES.length).toBeGreaterThanOrEqual(40);
    expect(new Set([...GIVEN_MALE, ...GIVEN_FEMALE]).size).toBeGreaterThanOrEqual(80);
  });
  it('at least 15% of talents contain Đ or đ', () => {
    const share = talents.filter((t) => /[Đđ]/.test(t.fullName)).length / N;
    expect(share).toBeGreaterThanOrEqual(0.15);
    expect(share).toBeLessThan(0.25);
  });
  it('Nguyễn dominates so that a search for "nguyen" returns many rows', () => {
    expect(talents.filter((t) => t.family === 'Nguyễn').length / N).toBeGreaterThan(0.3);
  });
  it('produces NFC, NFD, mixed, upper, no-diacritics and spaced forms', () => {
    const t =
      talents.find((x) => /[ễệ]/.test(x.fullName) && x.hasD) ?? talents.find((x) => x.hasD)!;
    expect(t.nameForms.nfc).toBe(nfc(t.nameForms.nfc));
    expect(t.nameForms.nfd).toBe(nfd(t.nameForms.nfc));
    expect(nfc(t.nameForms.mixed)).toBe(t.nameForms.nfc);
    expect(t.nameForms.upper).toBe(t.nameForms.upper.toLocaleUpperCase('vi'));
    expect(t.nameForms.noDiacritics).toBe(stripDiacritics(t.fullName));
    expect(t.nameForms.spaced).toMatch(/^ {2}.* $/);
    expect(t.nameForms.spaced).toContain('  ');
  });
  it('NFD of Đ/đ is unchanged (no decomposition) while other accented letters change', () => {
    expect(nfd('Đ')).toBe('Đ');
    expect(nfd('đ')).toBe('đ');
    expect(nfd('Ấ')).not.toBe('Ấ');
    expect(stripDiacritics('Đặng Đức')).toBe('Dang Duc');
  });
  it('most NFD forms really differ from NFC (the NFD set is not a no-op)', () => {
    const differing = talents
      .slice(0, 500)
      .filter((t) => t.nameForms.nfd !== t.nameForms.nfc).length;
    expect(differing).toBeGreaterThan(300);
  });
  it('plants the deliberate collisions', () => {
    const kinds = new Set(talents.map((t) => t.collision));
    expect(kinds).toEqual(
      new Set([null, 'same-name', 'diacritics-only', 'shared-phone', 'shared-email']),
    );
    const t = talents.find((x) => x.collision === 'same-name')!;
    expect(talents[t.index - 1]!.fullName).toBe(t.fullName);
    const d = talents.find((x) => x.collision === 'diacritics-only')!;
    expect(stripDiacritics(talents[d.index - 1]!.fullName)).toBe(d.fullName);
    const sp = talents.find((x) => x.collision === 'shared-phone')!;
    expect(sp.phones[0]!.e164).toBe(talents[sp.index - 1]!.phones[0]!.e164);
    const se = talents.find((x) => x.collision === 'shared-email')!;
    expect(talents[se.index - 1]!.emails).toContain(se.emails[0]);
  });
  it('about 5% share a name with someone else', () => {
    const counts = new Map<string, number>();
    for (const t of talents) counts.set(t.fullName, (counts.get(t.fullName) ?? 0) + 1);
    const dup = talents.filter((t) => (counts.get(t.fullName) ?? 0) > 1).length / N;
    expect(dup).toBeGreaterThan(0.04);
  });
  it('never generates a public-figure name', () => {
    const bad = new Set(['nguyen phu trong', 'to lam', 'ho chi minh', 'tran dai quang']);
    expect(talents.some((t) => bad.has(stripDiacritics(t.fullName).toLowerCase()))).toBe(false);
  });
  it('every talent has unique canaries and the marker is in the API JSON', () => {
    expect(new Set(talents.map((t) => t.canary.nameToken)).size).toBe(N);
    expect(new Set(talents.map((t) => t.canary.sentence)).size).toBe(N);
    expect(talentToApiJson(talents[3]!)['marker']).toBe('SYNTHETIC TEST DATA');
  });
  it('shape of the 20,000 set follows 7.5', () => {
    const t = talents;
    expect(t.every((x) => x.phones.length >= 1 && x.phones.length <= 2)).toBe(true);
    expect(t.every((x) => x.emails.length <= 2 + 1)).toBe(true);
    expect(
      t.every(
        (x) => x.experiences.length <= 6 && x.educations.length >= 1 && x.educations.length <= 3,
      ),
    ).toBe(true);
    expect(
      t.every((x) => x.skills.length <= 12 && x.items.length <= 3 && x.history.length <= 10),
    ).toBe(true);
    expect(t.every((x) => x.applications.length >= 1 && x.applications.length <= 3)).toBe(true);
    const checked = t.filter((x) => x.reviewStatus === 'checked').length / N;
    expect(checked).toBeGreaterThan(0.77);
    expect(checked).toBeLessThan(0.83);
    expect(new Set(t.map((x) => x.id)).size).toBe(N);
  });
  it('SQL COPY output is well-formed and terminated', () => {
    const sql = [...talentsSql({ seed: 1 }, 50)].join('');
    expect(sql).toContain('SYNTHETIC TEST DATA');
    expect((sql.match(/^COPY /gm) ?? []).length).toBe(9);
    expect((sql.match(/^\\\.$/gm) ?? []).length).toBe(9);
  });

  describe('phones, emails and the real-data patterns of TC-120', () => {
    it('phones are unique per ordinal and carry the synthetic shape', () => {
      const e164 = new Set<string>();
      for (let i = 0; i < N * 2; i++) e164.add(syntheticPhone(i, new Rng(i), true).e164);
      expect(e164.size).toBe(N * 2);
    });
    it('legacy 11-digit prefixes and number-cell forms are present', () => {
      expect(talents.some((t) => t.phones.some((p) => p.legacy && p.national.length === 11))).toBe(
        true,
      );
      expect(
        talents.some((t) => t.phoneForms.some((fs) => fs.some((f) => f.startsWith("'")))),
      ).toBe(true);
      expect(
        talents.some((t) => t.phoneForms.some((fs) => fs.some((f) => /^[1-9]\d{8}$/.test(f)))),
      ).toBe(true);
    });
    it('normalisation cases cover every legacy prefix of 7.4', () => {
      const cases = phoneNormalisationCases();
      for (const [legacy, now] of Object.entries(LEGACY_PREFIX_MAP)) {
        expect(
          cases.some((c) => c.input.startsWith(`0${legacy}`) && c.e164?.startsWith(`+84${now}`)),
        ).toBe(true);
      }
      expect(cases.filter((c) => c.e164 === null).length).toBeGreaterThanOrEqual(5);
    });
    it('no generated phone or email matches the real-data patterns (talents, forms, SQL, JSON)', () => {
      for (const t of talents.slice(0, 5000)) {
        for (const p of t.phones) expect(isRealLookingPhone(p.national)).toBe(false);
        for (const fs of t.phoneForms)
          for (const f of fs) expect(isRealLookingPhone(f)).toBe(false);
        for (const e of t.emails) expect(isSafeEmail(e)).toBe(true);
      }
      for (const c of phoneNormalisationCases()) expect(isRealLookingPhone(c.input)).toBe(false);
      const sql = [...talentsSql({ seed: SEED }, 300)].join('');
      expect(scanText(sql)).toEqual([]);
      expect(scanText(JSON.stringify(talents.slice(0, 300).map(talentToApiJson)))).toEqual([]);
    });
  });
});

describe('users', () => {
  it('has admin, recruiter, invited and deactivated users on example.test', () => {
    const u = makeUsers(1);
    expect(new Set(u.map((x) => x.status))).toEqual(new Set(['active', 'invited', 'deactivated']));
    expect(new Set(u.map((x) => x.role))).toEqual(new Set(['admin', 'recruiter']));
    expect(u.every((x) => x.email.endsWith('@example.test'))).toBe(true);
    expect(JSON.stringify(makeUsers(1))).toBe(JSON.stringify(u));
  });
});
