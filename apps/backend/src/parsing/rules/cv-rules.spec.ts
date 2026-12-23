// T-038 rules on hand-written synthetic CV text (no tools): TC-057 (fields, two-column sidebar not
// interleaved, NFC), TC-065 (outcome reasons), TC-075 (hobbies, bank and insurance lines never
// extracted). All names, numbers and addresses are synthetic.
import { contentReasons } from '../rules-parser.js';
import {
  applyRules,
  fold,
  headingOf,
  looksLikeName,
  parseBirthDate,
  type SourcePage,
} from './cv-rules.js';

const PROVINCES = [
  { code: '01', name: 'Thành phố Hà Nội' },
  { code: '14', name: 'Tỉnh Sơn La' },
  { code: '79', name: 'Thành phố Hồ Chí Minh' },
];
const TODAY = new Date('2026-12-16T00:00:00Z');
const page = (text: string, n = 1, source: 'text' | 'ocr' = 'text'): SourcePage => ({
  page: n,
  text,
  source,
});

const SINGLE = `Nguyễn Thị Thử
Điện thoại: 0162 000 0004
Phone: +84 (0) 90 000 0001
Email: Nguyen.Thi.Thu@Example.TEST
Địa chỉ: 12 Ngõ Mẫu 3, Phường Ví Dụ, Sơn La
Ngày sinh: 07/1990

GIỚI THIỆU BẢN THÂN
Có kinh nghiệm tuyển dụng. SYNTHETIC TEST DATA

KINH NGHIỆM LÀM VIỆC
Chuyên viên tuyển dụng - Công ty TNHH Mẫu Alpha
03/2015 - 12/2018
- Quản lý hồ sơ ứng viên.
- Báo cáo 30% nhanh hơn, 2.000.000 đồng chi phí.
Sample Retail Ltd. - Trưởng nhóm
01/2019 - Hiện tại
- Đào tạo nhân viên mới.

HỌC VẤN
Đại học Ví Dụ Quốc gia - Quản trị kinh doanh
2008 - 2012

KỸ NĂNG
- Excel, SQL
- Giao tiếp

CHỨNG CHỈ
- Chứng chỉ IELTS 2019 (mẫu)

GIẢI THƯỞNG
- Nhân viên xuất sắc (mẫu)

SỞ THÍCH / HOBBIES
Sở thích: đọc sách, du lịch.
Số tài khoản ngân hàng: 000000000000 (mẫu); Số sổ BHXH: 0000000000 (mẫu).
`;

