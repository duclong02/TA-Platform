// `ops/alert-recipients.json` {readAt, emails}: the active Admins as of one database read, so that
// alerts reach them while the database is down (Q-049, TC-136; ADR-0012 review 3).
import type { OpsStore } from './ops-store.js';

export interface Recipients {
  /** When the database was read. */
  readAt: Date;
  emails: string[];
}

export function parseRecipientsFile(json: string | null): Recipients | null {
  if (json === null) return null;
  try {
    const o = JSON.parse(json) as { readAt?: unknown; emails?: unknown };
    const readAt = new Date(typeof o.readAt === 'string' ? o.readAt : Number.NaN);
    if (Number.isNaN(readAt.getTime()) || !Array.isArray(o.emails)) return null;
    const emails = o.emails.filter(
      (e): e is string => typeof e === 'string' && /^[^\s@,]+@[^\s@,]+$/.test(e),
    );
    return { readAt, emails };
  } catch {
    return null;
  }
}

const ATTEMPTS = 5;

/**
 * Writes `next` unless the file holds a newer database read; returns what the file holds. The write
 * is conditional on the version read, so a run that overlaps cannot be overwritten unseen.
 */
export async function storeRecipients(store: OpsStore, next: Recipients): Promise<Recipients> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const current = await store.read('alert-recipients.json');
    const stored = parseRecipientsFile(current?.text ?? null);
    if (stored && stored.readAt > next.readAt) return stored;
    const written = await store.write(
      'alert-recipients.json',
      JSON.stringify({ readAt: next.readAt.toISOString(), emails: next.emails }),
      current ? { ifMatch: current.etag } : { ifNoneMatch: '*' },
    );
    if (written) return next;
  }
  throw new Error('alert recipient cache changes too fast');
}
