// T-022 seeds (migration 0003), compared with the sources written out here by hand:
// TC-043 / BE-020 AC1 (every Q-011 code and meaning, exact spelling incl. ATLĐ, C&B, KY SU),
// TC-025 seed part (Q-043: 7 statuses, 7 channels, VI and EN labels), TC-026 (the 34 provinces of
// Decision 19/2025/QĐ-TTg, NFC, no pre-merger names). Catalogue data only.
import pg from 'pg';

let c: pg.Client;
beforeAll(async () => {
  c = new pg.Client({ connectionString: process.env.INT_DATABASE_URL as string });
  await c.connect();
});
afterAll(async () => c.end());

/** answers-log Q-011, transcribed. */
const Q011_LEVELS = {
  CV: 'Chuyên viên',
  CVCC: 'Chuyên viên cao cấp',
  NV: 'Nhân viên',
  GS: 'Giám sát',
  QL: 'Quản lý',
  QLN: 'Quản lý nhóm',
  'KY SU': 'Kỹ sư',
};
const Q011_DEPARTMENTS = {
  KHNVL: 'Kế hoạch nguyên vật liệu',
  KHNLSX: 'Kế hoạch năng lực sản xuất',
  KHDN: 'Khách hàng doanh nghiệp',
  KDTT: 'Kinh doanh trực tuyến',
  KDS: 'Kinh doanh sỉ',
  KTQT: 'Kế toán quản trị',
  KTSX: 'Kỹ thuật sản xuất',
  'C&B': 'Lương thưởng phúc lợi',
  ATMT: 'An toàn môi trường',
  ATLĐ: 'An toàn lao động',
  XLDL: 'Xử lý dữ liệu',
  KCS: 'Kiểm tra chất lượng sản phẩm',
  TK3D: 'Thiết kế 3D',
};
/** answers-log Q-043 English labels, in order. */
const Q043_STATUS = [
  'New',
  'Not decided',
  'Not suitable',
  'Interview',
  'Offer',
  'Hired',
  'Withdrawn',
];
const Q043_CHANNEL = [
  'Facebook',
  'Chợ Tốt',
  'TikTok',
  'LinkedIn',
  'Referral',
  'Job portal',
  'Other',
];

/** Decision 19/2025/QĐ-TTg, Appendix I (34 provincial-level units from 1 July 2025). */
const PROVINCES: [string, string][] = [
  ['01', 'Thành phố Hà Nội'],
  ['04', 'Tỉnh Cao Bằng'],
  ['08', 'Tỉnh Tuyên Quang'],
  ['11', 'Tỉnh Điện Biên'],
  ['12', 'Tỉnh Lai Châu'],
  ['14', 'Tỉnh Sơn La'],
  ['15', 'Tỉnh Lào Cai'],
  ['19', 'Tỉnh Thái Nguyên'],
  ['20', 'Tỉnh Lạng Sơn'],
  ['22', 'Tỉnh Quảng Ninh'],
  ['24', 'Tỉnh Bắc Ninh'],
  ['25', 'Tỉnh Phú Thọ'],
  ['31', 'Thành phố Hải Phòng'],
  ['33', 'Tỉnh Hưng Yên'],
  ['37', 'Tỉnh Ninh Bình'],
  ['38', 'Tỉnh Thanh Hóa'],
  ['40', 'Tỉnh Nghệ An'],
  ['42', 'Tỉnh Hà Tĩnh'],
  ['44', 'Tỉnh Quảng Trị'],
  ['46', 'Thành phố Huế'],
  ['48', 'Thành phố Đà Nẵng'],
  ['51', 'Tỉnh Quảng Ngãi'],
  ['52', 'Tỉnh Gia Lai'],
  ['56', 'Tỉnh Khánh Hòa'],
  ['66', 'Tỉnh Đắk Lắk'],
  ['68', 'Tỉnh Lâm Đồng'],
  ['75', 'Tỉnh Đồng Nai'],
  ['79', 'Thành phố Hồ Chí Minh'],
  ['80', 'Tỉnh Tây Ninh'],
  ['82', 'Tỉnh Đồng Tháp'],
  ['86', 'Tỉnh Vĩnh Long'],
  ['91', 'Tỉnh An Giang'],
  ['92', 'Thành phố Cần Thơ'],
  ['96', 'Tỉnh Cà Mau'],
];
/** Some units merged away on 1 July 2025: must not be offered. */
const MERGED_AWAY = [
  'Hà Giang',
  'Yên Bái',
  'Bắc Kạn',
  'Bình Dương',
  'Bà Rịa',
  'Long An',
  'Quảng Nam',
  'Kon Tum',
  'Bạc Liêu',
  'Kiên Giang',
  'Thừa Thiên Huế',
];

