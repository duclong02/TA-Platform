-- 0003 reference data (T-022; BE-020 AC1, BE-010 AC5, BR-011, BR-015). Forward only.
-- Catalogue data only: codes, labels and official place names. No personal data.
--
-- Sources:
--  * Position levels and departments: answers-log Q-011 (user answer "All correct", 2026-12-08),
--    codes and Vietnamese meanings exactly as written there.
--  * Application statuses and channels: answers-log Q-043 (2026-12-11), English labels exactly as
--    written there. Q-043 gives no Vietnamese labels: the first three status labels are the terms
--    of the job-board export (data-discovery §3: "Mới ứng tuyển", "Chưa quyết định", "Không phù
--    hợp"); the others are the team's translations (Default (Agent 5), to confirm). Admins can
--    rename every label (BE-010, updateValueList).
--  * Provinces: the 34 provincial-level units in force from 1 July 2025 (Resolution
--    202/2025/QH15 of the National Assembly on the arrangement of provincial-level administrative
--    units), with the codes and names of Appendix I of Decision 19/2025/QĐ-TTg of the Prime
--    Minister (list and codes of Vietnam's administrative units, effective 1 July 2025).

INSERT INTO "position_levels" ("code", "meaning", "sort_order") VALUES
  ('CV', 'Chuyên viên', 1),
  ('CVCC', 'Chuyên viên cao cấp', 2),
  ('NV', 'Nhân viên', 3),
  ('GS', 'Giám sát', 4),
  ('QL', 'Quản lý', 5),
  ('QLN', 'Quản lý nhóm', 6),
  ('KY SU', 'Kỹ sư', 7);

INSERT INTO "position_departments" ("code", "meaning", "sort_order") VALUES
  ('KHNVL', 'Kế hoạch nguyên vật liệu', 1),
  ('KHNLSX', 'Kế hoạch năng lực sản xuất', 2),
  ('KHDN', 'Khách hàng doanh nghiệp', 3),
  ('KDTT', 'Kinh doanh trực tuyến', 4),
  ('KDS', 'Kinh doanh sỉ', 5),
  ('KTQT', 'Kế toán quản trị', 6),
  ('KTSX', 'Kỹ thuật sản xuất', 7),
  ('C&B', 'Lương thưởng phúc lợi', 8),
  ('ATMT', 'An toàn môi trường', 9),
  ('ATLĐ', 'An toàn lao động', 10),
  ('XLDL', 'Xử lý dữ liệu', 11),
  ('KCS', 'Kiểm tra chất lượng sản phẩm', 12),
  ('TK3D', 'Thiết kế 3D', 13);

INSERT INTO "value_lists" ("kind", "version") VALUES ('status', 1), ('channel', 1);

INSERT INTO "value_list_items" ("kind", "code", "label_vi", "label_en", "hidden", "sort_order") VALUES
  ('status', 'NEW', 'Mới ứng tuyển', 'New', false, 1),
  ('status', 'NOT_DECIDED', 'Chưa quyết định', 'Not decided', false, 2),
  ('status', 'NOT_SUITABLE', 'Không phù hợp', 'Not suitable', false, 3),
  ('status', 'INTERVIEW', 'Phỏng vấn', 'Interview', false, 4),
  ('status', 'OFFER', 'Mời nhận việc', 'Offer', false, 5),
  ('status', 'HIRED', 'Đã tuyển', 'Hired', false, 6),
  ('status', 'WITHDRAWN', 'Rút hồ sơ', 'Withdrawn', false, 7),
  ('channel', 'FACEBOOK', 'Facebook', 'Facebook', false, 1),
  ('channel', 'CHO_TOT', 'Chợ Tốt', 'Chợ Tốt', false, 2),
  ('channel', 'TIKTOK', 'TikTok', 'TikTok', false, 3),
  ('channel', 'LINKEDIN', 'LinkedIn', 'LinkedIn', false, 4),
  ('channel', 'REFERRAL', 'Giới thiệu', 'Referral', false, 5),
  ('channel', 'JOB_PORTAL', 'Trang tuyển dụng', 'Job portal', false, 6),
  ('channel', 'OTHER', 'Khác', 'Other', false, 7);

INSERT INTO "provinces" ("code", "name", "sort_order") VALUES
  ('01', 'Thành phố Hà Nội', 1),
  ('04', 'Tỉnh Cao Bằng', 2),
  ('08', 'Tỉnh Tuyên Quang', 3),
  ('11', 'Tỉnh Điện Biên', 4),
  ('12', 'Tỉnh Lai Châu', 5),
  ('14', 'Tỉnh Sơn La', 6),
  ('15', 'Tỉnh Lào Cai', 7),
  ('19', 'Tỉnh Thái Nguyên', 8),
  ('20', 'Tỉnh Lạng Sơn', 9),
  ('22', 'Tỉnh Quảng Ninh', 10),
  ('24', 'Tỉnh Bắc Ninh', 11),
  ('25', 'Tỉnh Phú Thọ', 12),
  ('31', 'Thành phố Hải Phòng', 13),
  ('33', 'Tỉnh Hưng Yên', 14),
  ('37', 'Tỉnh Ninh Bình', 15),
  ('38', 'Tỉnh Thanh Hóa', 16),
  ('40', 'Tỉnh Nghệ An', 17),
  ('42', 'Tỉnh Hà Tĩnh', 18),
  ('44', 'Tỉnh Quảng Trị', 19),
  ('46', 'Thành phố Huế', 20),
  ('48', 'Thành phố Đà Nẵng', 21),
  ('51', 'Tỉnh Quảng Ngãi', 22),
  ('52', 'Tỉnh Gia Lai', 23),
  ('56', 'Tỉnh Khánh Hòa', 24),
  ('66', 'Tỉnh Đắk Lắk', 25),
  ('68', 'Tỉnh Lâm Đồng', 26),
  ('75', 'Tỉnh Đồng Nai', 27),
  ('79', 'Thành phố Hồ Chí Minh', 28),
  ('80', 'Tỉnh Tây Ninh', 29),
  ('82', 'Tỉnh Đồng Tháp', 30),
  ('86', 'Tỉnh Vĩnh Long', 31),
  ('91', 'Tỉnh An Giang', 32),
  ('92', 'Thành phố Cần Thơ', 33),
  ('96', 'Tỉnh Cà Mau', 34);
