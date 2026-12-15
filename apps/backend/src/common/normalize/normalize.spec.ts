// T-023 unit tests: TC-029 (phones, table-driven, TEST_PLAN §7.4) and TC-030 (email, Unicode),
// plus the TS half of the ADR-0014 golden file (the SQL half is search-key-parity.int-spec.ts).
// All numbers and names are synthetic.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LEGACY_MOBILE_PREFIXES,
  normalizeEmail,
  normalizePhoneVN,
  phoneMatchKey,
  searchKey,
  toNFC,
} from './normalize.js';

const E164 = '+84901234567';

describe('normalizePhoneVN (BE-011 AC1, TC-029)', () => {
  it.each([
    '0901 234 567',
    '901234567',
    '+84901234567',
    '0901.234.567',
    "'0901234567",
    '84901234567',
    '+84 (0) 901 234 567',
    '+84 901-234-567',
    '0084 901 234 567',
    '840901234567',
    ' 0901\u00a0234\u00a0567 ',
    "'901234567",
  ])('%j -> +84901234567', (input) => {
    expect(normalizePhoneVN(input)).toEqual({
      ok: true,
      kind: 'mobile',
      value: E164,
      matchKey: E164,
    });
  });

  it('accepts a numeric spreadsheet cell whose leading 0 was lost', () => {
    expect(normalizePhoneVN(901234567)).toMatchObject({ ok: true, value: E164 });
  });

  it('BE-011 AC1: the three forms of the acceptance criterion give the same value', () => {
    const keys = ['0901 234 567', '901234567', '+84901234567'].map(phoneMatchKey);
    expect(new Set(keys)).toEqual(new Set([E164]));
  });

  it('keeps a 9-digit number that starts with 84 as the 084 prefix', () => {
    expect(phoneMatchKey('840001234')).toBe('+84840001234');
    expect(phoneMatchKey('0840001234')).toBe('+84840001234');
  });
});

