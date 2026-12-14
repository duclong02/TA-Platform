import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { CaptureEmailSender, type CapturedEmail } from '../email/capture-email-sender.js';
import { EmailSender } from '../email/email-sender.js';
import { addressOf } from '../email/smtp.js';

interface MailAddress {
  Name: string;
  Address: string;
}

const mailbox = (s: string): MailAddress => {
  const m = /^(.*?)\s*<([^>]+)>\s*$/.exec(s);
  return m ? { Name: m[1] ?? '', Address: m[2] ?? '' } : { Name: '', Address: addressOf(s) };
};

const summary = (m: CapturedEmail) => ({
  ID: m.id,
  Subject: m.subject,
  From: mailbox(m.from),
  To: m.to.map((a) => ({ Name: '', Address: a })),
  Created: m.createdAt,
  Tags: [m.kind],
});

/**
 * Test inbox (T-016), mounted only when ENABLE_TEST_HOOKS=true and EMAIL_ADAPTER=capture, so
 * never in staging or production (TC-143). It answers the subset of Mailpit's HTTP API that the
 * E2E mail reader uses (tests/e2e/src/mailpit.ts), so `E2E_MAILPIT_URL=<backend>/__test/mail`
 * replaces a Mailpit container:
 *   GET    /__test/mail/api/v1/info
 *   GET    /__test/mail/api/v1/messages      newest first, { total, count, messages: [summary] }
 *   GET    /__test/mail/api/v1/message/:id   summary + Text + HTML
 *   DELETE /__test/mail/api/v1/messages
 * Only synthetic addresses ever reach it (CLAUDE.md rule 6).
 */
@Controller('__test/mail/api/v1')
export class TestMailController {
  private readonly capture: CaptureEmailSender;

  constructor(@Inject(EmailSender) sender: EmailSender) {
    if (!(sender instanceof CaptureEmailSender))
      throw new Error('test inbox needs EMAIL_ADAPTER=capture');
    this.capture = sender;
  }

  @Get('info')
  info(): { Version: string; Messages: number } {
    return { Version: 'tahub-capture', Messages: this.capture.list().length };
  }

  @Get('messages')
  list(): { total: number; count: number; messages: ReturnType<typeof summary>[] } {
    const all = [...this.capture.list()].reverse().map(summary);
    return { total: all.length, count: all.length, messages: all };
  }

  @Get('message/:id')
  message(@Param('id') id: string): ReturnType<typeof summary> & { Text: string; HTML: string } {
    const m = this.capture.get(id);
    if (!m) throw new NotFoundException();
    return { ...summary(m), Text: m.text, HTML: m.html };
  }

  @Delete('messages')
  @HttpCode(200)
  clear(): { ok: true } {
    this.capture.clear();
    return { ok: true };
  }
}
