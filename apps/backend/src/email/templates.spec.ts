// T-016: bilingual templates (sign-in, invitation, system alert).
import { invitationEmail, signInLinkEmail, systemAlertEmail } from './templates.js';

const LINK = 'http://localhost:8787/sign-in/confirm#t=AbC-123_xyz';

describe('email templates', () => {
  it('sign-in: VI first then EN, the link in both parts, validity stated', () => {
    const m = signInLinkEmail({ link: LINK, validMinutes: 60 });
    expect(m.subject).toBe('Đường dẫn đăng nhập TA Talent Hub / Your TA Talent Hub sign-in link');
    expect(m.text.indexOf('Bấm vào')).toBeLessThan(m.text.indexOf('Open the link'));
    expect(m.text.split(LINK)).toHaveLength(3);
    expect(m.text).toContain('60 phút');
    expect(m.text).toContain('60 minutes');
    expect(m.html).toContain(`href="${LINK}"`);
    expect(m.html).toContain('lang="vi"');
    expect(m.html).toContain('lang="en"');
  });

  it('invitation: names the role in both languages and carries the link', () => {
    const m = invitationEmail({ link: LINK, validMinutes: 60, role: 'RECRUITER' });
    expect(m.subject).toContain('Bạn được mời');
    expect(m.subject).toContain('You are invited');
    expect(m.text).toContain('Tuyển dụng');
    expect(m.text).toContain('Recruiter');
    expect(m.html).toContain(`href="${LINK}"`);
    expect(invitationEmail({ link: LINK, validMinutes: 60, role: 'ADMIN' }).text).toContain(
      'Quản trị viên',
    );
  });

  it('system alert: title and lines in both languages, HTML-escaped', () => {
    const m = systemAlertEmail({
      title: { vi: 'Dung lượng 70%', en: 'Usage at 70%' },
      lines: [{ vi: 'Egress <b>3.5 GB</b> / 5 GB', en: 'Egress <b>3.5 GB</b> of 5 GB' }],
    });
    expect(m.subject).toBe('[TA Talent Hub] Dung lượng 70% / [TA Talent Hub] Usage at 70%');
    expect(m.text).toContain('Egress <b>3.5 GB</b> / 5 GB');
    expect(m.html).toContain('Egress &#60;b&#62;3.5 GB&#60;/b&#62; of 5 GB');
    expect(m.html).not.toContain('<b>');
  });

  it('refuses a link that is not a plain http(s) URL', () => {
    for (const link of ['javascript:alert(1)', 'http://x" onclick="y', 'ftp://x']) {
      expect(() => signInLinkEmail({ link, validMinutes: 60 })).toThrow();
    }
  });
});
