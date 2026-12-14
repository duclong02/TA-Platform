// T-016 integration: the capture adapter inside the real app (local/CI path of ADR-0006).
// Covers: sending through EmailService (TC-006/TC-014 groundwork), the /__test/mail inbox the E2E
// harness reads (Mailpit-compatible subset), SMTP relay to a Mailpit stand-in, the capture
// directory, and the guard (no inbox without test hooks). Synthetic addresses only.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { boot, RESEND_TEST_KEY, type Booted } from '../testing/boot.js';
import { CaptureEmailSender } from './capture-email-sender.js';
import { EmailSendError, EmailSender } from './email-sender.js';
import { EmailService } from './email.service.js';
import { signInLinkEmail } from './templates.js';

const TO = 'chi.test@example.test';
const LINK = 'http://localhost:8787/sign-in/confirm#t=SyntheticToken_0123456789abcdefABCDEF';

interface SmtpReceived {
  mailFrom: string;
  rcpt: string[];
  data: string;
}

/** A tiny SMTP server standing in for Mailpit (port 1025): accepts everything, records it. */
function fakeSmtp(): Promise<{ server: Server; url: string; received: SmtpReceived[] }> {
  const received: SmtpReceived[] = [];
  const server = createServer((sock) => {
    let buf = '';
    let inData = false;
    let cur: SmtpReceived = { mailFrom: '', rcpt: [], data: '' };
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          cur.data = buf.slice(0, end + 2).replace(/^\.\./gm, '.');
          buf = buf.slice(end + 5);
          inData = false;
          received.push(cur);
          cur = { mailFrom: '', rcpt: [], data: '' };
          sock.write('250 OK queued\r\n');
          continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (/^EHLO/i.test(line)) sock.write('250-fake\r\n250 SMTPUTF8\r\n');
        else if (/^MAIL FROM:/i.test(line)) {
          cur.mailFrom = line.slice(10);
          sock.write('250 OK\r\n');
        } else if (/^RCPT TO:/i.test(line)) {
          cur.rcpt.push(line.slice(8));
          sock.write('250 OK\r\n');
        } else if (/^DATA/i.test(line)) {
          inData = true;
          sock.write('354 go\r\n');
        } else if (/^QUIT/i.test(line)) {
          sock.write('221 bye\r\n');
          sock.end();
        } else sock.write('502 no\r\n');
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, url: `smtp://127.0.0.1:${addr.port}`, received });
    }),
  );
}

/** Decodes the base64 parts of a multipart message built by buildMime. */
function parts(mime: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of mime.matchAll(
    /Content-Type: (text\/(?:plain|html)); charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g,
  )) {
    out[m[1] as string] = Buffer.from((m[2] as string).replace(/\r\n/g, ''), 'base64').toString(
      'utf8',
    );
  }
  return out;
}

