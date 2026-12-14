// Email templates (T-016): bilingual, Vietnamese first then English (ADR-0016: VI default; the
// recipient may not have chosen a language yet, e.g. an invitation). Plain text + HTML.
// Templates take no personal data: the recipient's address is the envelope, never the body.
import type { RenderedEmail } from './email-sender.js';

const PRODUCT = 'TA Talent Hub';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface Bilingual {
  vi: string;
  en: string;
}

function render(
  subject: Bilingual,
  paragraphs: Bilingual[],
  action?: { link: string; label: Bilingual },
): RenderedEmail {
  if (action !== undefined && !/^https?:\/\/[^\s"'<>]+$/.test(action.link)) {
    throw new Error('email link must be an http(s) URL');
  }
  const lang = (l: 'vi' | 'en'): { text: string; html: string } => ({
    text: [
      ...paragraphs.map((p) => p[l]),
      ...(action ? [`${action.label[l]}: ${action.link}`] : []),
    ].join('\n\n'),
    html: [
      `<div lang="${l}">`,
      ...paragraphs.map((p) => `<p>${esc(p[l])}</p>`),
      ...(action ? [`<p><a href="${esc(action.link)}">${esc(action.label[l])}</a></p>`] : []),
      '</div>',
    ].join('\n'),
  });
  const vi = lang('vi');
  const en = lang('en');
  return {
    subject: `${subject.vi} / ${subject.en}`,
    text: `${vi.text}\n\n----------\n\n${en.text}\n`,
    html: `<!doctype html>\n<html><body>\n${vi.html}\n<hr>\n${en.html}\n</body></html>\n`,
  };
}

const notYou: Bilingual = {
  vi: 'Nếu bạn không yêu cầu email này, hãy bỏ qua nó.',
  en: 'If you did not ask for this email, you can ignore it.',
};

/** BE-002, INT-001.3: the magic link (ADR-0015: `<frontend>/sign-in/confirm#t=<token>`). */
export function signInLinkEmail(p: { link: string; validMinutes: number }): RenderedEmail {
  return render(
    { vi: `Đường dẫn đăng nhập ${PRODUCT}`, en: `Your ${PRODUCT} sign-in link` },
    [
      {
        vi: `Bấm vào đường dẫn dưới đây rồi chọn "Đăng nhập". Đường dẫn dùng được một lần trong ${p.validMinutes} phút.`,
        en: `Open the link below, then press "Sign in". The link works once, for ${p.validMinutes} minutes.`,
      },
      notYou,
    ],
    { link: p.link, label: { vi: 'Đăng nhập', en: 'Sign in' } },
  );
}

/** INT-003.3: the first sign-in link, sent when an Admin invites a user. */
export function invitationEmail(p: {
  link: string;
  validMinutes: number;
  role: 'ADMIN' | 'RECRUITER';
}): RenderedEmail {
  const role =
    p.role === 'ADMIN'
      ? { vi: 'Quản trị viên', en: 'Admin' }
      : { vi: 'Tuyển dụng', en: 'Recruiter' };
  return render(
    { vi: `Bạn được mời dùng ${PRODUCT}`, en: `You are invited to ${PRODUCT}` },
    [
      {
        vi: `Bạn được mời vào ${PRODUCT} với vai trò ${role.vi}.`,
        en: `You have been invited to ${PRODUCT} as ${role.en}.`,
      },
      {
        vi: `Bấm vào đường dẫn dưới đây rồi chọn "Đăng nhập". Đường dẫn dùng được một lần trong ${p.validMinutes} phút; sau đó bạn có thể yêu cầu đường dẫn mới ở trang đăng nhập.`,
        en: `Open the link below, then press "Sign in". The link works once, for ${p.validMinutes} minutes; after that you can ask for a new link on the sign-in page.`,
      },
    ],
    { link: p.link, label: { vi: 'Đăng nhập', en: 'Sign in' } },
  );
}

/**
 * System alerts to Admins (T-054, T-070: usage levels, outage, slots). Callers pass numbers,
 * limits and codes only, never personal data (TC-124: "the mail contains numbers and the limit").
 */
export function systemAlertEmail(p: {
  title: Bilingual;
  lines: Bilingual[];
  link?: string;
}): RenderedEmail {
  return render(
    { vi: `[${PRODUCT}] ${p.title.vi}`, en: `[${PRODUCT}] ${p.title.en}` },
    p.lines,
    p.link === undefined ? undefined : { link: p.link, label: { vi: 'Mở trang', en: 'Open' } },
  );
}
