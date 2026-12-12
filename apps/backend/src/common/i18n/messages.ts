// VI/EN message catalogue for every ErrorCode and FailedReasonCode of the contract (T-005, BR-005).
// The Record types make a missing code a compile error; messages.spec.ts checks both languages are
// filled for every code the contract lists. Error texts follow the contract's Error.examples.
import type { ErrorCode, FailedReasonCode } from '../contract.generated.js';

export interface Message {
  vi: string;
  en: string;
}

export const ERROR_MESSAGES: Readonly<Record<ErrorCode, Message>> = {
  VALIDATION_FAILED: { vi: 'Dữ liệu không hợp lệ.', en: 'Invalid input.' },
  UNAUTHENTICATED: { vi: 'Vui lòng đăng nhập.', en: 'Please sign in.' },
  FORBIDDEN: { vi: 'Bạn không có quyền.', en: 'You do not have permission.' },
  NOT_FOUND: { vi: 'Không tìm thấy.', en: 'Not found.' },
  LINK_INVALID: {
    vi: 'Liên kết không hợp lệ hoặc đã hết hạn.',
    en: 'The link is invalid or has expired.',
  },
  EMAIL_ALREADY_EXISTS: { vi: 'Email đã tồn tại.', en: 'This email already exists.' },
  LAST_ADMIN: { vi: 'Phải còn ít nhất một Admin.', en: 'At least one active Admin must remain.' },
  VERSION_CONFLICT: {
    vi: 'Dữ liệu đã được người khác thay đổi.',
    en: 'Someone else changed this.',
  },
  DUPLICATE_DECISION_REQUIRED: { vi: 'Có hồ sơ trùng.', en: 'Possible duplicates found.' },
  INVALID_STATE: {
    vi: 'Trạng thái không cho phép thao tác này.',
    en: 'The item is not in a state that allows this.',
  },
  VALUE_IN_USE: { vi: 'Giá trị đang được dùng.', en: 'This value is in use.' },
  UPLOAD_TYPE_NOT_ALLOWED: { vi: 'Loại tệp không được phép.', en: 'File type not allowed.' },
  UPLOAD_TOO_LARGE: { vi: 'Tệp lớn hơn 10 MB.', en: 'File is larger than 10 MB.' },
  TOO_MANY_PAGES: { vi: 'Tối đa 10 ảnh.', en: 'At most 10 photos.' },
  UPLOAD_INCOMPLETE: { vi: 'Tải lên chưa hoàn tất.', en: 'Upload is incomplete.' },
  UPLOAD_EXPIRED: { vi: 'Phiên tải lên đã hết hạn.', en: 'The upload has expired.' },
  IMAGE_TOO_LARGE: {
    vi: 'Ảnh quá lớn (trên 40 megapixel). Hãy chuyển camera sang chế độ chụp thường và chụp lại.',
    en: 'Photo is too large (over 40 megapixels). Switch the camera to its normal photo mode and retake it.',
  },
  UPLOAD_UNREADABLE: {
    vi: 'Không đọc được ảnh, hãy chụp lại.',
    en: 'The photo cannot be read; please take it again.',
  },
  SERVICE_UNAVAILABLE: {
    vi: 'Hệ thống tạm thời không khả dụng, vui lòng thử lại sau một phút.',
    en: 'Service temporarily unavailable, please try again in a minute.',
  },
  INTERNAL_ERROR: { vi: 'Lỗi hệ thống.', en: 'Internal error.' },
};

// Texts for FailedReasonCode are a default written in T-005 (the requirements fix the codes and
// their meaning, BE-032, not the wording); the FE shows them on the failed list.
export const FAILED_REASON_MESSAGES: Readonly<Record<FailedReasonCode, Message>> = {
  FILE_UNREADABLE: {
    vi: 'Không đọc được tệp (hỏng, có mật khẩu hoặc ảnh quá mờ).',
    en: 'The file cannot be read (damaged, password-protected or too blurry).',
  },
  FILE_TOO_LONG: {
    vi: 'Tệp dài hơn 20 trang. Hãy nhập hồ sơ bằng tay.',
    en: 'The file has more than 20 pages. Please enter the talent by hand.',
  },
  PARSER_ERROR: {
    vi: 'Lỗi khi đọc CV. Hãy nhập hồ sơ bằng tay.',
    en: 'The CV could not be processed. Please enter the talent by hand.',
  },
  NAME_MISSING: { vi: 'Không tìm thấy họ tên trong CV.', en: 'No name was found in the CV.' },
  CONTACT_MISSING: {
    vi: 'Không tìm thấy số điện thoại hoặc email trong CV.',
    en: 'No phone number or email was found in the CV.',
  },
};