describe('applyRules (TC-057)', () => {
  const { draft, provenance } = applyRules([page(SINGLE)], PROVINCES, TODAY);

  it('finds the name, normalised phones (legacy prefix converted) and lower-cased emails', () => {
    expect(draft.fullName).toBe('Nguyễn Thị Thử');
    expect(draft.contacts).toEqual([
      { type: 'phone', value: '+84320000004', isPrimary: true },
      { type: 'phone', value: '+84900000001', isPrimary: false },
      { type: 'email', value: 'nguyen.thi.thu@example.test', isPrimary: true },
    ]);
  });

  it('birth date with precision (month → 1st day), address with province hint and ward', () => {
    expect(draft).toMatchObject({
      birthDate: '1990-07-01',
      birthDatePrecision: 'month',
      locationText: '12 Ngõ Mẫu 3, Phường Ví Dụ, Sơn La',
      provinceCode: '14',
      wardDistrictText: 'Phường Ví Dụ',
    });
  });

  it('sections: experience (title/company either order, current job), education, skills, items', () => {
    expect(draft.experiences).toEqual([
      {
        company: 'Công ty TNHH Mẫu Alpha',
        title: 'Chuyên viên tuyển dụng',
        startMonth: '2015-03',
        endMonth: '2018-12',
        datePrecision: 'month',
        isCurrent: false,
        bullets: ['Quản lý hồ sơ ứng viên.', 'Báo cáo 30% nhanh hơn, 2.000.000 đồng chi phí.'],
      },
      {
        company: 'Sample Retail Ltd.',
        title: 'Trưởng nhóm',
        startMonth: '2019-01',
        endMonth: null,
        datePrecision: 'month',
        isCurrent: true,
        bullets: ['Đào tạo nhân viên mới.'],
      },
    ]);
    expect(draft.educations).toEqual([
      {
        level: 'DAI_HOC',
        school: 'Đại học Ví Dụ Quốc gia',
        major: 'Quản trị kinh doanh',
        startMonth: null,
        endMonth: null,
      },
    ]);
    expect(draft.skills?.map((s) => s.rawText)).toEqual(['Excel', 'SQL', 'Giao tiếp']);
    expect(draft.items).toEqual([
      { kind: 'certificate', name: 'Chứng chỉ IELTS 2019 (mẫu)', year: 2019 },
      { kind: 'award', name: 'Nhân viên xuất sắc (mẫu)', year: null },
    ]);
    expect(draft.summary).toContain('Có kinh nghiệm tuyển dụng.');
  });

  it('TC-075: hobbies, bank and insurance lines are nowhere in the draft or its provenance', () => {
    const all = JSON.stringify({ draft, provenance });
    for (const s of [
      'Sở thích',
      'đọc sách',
      'du lịch',
      'ngân hàng',
      'BHXH',
      '000000000000',
      'HOBBIES',
    ])
      expect(all).not.toContain(s);
  });

  it('provenance names pages, never content', () => {
    expect(provenance).toMatchObject({
      fullName: 'page 1',
      contacts: 'page 1',
      birthDate: 'page 1',
    });
    expect(JSON.stringify(provenance)).not.toMatch(/Nguyễn|0162|example/);
  });
});

describe('two-column sidebar (TC-057)', () => {
  // pdftotext reading order: the sidebar block first, then the name and the main column.
  const TWO = `LIÊN HỆ
Điện thoại: +84 320 000 002
Email:
vu.phuc.hau.1@exampl
e.com
Địa chỉ: 159 Đường Số 29, Xã Mẫu,
Hà Nội
Ngày sinh: 15/5/1977

SKILLS
Communication
Photoshop

Vũ Phúc Hậu
WORK EXPERIENCE
Operations Lead - Example Digital Co.
02/2014 - 01/2016
- Trained new staff and tracked results.
`;
  const { draft } = applyRules([page(TWO)], PROVINCES, TODAY);

  it('the name after the sidebar is found; a wrapped address and a wrapped email are joined', () => {
    expect(draft.fullName).toBe('Vũ Phúc Hậu');
    expect(draft.contacts?.map((c) => c.value)).toEqual([
      '+84320000002',
      'vu.phuc.hau.1@example.com',
    ]);
    expect(draft.provinceCode).toBe('01');
    expect(draft).toMatchObject({ birthDate: '1977-05-15', birthDatePrecision: 'day' });
  });

  it('sidebar contacts never land in experience bullets; skills stay skills', () => {
    for (const e of draft.experiences ?? []) expect(JSON.stringify(e)).not.toMatch(/@|\+84|320/);
    expect(draft.skills?.map((s) => s.rawText)).toEqual(['Communication', 'Photoshop']);
  });
});