describe('position codes (TC-043, BE-020 AC1)', () => {
  it('levels equal Q-011 exactly, in order', async () => {
    const r = await c.query(`SELECT code, meaning FROM position_levels ORDER BY sort_order`);
    expect(Object.fromEntries(r.rows.map((x) => [x.code, x.meaning]))).toEqual(Q011_LEVELS);
    expect(r.rows.map((x) => x.code)).toEqual(Object.keys(Q011_LEVELS));
  });

  it('departments equal Q-011 exactly, in order (ATLĐ with Đ, C&B)', async () => {
    const r = await c.query(`SELECT code, meaning FROM position_departments ORDER BY sort_order`);
    expect(Object.fromEntries(r.rows.map((x) => [x.code, x.meaning]))).toEqual(Q011_DEPARTMENTS);
    expect(r.rows.map((x) => x.code)).toEqual(Object.keys(Q011_DEPARTMENTS));
    expect(r.rows.map((x) => x.code)).toContain('ATLĐ');
  });
});

describe('value lists (TC-025 seed part, Q-043)', () => {
  it('status: 7 values with the Q-043 English labels, Vietnamese labels, none hidden, version 1', async () => {
    const r = await c.query(
      `SELECT i.code, i.label_vi, i.label_en, i.hidden, l.version FROM value_list_items i JOIN value_lists l USING (kind)
        WHERE kind = 'status' ORDER BY sort_order`,
    );
    expect(r.rows.map((x) => x.label_en)).toEqual(Q043_STATUS);
    expect(r.rows.map((x) => x.code)).toEqual([
      'NEW',
      'NOT_DECIDED',
      'NOT_SUITABLE',
      'INTERVIEW',
      'OFFER',
      'HIRED',
      'WITHDRAWN',
    ]);
    // The three labels of the job-board export (data-discovery §3).
    expect(r.rows.slice(0, 3).map((x) => x.label_vi)).toEqual([
      'Mới ứng tuyển',
      'Chưa quyết định',
      'Không phù hợp',
    ]);
    for (const x of r.rows) {
      expect(x.label_vi.length).toBeGreaterThan(0);
      expect(x.hidden).toBe(false);
      expect(x.version).toBe(1);
    }
  });

  it('channel: 7 values with the Q-043 labels', async () => {
    const r = await c.query(
      `SELECT code, label_vi, label_en, hidden FROM value_list_items WHERE kind = 'channel' ORDER BY sort_order`,
    );
    expect(r.rows.map((x) => x.label_en)).toEqual(Q043_CHANNEL);
    expect(r.rows.map((x) => x.code)).toEqual([
      'FACEBOOK',
      'CHO_TOT',
      'TIKTOK',
      'LINKEDIN',
      'REFERRAL',
      'JOB_PORTAL',
      'OTHER',
    ]);
    expect(r.rows.every((x) => x.hidden === false && x.label_vi.length > 0)).toBe(true);
  });

  it('every label is NFC', async () => {
    const r = await c.query(`SELECT label_vi, label_en FROM value_list_items`);
    for (const x of r.rows) {
      expect(x.label_vi).toBe(x.label_vi.normalize('NFC'));
      expect(x.label_en).toBe(x.label_en.normalize('NFC'));
    }
  });
});

describe('provinces (TC-026, Q-043)', () => {
  it('are the 34 units of Decision 19/2025/QĐ-TTg, with their codes and names, in its order', async () => {
    const r = await c.query(`SELECT code, name FROM provinces ORDER BY sort_order`);
    expect(r.rows.map((x) => [x.code, x.name])).toEqual(PROVINCES);
    expect(r.rows).toHaveLength(34);
  });

  it('names are NFC and no merged-away unit is listed', async () => {
    const r = await c.query(`SELECT name FROM provinces`);
    for (const x of r.rows) expect(x.name).toBe(x.name.normalize('NFC'));
    const names = r.rows.map((x) => x.name as string).join('|');
    for (const old of MERGED_AWAY) expect([old, names.includes(old)]).toEqual([old, false]);
  });
});
