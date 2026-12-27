// The backup job's urgent mails to every active Admin (Q-049, Q-057, Q-058; ADR-0012). Bilingual,
// figures and dates only: no personal data.
import type { RenderedEmail } from '../../email/email-sender.js';
import { systemAlertEmail } from '../../email/templates.js';

export interface TransferFigures {
  /** Month-to-date plus this dump. */
  projected: number;
  limit: number;
}

const figures = (f: TransferFigures): { vi: string; en: string } => {
  const gb = (n: number): string => (n / 1024 ** 3).toFixed(2);
  const percent = ((f.projected / f.limit) * 100).toFixed(1);
  return {
    vi: `Lượng dữ liệu truyền từ Neon tháng này (tính cả bản sao lưu đêm nay): ${percent}% hạn mức (${gb(f.projected)} GB / ${gb(f.limit)} GB). Hãy nâng cấp gói Neon ngay.`,
    en: `Neon data transfer this month, including tonight's backup: ${percent}% of the limit (${gb(f.projected)} GB of ${gb(f.limit)} GB). Upgrade the Neon plan now.`,
  };
};

export function skippedAlert(runDate: string, f: TransferFigures, pending: boolean): RenderedEmail {
  return systemAlertEmail({
    title: {
      vi: 'KHẨN: đã bỏ qua sao lưu, hãy nâng cấp Neon ngay',
      en: 'URGENT: backup skipped, upgrade Neon now',
    },
    lines: [
      {
        vi: `Bản sao lưu ngày ${runDate} đã bị bỏ qua. Các bản sao lưu trước đó được giữ nguyên.`,
        en: `The backup of ${runDate} was skipped. The earlier backups are kept.`,
      },
      figures(f),
      ...(pending
        ? [
            {
              vi: 'Có ứng viên đã bị xóa vĩnh viễn: dữ liệu đã xóa vẫn còn trong các bản sao lưu cũ cho đến khi sao lưu chạy lại.',
              en: 'A talent was permanently deleted: the deleted data stays in the older backups until backups run again.',
            },
          ]
        : []),
    ],
  });
}

export function forcedAlert(runDate: string, f: TransferFigures): RenderedEmail {
  return systemAlertEmail({
    title: {
      vi: 'KHẨN: Neon đã vượt 90% hạn mức truyền dữ liệu, hãy nâng cấp ngay',
      en: 'URGENT: Neon transfer above 90% of the limit, upgrade now',
    },
    lines: [
      {
        vi: `Bản sao lưu ngày ${runDate} vẫn được thực hiện vì có ứng viên đã bị xóa vĩnh viễn.`,
        en: `The backup of ${runDate} was still taken because a talent was permanently deleted.`,
      },
      figures(f),
    ],
  });
}

export function failedAlert(runDate: string): RenderedEmail {
  return systemAlertEmail({
    title: { vi: 'KHẨN: sao lưu thất bại', en: 'URGENT: backup failed' },
    lines: [
      {
        vi: `Bản sao lưu ngày ${runDate} thất bại. Không có bản sao lưu nào bị xóa.`,
        en: `The backup of ${runDate} failed. No existing backup was deleted.`,
      },
      {
        vi: 'Có ứng viên đã bị xóa vĩnh viễn: dữ liệu đã xóa vẫn còn trong các bản sao lưu cũ cho đến khi một lần sao lưu thành công.',
        en: 'A talent was permanently deleted: the deleted data stays in the older backups until a backup succeeds.',
      },
    ],
  });
}
