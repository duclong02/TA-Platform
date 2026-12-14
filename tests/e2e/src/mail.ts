// Mail capture readers (T-011, T-013). The backend never sends real mail in E2E: it runs with the
// capture adapter (T-016) and tests read the messages back through one interface, `MailReader`.
// Sources (E2E_MAIL_SOURCE, src/env.ts): the backend's Mailpit-compatible test inbox (default) or a
// real Mailpit, both read by MailpitClient (src/mailpit.ts); or the capture directory, read here.
// Only synthetic addresses (`*@example.test`, @tahub/synthdata users) ever reach any of them.
//
// Capture-directory format (backend CaptureEmailSender, EMAIL_CAPTURE_DIR): one JSON file per
// message, {"to": ["a@example.test"], "from": "...", "subject": "...", "text": "...", "html": "..."}
// (`to` items may also be {"address", "name"}). The arrival time is the file's mtime (real time),
// so a test that moves the backend clock still finds its mail.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface MailAddress {
  Name: string;
  Address: string;
}

export interface MailSummary {
  ID: string;
  Subject: string;
  To: MailAddress[];
  From: MailAddress;
  /** Arrival time (ISO 8601, real time). */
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

export interface NoMailOptions {
  to: string;
  since: Date;
  /** How long to watch for a message that must not come (default 3 s). */
  withinMs?: number;
  pollMs?: number;
}

export class MailError extends Error {
  override name = 'MailError';
}

/** What every spec uses to read captured mail. */
export interface MailReader {
  /** Human-readable source, used in error messages (e.g. `capture-dir /path`). */
  readonly source: string;
  isAvailable(): Promise<boolean>;
  requireAvailable(): Promise<void>;
  list(): Promise<MailSummary[]>;
  message(id: string): Promise<MailMessage>;
  /** Polls until a matching message exists; returns the newest match with its body. */
  waitForMessage(opts: WaitOptions): Promise<MailMessage>;
  /** Resolves when no matching message arrives within `withinMs`; throws if one does (BE-002 AC2/AC5). */
  expectNoMessage(opts: NoMailOptions): Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function matches(m: MailSummary, to: string, subject?: string | RegExp, since?: Date): boolean {
  const addr = to.toLowerCase();
  if (!m.To.some((a) => a.Address.toLowerCase() === addr)) return false;
  if (subject !== undefined) {
    const ok = typeof subject === 'string' ? m.Subject.includes(subject) : subject.test(m.Subject);
    if (!ok) return false;
  }
  return since === undefined || new Date(m.Created) >= since;
}

/** Shared polling used by every reader. */
export abstract class PollingMailReader implements MailReader {
  abstract readonly source: string;
  abstract isAvailable(): Promise<boolean>;
  abstract list(): Promise<MailSummary[]>;
  abstract message(id: string): Promise<MailMessage>;
  protected abstract unavailableHint(): string;

  async requireAvailable(): Promise<void> {
    if (!(await this.isAvailable())) {
      throw new MailError(`mail source not reachable (${this.source}): ${this.unavailableHint()}`);
    }
  }

  async waitForMessage(opts: WaitOptions): Promise<MailMessage> {
    const timeoutMs = opts.timeoutMs ?? 15_000;
    const pollMs = opts.pollMs ?? 250;
    const until = Date.now() + timeoutMs;
    for (;;) {
      const hits = (await this.list())
        .filter((m) => matches(m, opts.to, opts.subject, opts.since))
        .sort((a, b) => (a.Created < b.Created ? 1 : -1));
      const newest = hits[0];
      if (newest) return this.message(newest.ID);
      if (Date.now() >= until) {
        throw new MailError(`no mail to ${opts.to} within ${timeoutMs} ms (${this.source})`);
      }
      await sleep(pollMs);
    }
  }

  async expectNoMessage(opts: NoMailOptions): Promise<void> {
    const withinMs = opts.withinMs ?? 3_000;
    const pollMs = opts.pollMs ?? 250;
    const until = Date.now() + withinMs;
    for (;;) {
      const hit = (await this.list()).find((m) => matches(m, opts.to, undefined, opts.since));
      if (hit) {
        throw new MailError(`unexpected mail to ${opts.to}: "${hit.Subject}" (${this.source})`);
      }
      if (Date.now() >= until) return;
      await sleep(pollMs);
    }
  }
}

interface CaptureFile {
  to?: (string | { address?: string; name?: string })[] | string;
  from?: string | { address?: string; name?: string };
  subject?: string;
  text?: string;
  html?: string;
}

function toAddress(v: string | { address?: string; name?: string } | undefined): MailAddress {
  if (v === undefined) return { Name: '', Address: '' };
  if (typeof v === 'string') return { Name: '', Address: v };
  return { Name: v.name ?? '', Address: v.address ?? '' };
}

/** Reads the backend's capture directory (format at the top of this file). */
export class CaptureDirMailReader extends PollingMailReader {
  readonly dir: string;
  readonly source: string;

  constructor(dir: string) {
    super();
    this.dir = dir;
    this.source = `capture-dir ${dir}`;
  }

  protected unavailableHint(): string {
    return 'the E2E backend creates it at start (tests/e2e/src/stack/serve.ts); is the backend running?';
  }

  isAvailable(): Promise<boolean> {
    return Promise.resolve(existsSync(this.dir));
  }

  private read(id: string): MailMessage | undefined {
    const file = join(this.dir, id);
    let body: CaptureFile;
    let created: string;
    try {
      created = statSync(file).mtime.toISOString();
      body = JSON.parse(readFileSync(file, 'utf8')) as CaptureFile;
    } catch {
      return undefined; // removed or not complete yet: the next poll sees it
    }
    const to = body.to === undefined ? [] : Array.isArray(body.to) ? body.to : [body.to];
    return {
      ID: id,
      Subject: body.subject ?? '',
      To: to.map(toAddress),
      From: toAddress(body.from),
      Created: created,
      Text: body.text ?? '',
      HTML: body.html ?? '',
    };
  }

  list(): Promise<MailSummary[]> {
    if (!existsSync(this.dir)) return Promise.resolve([]);
    const out: MailSummary[] = [];
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith('.json')) continue;
      const m = this.read(name);
      if (m) out.push(m);
    }
    return Promise.resolve(out);
  }

  message(id: string): Promise<MailMessage> {
    const m = this.read(id);
    if (!m) return Promise.reject(new MailError(`capture file ${id} not readable`));
    return Promise.resolve(m);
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
