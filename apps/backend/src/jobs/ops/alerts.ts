// The mails of tahub-ops to every active Admin (Q-047, Q-049; TC-124, TC-136, TC-140). Vietnamese
// and English, figures and dates only: no personal data, no address in the text.
import type { RenderedEmail } from '../../email/email-sender.js';
import { systemAlertEmail } from '../../email/templates.js';

export type Figure = 'neon_egress' | 'neon_cu_hours' | 'db_storage' | 'file_storage';
export type Source = 'neon' | 'cloudflare' | 'monitoring';

const gb = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

const FIGURES: Record<Figure, { vi: string; en: string; amount: (n: number) => string }> = {
  neon_egress: {
    vi: 'Lượng dữ liệu truyền từ Neon',
    en: 'Neon data transfer (egress)',
    amount: gb,
  },
  neon_cu_hours: {
    vi: 'Giờ tính toán (CU-hours) của Neon',
    en: 'Neon compute (CU-hours)',
    amount: (seconds) => `${(seconds / 3600).toFixed(1)} h`,
  },
  db_storage: { vi: 'Dung lượng cơ sở dữ liệu', en: 'Database storage', amount: gb },
  file_storage: { vi: 'Dung lượng lưu trữ tệp (R2)', en: 'File storage (R2)', amount: gb },
};

const ADVICE: Record<Figure, { vi: string; en: string }> = {
  neon_egress: {
    vi: 'Hãy nâng cấp gói Neon trước khi hết hạn mức: khi hết, toàn bộ hệ thống ngừng hoạt động.',
    en: 'Upgrade the Neon plan before the limit is reached: at the limit the whole app stops.',
  },
  neon_cu_hours: {
    vi: 'Hãy nâng cấp gói Neon trước khi hết hạn mức: khi hết, toàn bộ hệ thống ngừng hoạt động.',
    en: 'Upgrade the Neon plan before the limit is reached: at the limit the whole app stops.',
  },
  db_storage: {
    vi: 'Hãy nâng cấp gói Neon: khi đầy, không thể ghi thêm dữ liệu.',
    en: 'Upgrade the Neon plan: when it is full, nothing more can be saved.',
  },
  file_storage: {
    vi: 'Hãy xem lại dung lượng lưu trữ hoặc nâng cấp gói R2.',
    en: 'Review what is stored or upgrade the R2 plan.',
  },
};

export function quotaAlert(p: {
  figure: Figure;
  level: number;
  used: number;
  limit: number;
  /** Neon figures only: at this rate, what the period ends with. */
  projected?: number;
}): RenderedEmail {
  const f = FIGURES[p.figure];
  const percent = `${((p.used / p.limit) * 100).toFixed(1)}%`;
  const amounts = `${f.amount(p.used)} / ${f.amount(p.limit)}`;
  return systemAlertEmail({
    title: { vi: `${f.vi}: đã đạt ${p.level}%`, en: `${f.en}: ${p.level}% reached` },
    lines: [
      {
        vi: `${f.vi}: ${percent} hạn mức miễn phí (${amounts}).`,
        en: `${f.en}: ${percent} of the free limit (${f.amount(p.used)} of ${f.amount(p.limit)}).`,
      },
      ...(p.projected === undefined
        ? []
        : [
            {
              vi: `Với tốc độ này, hết kỳ sẽ vào khoảng ${f.amount(p.projected)}.`,
              en: `At this rate the period ends at about ${f.amount(p.projected)}.`,
            },
          ]),
      ADVICE[p.figure],
    ],
  });
}

const SOURCES: Record<Source, { name: string; vi: string; en: string }> = {
  neon: {
    name: 'Neon',
    vi: 'Cảnh báo về hạn mức Neon không được kiểm tra cho đến khi đọc lại được. Hãy kiểm tra trang Neon Console.',
    en: 'The Neon limits are not being checked until it can be read again. Check the Neon Console.',
  },
  cloudflare: {
    name: 'Cloudflare',
    vi: 'Số yêu cầu của Workers không được kiểm tra cho đến khi đọc lại được.',
    en: 'The Workers request count is not being checked until it can be read again.',
  },
  monitoring: {
    name: 'Cloud Monitoring',
    vi: 'Email báo mất kết nối cơ sở dữ liệu có thể không được gửi cho đến khi đọc lại được.',
    en: 'The database outage mail may not be sent until it can be read again.',
  },
};

export function sourceAlert(source: Source, code: string): RenderedEmail {
  const s = SOURCES[source];
  return systemAlertEmail({
    title: { vi: `Không đọc được số liệu ${s.name}`, en: `${s.name} cannot be read` },
    lines: [
      {
        vi: `Tác vụ giám sát không đọc được ${s.name} (mã ${code}).`,
        en: `The monitoring job could not read ${s.name} (code ${code}).`,
      },
      { vi: s.vi, en: s.en },
    ],
  });
}

export function workersAlert(day: string, requests: number): RenderedEmail {
  return systemAlertEmail({
    title: {
      vi: 'Cloudflare Workers sắp hết hạn mức trong ngày',
      en: 'Cloudflare Workers close to the daily limit',
    },
    lines: [
      {
        vi: `Ngày ${day} (UTC) đã có ${requests} yêu cầu; gói miễn phí cho phép 100000 yêu cầu mỗi ngày.`,
        en: `${requests} requests on ${day} (UTC); the free plan allows 100000 a day.`,
      },
    ],
  });
}

export function outageAlert(quota: boolean): RenderedEmail {
  return systemAlertEmail({
    title: {
      vi: 'KHẨN: hệ thống tạm ngừng vì cơ sở dữ liệu',
      en: 'URGENT: the system is down because of the database',
    },
    lines: [
      quota
        ? {
            vi: 'Cơ sở dữ liệu từ chối yêu cầu vì đã hết hạn mức gói Neon. Hãy nâng cấp gói Neon.',
            en: 'The database refuses requests because a Neon quota is used up. Upgrade the Neon plan.',
          }
        : {
            vi: 'Không kết nối được cơ sở dữ liệu. Hãy kiểm tra trang Neon Console.',
            en: 'The database cannot be reached. Check the Neon Console.',
          },
      {
        vi: 'Người dùng đang thấy thông báo "tạm thời không khả dụng". Xem hướng dẫn khôi phục trong runbook.',
        en: 'Users see "temporarily unavailable". The recovery steps are in the runbook.',
      },
    ],
  });
}

export function slotsAlert(admins: number, slots: number): RenderedEmail {
  return systemAlertEmail({
    title: {
      vi: 'Cần thêm kênh cảnh báo cho Admin',
      en: 'More alert channel slots are needed',
    },
    lines: [
      {
        vi: `Có ${admins} Admin đang hoạt động nhưng chỉ có ${slots} kênh cảnh báo của Google Cloud. Hãy thêm kênh (chạy lại script hạ tầng).`,
        en: `There are ${admins} active Admins but only ${slots} Google Cloud alert channel slots. Add slots (re-run the infrastructure script).`,
      },
    ],
  });
}