describe('details', () => {
  it('birth dates: day, month, year precision; impossible dates and implausible years refused', () => {
    expect(parseBirthDate('15/5/1977', 2026)).toEqual({
      birthDate: '1977-05-15',
      birthDatePrecision: 'day',
    });
    expect(parseBirthDate('02-08-1984', 2026)).toEqual({
      birthDate: '1984-08-02',
      birthDatePrecision: 'day',
    });
    expect(parseBirthDate('1981', 2026)).toEqual({
      birthDate: '1981-01-01',
      birthDatePrecision: 'year',
    });
    expect(parseBirthDate('31/02/1990', 2026)).toBeNull();
    expect(parseBirthDate('01/01/2020', 2026)).toBeNull();
  });

  it('name shapes: Title Case or all caps, 2-6 words of letters only', () => {
    expect(looksLikeName('Trần Gia Hùng')).toBe(true);
    expect(looksLikeName('NGUYỄN VĂN THỬ')).toBe(true);
    expect(looksLikeName('Customer care')).toBe(false);
    expect(looksLikeName('Phone: 0900')).toBe(false);
    expect(looksLikeName('Curriculum Vitae')).toBe(false);
    expect(looksLikeName('Photoshop')).toBe(false);
  });

  it('headings in VI or EN, any case and diacritics, alone or as "VI / EN"', () => {
    expect(headingOf('KINH NGHIỆM LÀM VIỆC')).toBe('experience');
    expect(headingOf('Kinh nghiem lam viec:')).toBe('experience');
    expect(headingOf('Work Experience')).toBe('experience');
    expect(headingOf('Sở thích / Hobbies')).toBe('excluded');
    expect(headingOf('Kỹ năng / Skills')).toBe('skills');
    expect(headingOf('Quản lý hồ sơ ứng viên')).toBeNull();
    expect(fold('Đặng Thị Ánh')).toBe('dang thi anh');
  });

  it('a labelled name wins; phones in experience text are not taken for contacts', () => {
    const { draft } = applyRules(
      [
        page(
          'Họ và tên: Lê Văn Mẫu\nEmail: le.van.mau@example.test\n\nKINH NGHIỆM\nNhân viên - Công ty Mẫu\n01/2010 - 02/2012\n- Gọi 0900000009 cho khách.\n',
        ),
      ],
      PROVINCES,
      TODAY,
    );
    expect(draft.fullName).toBe('Lê Văn Mẫu');
    expect(draft.contacts?.map((c) => c.type)).toEqual(['email']);
  });
});

describe('phone label alone on its line (TC-057)', () => {
  // A narrow sidebar wraps "Điện thoại: <number>", and in reading order the main column's heading
  // can land above it, so the number is no longer in the contact block.
  const phones = (text: string) =>
    (applyRules([page(text)], PROVINCES, TODAY).draft.contacts ?? [])
      .filter((c) => c.type === 'phone')
      .map((c) => c.value);
  const cv = (...lines: string[]) =>
    ['Nguyễn Thị Thử', 'Liên hệ', '', 'Giới thiệu bản thân', '', ...lines].join('\n');

  it.each([
    ['+84320000020', ['+84320000020']],
    ['0320 000 020', ['+84320000020']],
    ['0320.000.020 / 0900 000 001', ['+84320000020', '+84900000001']],
  ])('takes the number from the next line: %s', (line, expected) => {
    expect(phones(cv('Điện thoại:', line, 'Email:', 'thu@example.test'))).toEqual(expected);
  });

  it('takes nothing from a next line that is not only a number', () => {
    expect(phones(cv('Điện thoại:', 'Tuyển 0320 000 020 lượt trong năm'))).toEqual([]);
    expect(phones(cv('Điện thoại:', 'Email:', '0320 000 020'))).toEqual([]);
  });
});

describe('TC-065 outcome reasons', () => {
  const rules = (t: string) => contentReasons(applyRules([page(t)], PROVINCES, TODAY).draft);
  it('(a) no phone, no email → CONTACT_MISSING; (b) no name → NAME_MISSING; (c) both', () => {
    expect(rules('Trần Văn Mẫu\nĐịa chỉ: Hà Nội\n')).toEqual(['CONTACT_MISSING']);
    expect(rules('Điện thoại: 0900000001\nGIỚI THIỆU BẢN THÂN\nNguyễn Văn Ẩn\n')).toEqual([
      'NAME_MISSING',
    ]);
    expect(rules('GIỚI THIỆU BẢN THÂN\nKhông có gì.\n')).toEqual([
      'NAME_MISSING',
      'CONTACT_MISSING',
    ]);
  });
  it('(d) phone only and (e) email only are parsed', () => {
    expect(rules('Trần Văn Mẫu\nĐiện thoại: 0900000001\n')).toEqual([]);
    expect(rules('Trần Văn Mẫu\nEmail: tran.van.mau@example.test\n')).toEqual([]);
  });
});
