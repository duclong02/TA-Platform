import { Inject, Injectable } from '@nestjs/common';
import { JsonLogger } from '../common/logging/json-logger.js';
import { EmailSendError, EmailSender, type EmailKind, type RenderedEmail } from './email-sender.js';

/**
 * The one way the app sends mail (T-016). On failure it logs the metric `email_send_failed`
 * (kind, reason, HTTP status; never an address, NFR-005) and rethrows an EmailSendError, so each
 * caller decides what the user sees (BE-002 AC2: requestSignInLink still answers 202).
 */
@Injectable()
export class EmailService {
  constructor(
    @Inject(EmailSender) private readonly sender: EmailSender,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  async send(kind: EmailKind, to: string | readonly string[], email: RenderedEmail): Promise<void> {
    const recipients = (typeof to === 'string' ? [to] : [...to]).map((a) => a.trim().toLowerCase());
    try {
      await this.sender.send({ ...email, kind, to: recipients });
    } catch (e) {
      const err = e instanceof EmailSendError ? e : new EmailSendError('PROVIDER_ERROR', true);
      this.logger.error('email_send_failed', {
        metric: 'email_send_failed',
        kind,
        reason: err.reason,
        retryable: err.retryable,
        ...(err.status === undefined ? {} : { httpStatus: err.status }),
      });
      throw err;
    }
    this.logger.info('email_sent', { metric: 'email_sent', kind, recipients: recipients.length });
  }
}
