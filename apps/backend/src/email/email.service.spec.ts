import { RESEND_TEST_KEY } from '../testing/boot.js';
import { TEST_CLOUD_TASKS_ENV } from '../testing/gcp.js';
// T-016: EmailService logs `email_send_failed` without addresses; adapter selection by config.
import { JsonLogger } from '../common/logging/json-logger.js';
import { loadConfig } from '../config/config.js';
import { checkSecretsFor, NO_SECRETS, parseSecrets } from '../config/secrets.js';
import { CaptureEmailSender } from './capture-email-sender.js';
import { createEmailSender } from './email.module.js';
import { EmailSendError, EmailSender, type OutgoingEmail } from './email-sender.js';
import { EmailService } from './email.service.js';
import { ResendEmailSender } from './resend-email-sender.js';

const ADDR = 'binh.test@example.test';
const rendered = { subject: 'S', text: 'T', html: '<p>H</p>' };

class Failing extends EmailSender {
  constructor(private readonly err: unknown) {
    super();
  }
  send(): Promise<void> {
    return Promise.reject(this.err);
  }
}

function service(sender: EmailSender) {
  const logs: string[] = [];
  return { svc: new EmailService(sender, new JsonLogger('debug', (l) => logs.push(l))), logs };
}

describe('EmailService', () => {
  it('sends with lower-cased recipients and logs email_sent with a count only', async () => {
    const capture = new CaptureEmailSender({ from: 'no-reply@example.test' });
    const { svc, logs } = service(capture);
    await svc.send('invitation', ' Binh.Test@Example.TEST ', rendered);
    expect(capture.list().map((m: OutgoingEmail) => [m.kind, m.to])).toEqual([
      ['invitation', [ADDR]],
    ]);
    expect(logs.map((l) => JSON.parse(l))).toEqual([
      expect.objectContaining({ msg: 'email_sent', kind: 'invitation', recipients: 1 }),
    ]);
  });

  it.each([
    [new EmailSendError('PROVIDER_ERROR', true, 500), 'PROVIDER_ERROR', 500],
    [new EmailSendError('TIMEOUT', true), 'TIMEOUT', undefined],
    [new Error(`boom for ${ADDR}`), 'PROVIDER_ERROR', undefined],
  ])(
    'failure -> metric email_send_failed (%s), rethrown as EmailSendError',
    async (err, reason, status) => {
      const { svc, logs } = service(new Failing(err));
      await expect(svc.send('sign_in', ADDR, rendered)).rejects.toBeInstanceOf(EmailSendError);
      expect(logs).toHaveLength(1);
      const line = JSON.parse(logs[0] as string);
      expect(line).toMatchObject({
        level: 'error',
        msg: 'email_send_failed',
        metric: 'email_send_failed',
        kind: 'sign_in',
        reason,
      });
      expect(line.httpStatus).toBe(status);
      expect(logs[0]).not.toContain('binh');
      expect(logs[0]).not.toContain('example.test');
    },
  );
});

describe('email configuration', () => {
  const api = {
    APP_ENV: 'staging',
    FRONTEND_ORIGIN: 'https://app.example.test',
    SECRETS_FILE: '/s',
    // T-033: R2 storage settings, required in staging/production.
    R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
    STORAGE_BUCKET: 'tahub-stg-cv',
    // T-035: the api enqueues parse jobs to Cloud Tasks there.
    ...TEST_CLOUD_TASKS_ENV,
  };

  it('local/ci default to capture with a synthetic sender', () => {
    const c = loadConfig({ APP_ENV: 'ci' });
    expect([c.emailAdapter, c.emailFrom]).toEqual([
      'capture',
      'TA Talent Hub <no-reply@example.test>',
    ]);
    expect(createEmailSender(c, NO_SECRETS)).toBeInstanceOf(CaptureEmailSender);
  });

  it('staging/production default to resend, need EMAIL_FROM, and refuse capture', () => {
    expect(() => loadConfig(api)).toThrow(/EMAIL_FROM/);
    const c = loadConfig({ ...api, EMAIL_FROM: 'TA Talent Hub <no-reply-staging@example.test>' });
    expect(c.emailAdapter).toBe('resend');
    expect(() =>
      loadConfig({ ...api, EMAIL_FROM: 'a@example.test', EMAIL_ADAPTER: 'capture' }),
    ).toThrow(/EMAIL_ADAPTER/);
    expect(() =>
      loadConfig({
        ...api,
        APP_ENV: 'production',
        EMAIL_FROM: 'a@example.test',
        EMAIL_ADAPTER: 'capture',
      }),
    ).toThrow(/EMAIL_ADAPTER/);
    // the worker sends no mail, so it needs no sender
    expect(loadConfig({ ...api, ROLE: 'worker' }).role).toBe('worker');
  });

  it('resend needs the resendApiKey secret (api only) and then builds the Resend adapter', () => {
    const c = loadConfig({ ...api, EMAIL_FROM: 'no-reply@example.test' });
    expect(() => checkSecretsFor(c, NO_SECRETS)).toThrow(/resendApiKey/);
    expect(() => createEmailSender(c, NO_SECRETS)).toThrow(/resendApiKey/);
    expect(() => checkSecretsFor({ ...c, role: 'worker' }, NO_SECRETS)).not.toThrow();
    const s = parseSecrets(JSON.stringify({ resendApiKey: RESEND_TEST_KEY }));
    expect(createEmailSender(c, s)).toBeInstanceOf(ResendEmailSender);
    expect(() => parseSecrets(JSON.stringify({ resendApiKey: 'short' }))).toThrow(/resendApiKey/);
  });

  it.each([
    ['EMAIL_FROM', 'Evil\r\nBcc: x@example.test <a@example.test>'],
    ['EMAIL_FROM', 'Name <a@example.test'],
    ['EMAIL_FROM', 'not an address'],
    ['EMAIL_ADAPTER', 'smtp'],
    ['CAPTURE_SMTP_URL', 'http://127.0.0.1:1025'],
    ['CAPTURE_SMTP_URL', 'smtp://127.0.0.1'],
  ])('rejects %s=%j', (key, value) => {
    expect(() => loadConfig({ APP_ENV: 'local', [key]: value })).toThrow(new RegExp(key));
  });

  it('capture-only settings are refused with resend', () => {
    for (const [k, v] of [
      ['CAPTURE_SMTP_URL', 'smtp://127.0.0.1:1025'],
      ['EMAIL_CAPTURE_DIR', '/tmp/x'],
    ]) {
      expect(() =>
        loadConfig({ APP_ENV: 'local', EMAIL_ADAPTER: 'resend', [k as string]: v }),
      ).toThrow(new RegExp(k as string));
    }
    expect(
      loadConfig({ APP_ENV: 'local', CAPTURE_SMTP_URL: 'smtp://127.0.0.1:1025' }).captureSmtpUrl,
    ).toBe('smtp://127.0.0.1:1025');
  });
});
