// Mail capture reader (T-011): the backend sends mail to Mailpit in E2E (infra/docker-compose.yml)
// instead of Resend, and tests read it back through Mailpit's HTTP API (/api/v1/...).
// Only synthetic addresses (`*@example.test`, @tahub/synthdata users) ever reach it.

export interface MailAddress {
  Name: string;
  Address: string;
}

export interface MailSummary {
  ID: string;
  Subject: string;
  To: MailAddress[];
  From: MailAddress;
  Created: string;
}

export interface MailMessage extends MailSummary {
  Text: string;
  HTML: string;
}

export interface WaitOptions {
  /** Recipient address (exact, case-insensitive). */
  to: string;
  /** Substring or pattern the subject must match. */
  subject?: string | RegExp;
  /** Only messages created at or after this time (so an earlier mail is not picked up). */
  since?: Date;
  timeoutMs?: number;
  pollMs?: number;
}

export class MailpitError extends Error {
  override name = 'MailpitError';
}

export class MailpitClient {
  readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(baseUrl: string, fetchFn: typeof fetch = fetch) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetchFn = fetchFn;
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

  /** Throws a clear error for tests that need mail when Mailpit is not running. */
  async requireAvailable(): Promise<void> {
    if (!(await this.isAvailable())) {
      throw new MailpitError(
        `Mailpit not reachable at ${this.baseUrl}: start it (pnpm stack:up -- --compose, or E2E_MAILPIT_URL)`,
      );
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

  /** Polls until a matching message exists; returns the newest match with its body. */
  async waitForMessage(opts: WaitOptions): Promise<MailMessage> {
    const timeoutMs = opts.timeoutMs ?? 15_000;
    const pollMs = opts.pollMs ?? 250;
    const until = Date.now() + timeoutMs;
    const to = opts.to.toLowerCase();
    const subjectOk = (s: string): boolean =>
      opts.subject === undefined
        ? true
        : typeof opts.subject === 'string'
          ? s.includes(opts.subject)
          : opts.subject.test(s);
    for (;;) {
      const hits = (await this.list())
        .filter((m) => m.To.some((a) => a.Address.toLowerCase() === to))
        .filter((m) => subjectOk(m.Subject))
        .filter((m) => opts.since === undefined || new Date(m.Created) >= opts.since)
        .sort((a, b) => (a.Created < b.Created ? 1 : -1));
      const newest = hits[0];
      if (newest) return this.message(newest.ID);
      if (Date.now() >= until) {
        throw new MailpitError(`no mail to ${opts.to} within ${timeoutMs} ms`);
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
}

/** Links in a message body, text part first; `match` picks e.g. the magic sign-in link. */
export function linksIn(message: Pick<MailMessage, 'Text' | 'HTML'>, match?: RegExp): string[] {
  const found = new Set<string>();
  for (const part of [message.Text, message.HTML]) {
    for (const m of part.matchAll(/https?:\/\/[^\s"'<>)]+/g))
      found.add(m[0].replace(/&amp;/g, '&'));
  }
  const all = [...found];
  return match ? all.filter((l) => match.test(l)) : all;
}
