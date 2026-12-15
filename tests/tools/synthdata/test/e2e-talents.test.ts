// T-021: the E2E talent set (search fixtures of BE-013 AC1 / ADR-0014) is deterministic, unique
// per tag, synthetic only, and keeps the search keys out of the filler talents.
import { describe, expect, it } from 'vitest';
import { SEARCH_QUERIES, makeE2eTalents, searchKey } from '../src/e2e-talents.ts';
import { SYNTHETIC_SUBSCRIBER } from '../src/phones.ts';

describe('makeE2eTalents', () => {
  const set = makeE2eTalents(20261213, 'desktop-chrome-w0-abc');

  it('is deterministic for the same seed and tag, and differs by tag', () => {
    expect(makeE2eTalents(20261213, 'desktop-chrome-w0-abc')).toEqual(set);
    const other = makeE2eTalents(20261213, 'mobile-chrome-w1-abc');
    expect(other.nguyenVanA.email).not.toBe(set.nguyenVanA.email);
    expect(other.nguyenVanA.phone.e164).not.toBe(set.nguyenVanA.phone.e164);
  });

  it('has 30 talents with the BE-013 AC1 search fixtures', () => {
    expect(set.all).toHaveLength(30);
    expect(searchKey(set.nguyenVanA.fullName)).toContain(SEARCH_QUERIES.nguyenVanA);
    expect(searchKey(set.duc.fullName)).toContain(SEARCH_QUERIES.duc);
    expect(set.duc.fullName).toContain('Đức');
  });

  it('keeps both search keys out of the decoys and the filler', () => {
    for (const t of [...set.decoys, ...set.filler]) {
      expect(searchKey(t.fullName)).not.toContain(SEARCH_QUERIES.duc);
      expect(searchKey(t.fullName)).not.toContain(SEARCH_QUERIES.nguyenVanA);
    }
  });

  it('uses only synthetic phones and example.test e-mails, unique within the set', () => {
    const emails = new Set(set.all.map((t) => t.email));
    expect(emails.size).toBe(set.all.length);
    for (const t of set.all) {
      expect(t.email).toMatch(/@example\.test$/);
      expect(t.phone.national.slice(-7)).toMatch(SYNTHETIC_SUBSCRIBER);
      expect(t.phoneForms.length).toBeGreaterThan(3);
    }
  });

  it('normalises like the backend search key (NFC/NFD, đ, case, spaces)', () => {
    expect(searchKey('  NGUYỄN  Văn A ')).toBe('nguyen van a');
    expect(searchKey('Nguyễn'.normalize('NFD'))).toBe('nguyen');
    expect(searchKey('Đặng Thị Đào')).toBe('dang thi dao');
  });
});
