// Capture adapter (T-016, ADR-0006): local and CI only (refused in staging/production by config).
// Every message is kept in memory (read by tests and by the /__test/mail inbox when test hooks are
// on); optionally also relayed to Mailpit over SMTP and/or written as JSON to a directory.
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EmailSendError, EmailSender, checkOutgoing, type OutgoingEmail } from './email-sender.js';
import { smtpSend } from './smtp.js';

export interface CapturedEmail extends OutgoingEmail {
  id: string;
  from: string;
  /** Wall-clock time (not the injected clock), so a test's `since` filter works. */
  createdAt: string;
}

export interface CaptureOptions {
  from: string;
  smtpUrl?: string;
  dir?: string;
  /** Oldest messages are dropped beyond this many. */
  limit?: number;
}

export const CAPTURE_LIMIT = 500;

export class CaptureEmailSender extends EmailSender {
  private readonly messages: CapturedEmail[] = [];
  private failNext: { reason: EmailSendError['reason']; count: number } | undefined;

  constructor(private readonly opts: CaptureOptions) {
    super();
    if (opts.dir !== undefined) mkdirSync(opts.dir, { recursive: true });
  }

  async send(email: OutgoingEmail): Promise<void> {
    checkOutgoing(email);
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count -= 1;
      const reason = this.failNext.reason;
      if (this.failNext.count === 0) this.failNext = undefined;
      throw new EmailSendError(reason, reason !== 'REJECTED');
    }
    const captured: CapturedEmail = {
      ...email,
      to: [...email.to],
      id: randomUUID(),
      from: this.opts.from,
      createdAt: new Date().toISOString(),
    };
    if (this.opts.smtpUrl !== undefined) {
      try {
        await smtpSend(this.opts.smtpUrl, { ...captured, date: new Date(captured.createdAt) });
      } catch {
        throw new EmailSendError('NETWORK', true);
      }
    }
    if (this.opts.dir !== undefined) {
      const name = `${captured.createdAt.replace(/[:.]/g, '-')}-${captured.id}.json`;
      writeFileSync(join(this.opts.dir, name), JSON.stringify(captured, null, 2) + '\n');
    }
    this.messages.push(captured);
    const limit = this.opts.limit ?? CAPTURE_LIMIT;
    if (this.messages.length > limit) this.messages.splice(0, this.messages.length - limit);
  }

  /** Oldest first. */
  list(): readonly CapturedEmail[] {
    return [...this.messages];
  }

  get(id: string): CapturedEmail | undefined {
    return this.messages.find((m) => m.id === id);
  }

  clear(): void {
    this.messages.length = 0;
    this.failNext = undefined;
  }

  /** Test seam (TC-014): the next `count` sends fail like the provider would. */
  failNextSends(count: number, reason: EmailSendError['reason'] = 'PROVIDER_ERROR'): void {
    this.failNext = count > 0 ? { reason, count } : undefined;
  }
}
