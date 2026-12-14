// Minimal SMTP relay for the capture adapter (T-016): local/CI only, to Mailpit (no TLS, no AUTH;
// Mailpit accepts both). RFC 5321 dialogue: EHLO, MAIL FROM, RCPT TO, DATA, QUIT.
// Not used in staging or production: the capture adapter is refused there (config).
import { randomUUID } from 'node:crypto';
import { connect, type Socket } from 'node:net';

export interface SmtpMessage {
  from: string;
  to: readonly string[];
  subject: string;
  text: string;
  html: string;
  date: Date;
}

/** Address part of `Name <a@b>` or `a@b`. */
export function addressOf(mailbox: string): string {
  const m = /<([^>]+)>\s*$/.exec(mailbox);
  return (m?.[1] ?? mailbox).trim();
}

const b64Lines = (s: string): string =>
  (
    Buffer.from(s, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g) ?? []
  ).join('\r\n');
const encodedWord = (s: string): string =>
  /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;

function encodeMailbox(mailbox: string): string {
  const m = /^(.*?)\s*<([^>]+)>\s*$/.exec(mailbox);
  return m && m[1] ? `${encodedWord(m[1])} <${m[2]}>` : mailbox;
}

/** RFC 5322 message, multipart/alternative, UTF-8 parts in base64 (so no line needs dot-stuffing). */
export function buildMime(msg: SmtpMessage): string {
  const boundary = `tahub-${randomUUID()}`;
  return [
    `From: ${encodeMailbox(msg.from)}`,
    `To: ${msg.to.join(', ')}`,
    `Subject: ${encodedWord(msg.subject)}`,
    `Date: ${msg.date.toUTCString()}`,
    `Message-ID: <${randomUUID()}@tahub.invalid>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(msg.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(msg.html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

class Replies {
  private buf = '';
  private lines: string[] = [];
  private waiting: ((r: { code: number; text: string } | Error) => void) | undefined;
  private failed: Error | undefined;

  constructor(socket: Socket) {
    socket.setEncoding('utf8');
    socket.on('data', (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf('\r\n')) >= 0) {
        this.lines.push(this.buf.slice(0, i));
        this.buf = this.buf.slice(i + 2);
      }
      this.flush();
    });
    const fail = (e: Error): void => {
      this.failed ??= e;
      this.flush();
    };
    socket.on('error', fail);
    socket.on('close', () => fail(new Error('SMTP connection closed')));
  }

  private flush(): void {
    if (!this.waiting) return;
    const end = this.lines.findIndex((l) => /^\d{3}( |$)/.test(l));
    if (end >= 0) {
      const reply = this.lines.splice(0, end + 1);
      const last = reply[reply.length - 1] ?? '';
      const w = this.waiting;
      this.waiting = undefined;
      w({ code: Number(last.slice(0, 3)), text: reply.join('\n') });
    } else if (this.failed) {
      const w = this.waiting;
      this.waiting = undefined;
      w(this.failed);
    }
  }

  next(): Promise<{ code: number; text: string }> {
    return new Promise((resolve, reject) => {
      this.waiting = (r) => (r instanceof Error ? reject(r) : resolve(r));
      this.flush();
    });
  }
}

/** Relays one message. Rejects on any non-2xx/3xx reply, socket error or timeout. */
export async function smtpSend(url: string, msg: SmtpMessage, timeoutMs = 5_000): Promise<void> {
  const u = new URL(url);
  const socket = connect({ host: u.hostname, port: Number(u.port) });
  socket.setTimeout(timeoutMs, () => socket.destroy(new Error('SMTP timeout')));
  const replies = new Replies(socket);
  const step = async (line: string | undefined, expect: number): Promise<void> => {
    if (line !== undefined) socket.write(`${line}\r\n`);
    const r = await replies.next();
    if (r.code !== expect) throw new Error(`SMTP ${line?.split(' ')[0] ?? 'greeting'}: ${r.code}`);
  };
  try {
    await step(undefined, 220);
    await step('EHLO tahub.invalid', 250);
    await step(`MAIL FROM:<${addressOf(msg.from)}>`, 250);
    for (const rcpt of msg.to) await step(`RCPT TO:<${rcpt}>`, 250);
    await step('DATA', 354);
    const body = buildMime(msg).replace(/^\./gm, '..');
    await step(`${body}.`, 250); // body ends with CRLF, so this is CRLF.CRLF
    socket.write('QUIT\r\n');
  } finally {
    socket.end();
  }
}
