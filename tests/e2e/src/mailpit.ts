// Mailpit HTTP API reader (T-011): a `MailReader` (src/mail.ts) for the backend's Mailpit-compatible
// test inbox at <backend>/__test/mail (E2E default, T-016) or a real Mailpit container
// (E2E_MAIL_SOURCE=mailpit). Endpoints used: /api/v1/info, /api/v1/messages, /api/v1/message/:id.
import {
  MailError,
  PollingMailReader,
  type MailMessage,
  type MailSummary,
  type WaitOptions,
} from './mail.ts';

export { linksIn, type MailAddress, type MailMessage, type MailSummary } from './mail.ts';
export type { WaitOptions };

export class MailpitError extends MailError {
  override name = 'MailpitError';
}

export class MailpitClient extends PollingMailReader {
  readonly baseUrl: string;
  readonly source: string;
  private readonly fetchFn: typeof fetch;

  constructor(baseUrl: string, fetchFn: typeof fetch = fetch) {
    super();
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.source = `mailpit ${this.baseUrl}`;
    this.fetchFn = fetchFn;
  }

  protected unavailableHint(): string {
    return 'start it (pnpm stack:up -- --compose, or E2E_MAILPIT_URL)';
  }

  override async requireAvailable(): Promise<void> {
    if (!(await this.isAvailable())) {
      throw new MailpitError(`Mailpit not reachable at ${this.baseUrl}: ${this.unavailableHint()}`);
    }
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`);
    if (!res.ok) throw new MailpitError(`GET ${path}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/v1/info`, {
        signal: AbortSignal.timeout(2000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async deleteAll(): Promise<void> {
    const res = await this.fetchFn(`${this.baseUrl}/api/v1/messages`, { method: 'DELETE' });
    if (!res.ok) throw new MailpitError(`DELETE /api/v1/messages: HTTP ${res.status}`);
  }

  async list(): Promise<MailSummary[]> {
    const body = await this.get<{ messages?: MailSummary[] }>('/api/v1/messages?limit=200');
    return body.messages ?? [];
  }

  async message(id: string): Promise<MailMessage> {
    return this.get<MailMessage>(`/api/v1/message/${encodeURIComponent(id)}`);
  }
}