describe('2018 legacy 11-digit prefixes (BE-011 AC2, TEST_PLAN §7.4)', () => {
  // The full table from TEST_PLAN §7.4, written out here as the fixture (not derived from the code).
  const TABLE: [string, string][] = [
    ['0162', '032'],
    ['0163', '033'],
    ['0164', '034'],
    ['0165', '035'],
    ['0166', '036'],
    ['0167', '037'],
    ['0168', '038'],
    ['0169', '039'],
    ['0120', '070'],
    ['0121', '079'],
    ['0122', '077'],
    ['0126', '076'],
    ['0128', '078'],
    ['0123', '083'],
    ['0124', '084'],
    ['0125', '085'],
    ['0127', '081'],
    ['0129', '082'],
    ['0186', '056'],
    ['0188', '058'],
    ['0199', '059'],
  ];

  it('the code table is exactly the §7.4 table', () => {
    expect(LEGACY_MOBILE_PREFIXES).toEqual(
      Object.fromEntries(TABLE.map(([o, n]) => [o.slice(1), n.slice(1)])),
    );
  });

  it.each(TABLE)('%s xxx xxxx -> +84 %s xxx xxxx (all input forms)', (oldP, newP) => {
    const rest = '0002345';
    const expected = `+84${newP.slice(1)}${rest}`;
    for (const input of [
      `${oldP}${rest}`,
      `${oldP} ${rest.slice(0, 3)} ${rest.slice(3)}`,
      `${oldP.slice(1)}${rest}`, // lost leading 0
      `+84${oldP.slice(1)}${rest}`,
      `84${oldP.slice(1)}${rest}`,
    ]) {
      expect([input, phoneMatchKey(input)]).toEqual([input, expected]);
    }
  });

  it('BE-011 AC2 example: 0162xxxxxxx -> +8432xxxxxxx', () => {
    expect(phoneMatchKey('01620001234')).toBe('+84320001234');
  });

  it('an 11-digit number with a prefix outside the table is not valid', () => {
    expect(normalizePhoneVN('01300001234')).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('landline and foreign numbers (default: kept as entered, never matched)', () => {
  it.each(['024 3825 1234', '028.3822.1234', '+84 24 3825 1234', '02438251234'])(
    'landline %j is kept as entered with no match key',
    (input) => {
      expect(normalizePhoneVN(input)).toEqual({
        ok: true,
        kind: 'landline',
        value: input.trim(),
        matchKey: null,
      });
    },
  );

  it.each(['+1 202 555 0100', '+65 6123 4567', '0044 20 7946 0000'])(
    'foreign %j is kept as entered with no match key',
    (input) => {
      expect(normalizePhoneVN(input)).toEqual({
        ok: true,
        kind: 'foreign',
        value: input,
        matchKey: null,
      });
    },
  );
});

describe('invalid input: "no valid phone", never an exception (TC-029)', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    [null, 'empty'],
    [undefined, 'empty'],
    ['0901 234', 'invalid'], // too short
    ['0901 234 567 89', 'invalid'], // too long
    ['09O1234567', 'invalid'], // letter O
    ['abc', 'invalid'],
    ['000000000', 'invalid'],
    ['0000000000', 'invalid'],
    ['0101234567', 'invalid'], // 01 + 8 digits: no such mobile range
    ['+', 'invalid'],
    ['+84', 'invalid'],
    ['0901234567 ext 12', 'invalid'],
    ['9'.repeat(65), 'invalid'],
    [-901234567, 'invalid'],
    [1.5, 'invalid'],
  ] as [string | number | null | undefined, string][])('%j -> %s', (input, reason) => {
    expect(normalizePhoneVN(input)).toEqual({ ok: false, reason });
    expect(phoneMatchKey(input)).toBeNull();
  });
});

describe('normalizeEmail and toNFC (BE-011, TC-030)', () => {
  it('trims and lower-cases emails', () => {
    expect(normalizeEmail('  Nguyen.Van.A.1@Example.TEST ')).toBe('nguyen.van.a.1@example.test');
    expect(normalizeEmail('TRAN.B+cv@EXAMPLE.test')).toBe('tran.b+cv@example.test');
  });

  it.each(['', '   ', 'not-an-email', 'a@b', '@example.test', 'a b@example.test', null])(
    '%j is not an email',
    (input) => expect(normalizeEmail(input)).toBeNull(),
  );

  it('BE-011 AC3: NFD Nguyễn becomes NFC (byte compare); Đ/đ are unchanged', () => {
    const nfd = 'Nguye\u0302\u0303n';
    expect(nfd).not.toBe('Nguyễn');
    const out = toNFC(nfd);
    expect(Buffer.from(out, 'utf8')).toEqual(Buffer.from('Nguy\u1ec5n', 'utf8'));
    for (const s of ['Đức', 'ĐỨC', 'Đỗ Thị Hồng']) {
      expect(toNFC(s.normalize('NFD'))).toBe(s.normalize('NFC'));
      expect(toNFC(s)).toContain(s.startsWith('Đ') ? 'Đ' : 'đ');
    }
  });

  it('property: toNFC is idempotent and output is NFC for mixed-form names', () => {
    const parts = ['Nguyễn', 'Văn', 'Đức', 'Thảo', 'Quỳnh', 'Ánh', 'Hữu', 'Đặng', 'Ượng'];
    for (let i = 0; i < 200; i++) {
      const name = [0, 1, 2]
        .map((k) => {
          const p = parts[(i * 7 + k * 3) % parts.length] as string;
          return (i + k) % 2 === 0 ? p.normalize('NFD') : p;
        })
        .join(' ');
      const once = toNFC(name);
      expect(once).toBe(name.normalize('NFC'));
      expect(toNFC(once)).toBe(once);
    }
  });
});

interface Golden {
  cases: { input: string; key: string }[];
}
const golden = JSON.parse(
  readFileSync(join(process.cwd(), 'src/common/normalize/search-key.golden.json'), 'utf8'),
) as Golden;

describe('searchKey (ADR-0014, BE-013 AC1 TS side)', () => {
  it('BE-013 AC1: "nguyen van a" matches Nguyễn Văn A and "duc" matches Đức', () => {
    expect(searchKey('Nguyễn Văn A')).toBe('nguyen van a');
    expect(searchKey('Đức')).toBe('duc');
    expect(searchKey('nguyen van a')).toBe('nguyen van a');
  });

  it.each(golden.cases.map((c) => [c.input, c.key]))('golden: %j -> %j', (input, key) => {
    expect(searchKey(input)).toBe(key);
  });

  it('is idempotent', () => {
    for (const c of golden.cases) expect(searchKey(searchKey(c.input))).toBe(c.key);
  });
});
