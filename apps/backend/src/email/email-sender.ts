// Email port (T-016, ADR-0006). Adapters: ResendEmailSender (staging/production) and
// CaptureEmailSender (local/CI). Callers go through EmailService, which adds the failure metric.

/** What a message is for; used as the Resend tag and in the failure metric (never an address). */
export type EmailKind = 'sign_in' | 'invitation' | 'system_alert';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export interface OutgoingEmail extends RenderedEmail {
  kind: EmailKind;
  /** Lower-cased addresses; 1..50 (Resend's limit per call). */
  to: readonly string[];
}

/** Why a send failed. Codes only: a provider's response body can quote the addresses. */
export type EmailFailureReason =
  'TIMEOUT' | 'NETWORK' | 'RATE_LIMITED' | 'PROVIDER_ERROR' | 'REJECTED' | 'INVALID_MESSAGE';

export class EmailSendError extends Error {
  constructor(
    readonly reason: EmailFailureReason,
    /** True when the same message may succeed later (timeouts, 429, 5xx). */
    readonly retryable: boolean,
    /** HTTP status of the provider, when there was one. */
    readonly status?: number,
  ) {
    super(`email send failed: ${reason}${status === undefined ? '' : ` (HTTP ${status})`}`);
    this.name = 'EmailSendError';
  }
}

export abstract class EmailSender {
  /** Resolves when the provider accepted the message; rejects with EmailSendError. */
  abstract send(email: OutgoingEmail): Promise<void>;
}

/** Same rule for every adapter, so a capture run fails where Resend would. */
export function checkOutgoing(email: OutgoingEmail): void {
  const ok =
    email.to.length >= 1 &&
    email.to.length <= 50 &&
    email.to.every((a) => /^[^\s@<>,"]+@[^\s@<>,"]+\.[A-Za-z]{2,}$/.test(a)) &&
    !/[\r\n]/.test(email.subject) &&
    email.subject.length > 0;
  if (!ok) throw new EmailSendError('INVALID_MESSAGE', false);
}
