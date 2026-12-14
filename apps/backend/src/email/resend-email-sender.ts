// Resend adapter (T-016, ADR-0006). API: POST {base}/emails with a Bearer key; body from, to,
// subject, html, text, tags (ASCII letters, digits, `_`, `-`); answer {id}.
// https://resend.com/docs/api-reference/emails/send-email
// The base URL is configurable (RESEND_BASE_URL) so tests point it at a stub.
import { EmailSendError, EmailSender, checkOutgoing, type OutgoingEmail } from './email-sender.js';

export interface ResendOptions {
  baseUrl: string;
  apiKey: string;
  from: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export const RESEND_TIMEOUT_MS = 10_000;

export class ResendEmailSender extends EmailSender {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: ResendOptions) {
    super();
    this.fetchFn = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? RESEND_TIMEOUT_MS;
  }

  async send(email: OutgoingEmail): Promise<void> {
    checkOutgoing(email);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.opts.baseUrl}/emails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': 'tahub-backend',
        },
        body: JSON.stringify({
          from: this.opts.from,
          to: [...email.to],
          subject: email.subject,
          html: email.html,
          text: email.text,
          tags: [{ name: 'kind', value: email.kind }],
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'error',
      });
    } catch (e) {
      const name = (e as { name?: string }).name;
      throw new EmailSendError(name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK', true);
    }
    // The body is drained but never read into an error or a log line (it can quote addresses).
    await res.arrayBuffer().catch(() => undefined);
    if (res.ok) return;
    if (res.status === 429) throw new EmailSendError('RATE_LIMITED', true, res.status);
    if (res.status >= 500) throw new EmailSendError('PROVIDER_ERROR', true, res.status);
    throw new EmailSendError('REJECTED', false, res.status);
  }
}