describe('capture adapter in the app (T-016)', () => {
  let b: Booted;
  let smtp: Awaited<ReturnType<typeof fakeSmtp>>;
  let dir: string;

  beforeAll(async () => {
    smtp = await fakeSmtp();
    dir = mkdtempSync(join(tmpdir(), 'tahub-capture-'));
    b = await boot({
      env: {
        ENABLE_TEST_HOOKS: 'true',
        CAPTURE_SMTP_URL: smtp.url,
        EMAIL_CAPTURE_DIR: dir,
      },
    });
  });
  afterAll(async () => {
    await b.close();
    smtp.server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await request(b.server).delete('/__test/mail/api/v1/messages').expect(200);
    smtp.received.length = 0;
  });

  it('sends a sign-in email: kept in memory, relayed over SMTP, written to the capture dir', async () => {
    const before = new Date();
    await b.app
      .get(EmailService)
      .send('sign_in', TO, signInLinkEmail({ link: LINK, validMinutes: 60 }));

    const capture = b.app.get(EmailSender) as CaptureEmailSender;
    expect(capture).toBeInstanceOf(CaptureEmailSender);
    expect(capture.list()).toHaveLength(1);

    // SMTP (Mailpit stand-in): envelope and a decodable UTF-8 multipart body
    expect(smtp.received).toHaveLength(1);
    const got = smtp.received[0] as SmtpReceived;
    expect(got.mailFrom).toBe('<no-reply@example.test>');
    expect(got.rcpt).toEqual([`<${TO}>`]);
    expect(got.data).toMatch(/^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/m);
    const subject = /^Subject: =\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/m.exec(got.data)?.[1] as string;
    expect(Buffer.from(subject, 'base64').toString('utf8')).toContain('Đường dẫn đăng nhập');
    const p = parts(got.data);
    expect(p['text/plain']).toContain(LINK);
    expect(p['text/html']).toContain(`href="${LINK}"`);

    // capture directory: one JSON file per message
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files).toHaveLength(1);
    const saved = JSON.parse(readFileSync(join(dir, files[0] as string), 'utf8'));
    expect(saved).toMatchObject({
      kind: 'sign_in',
      to: [TO],
      from: 'TA Talent Hub <no-reply@example.test>',
    });
    expect(new Date(saved.createdAt).getTime()).toBeGreaterThanOrEqual(before.getTime() - 1);
  });

  it('the /__test/mail inbox answers like Mailpit (list newest first, message with Text/HTML, delete)', async () => {
    const svc = b.app.get(EmailService);
    await svc.send('sign_in', TO, signInLinkEmail({ link: `${LINK}1`, validMinutes: 60 }));
    await svc.send('sign_in', TO, signInLinkEmail({ link: `${LINK}2`, validMinutes: 60 }));

    const info = await request(b.server).get('/__test/mail/api/v1/info').expect(200);
    expect(info.body).toEqual({ Version: 'tahub-capture', Messages: 2 });

    const list = await request(b.server).get('/__test/mail/api/v1/messages?limit=200').expect(200);
    expect(list.body.total).toBe(2);
    const [newest, older] = list.body.messages;
    expect(newest).toMatchObject({
      Subject: expect.stringContaining('sign-in link'),
      To: [{ Name: '', Address: TO }],
      From: { Name: 'TA Talent Hub', Address: 'no-reply@example.test' },
      Tags: ['sign_in'],
    });
    expect(newest.Created >= older.Created).toBe(true);
    expect(Object.keys(newest).sort()).toEqual(['Created', 'From', 'ID', 'Subject', 'Tags', 'To']);

    const msg = await request(b.server).get(`/__test/mail/api/v1/message/${newest.ID}`).expect(200);
    expect(msg.body.Text).toContain(`${LINK}2`);
    expect(msg.body.HTML).toContain(`${LINK}2`);
    await request(b.server).get('/__test/mail/api/v1/message/nope').expect(404);

    await request(b.server).delete('/__test/mail/api/v1/messages').expect(200);
    expect((await request(b.server).get('/__test/mail/api/v1/messages')).body.total).toBe(0);
  });

  it('the inbox is not an /api route: it needs no proxy secret and is never behind the Worker path', async () => {
    const res = await request(b.server).get('/api/v1/__test/mail/api/v1/messages');
    expect(res.status).toBe(403); // /api without X-Proxy-Auth
  });

  it('a failing relay or the failure seam surfaces EmailSendError and the metric, and captures nothing', async () => {
    const capture = b.app.get(EmailSender) as CaptureEmailSender;
    capture.failNextSends(1, 'PROVIDER_ERROR');
    b.logs.length = 0;
    const svc = b.app.get(EmailService);
    await expect(
      svc.send('invitation', TO, signInLinkEmail({ link: LINK, validMinutes: 60 })),
    ).rejects.toMatchObject({
      reason: 'PROVIDER_ERROR',
    });
    expect(capture.list()).toHaveLength(0);
    const line = b.logs.map((l) => JSON.parse(l)).find((l) => l.msg === 'email_send_failed');
    expect(line).toMatchObject({
      metric: 'email_send_failed',
      kind: 'invitation',
      reason: 'PROVIDER_ERROR',
    });
    expect(b.logs.join('\n')).not.toContain('chi.test');
    // the next send works again
    await svc.send('invitation', TO, signInLinkEmail({ link: LINK, validMinutes: 60 }));
    expect(capture.list()).toHaveLength(1);
  });
});

describe('capture adapter: SMTP down, and the guard', () => {
  it('an unreachable SMTP relay is a retryable NETWORK failure', async () => {
    const sender = new CaptureEmailSender({
      from: 'no-reply@example.test',
      smtpUrl: 'smtp://127.0.0.1:1',
    });
    const e = await sender
      .send({ kind: 'sign_in', to: [TO], subject: 's', text: 't', html: 'h' })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EmailSendError);
    expect([(e as EmailSendError).reason, (e as EmailSendError).retryable]).toEqual([
      'NETWORK',
      true,
    ]);
    expect(sender.list()).toHaveLength(0);
  });

  it('without ENABLE_TEST_HOOKS the inbox does not exist (404) though mail is still captured', async () => {
    const b = await boot({});
    try {
      await request(b.server).get('/__test/mail/api/v1/messages').expect(404);
      await b.app
        .get(EmailService)
        .send('sign_in', TO, signInLinkEmail({ link: LINK, validMinutes: 60 }));
      expect((b.app.get(EmailSender) as CaptureEmailSender).list()).toHaveLength(1);
    } finally {
      await b.close();
    }
  });

  it('with EMAIL_ADAPTER=resend there is no inbox even with test hooks on', async () => {
    const b = await boot({
      env: {
        ENABLE_TEST_HOOKS: 'true',
        EMAIL_ADAPTER: 'resend',
        RESEND_BASE_URL: 'http://127.0.0.1:1',
      },
      secrets: { resendApiKey: RESEND_TEST_KEY },
    });
    try {
      await request(b.server).get('/__test/mail/api/v1/messages').expect(404);
    } finally {
      await b.close();
    }
  });
});
