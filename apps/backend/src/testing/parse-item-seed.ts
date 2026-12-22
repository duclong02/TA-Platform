// Test helper (T-044/T-045): a CV file row and a parse item in a given state, as the upload chain
// and the parse job leave them, plus users with sessions. Synthetic data only.
import { createHash, randomInt, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { cvKey } from '../storage/object-storage.js';
import { sessionCookieFor } from './sessions.js';

export interface SeededItem {
  id: string;
  cvFileId: string;
  version: number;
}

export async function seedParseItem(
  pgc: pg.Client,
  o: {
    status: 'PARSED' | 'FAILED' | 'PROCESSING';
    uploadedBy: string;
    draft?: unknown;
    reasons?: string[];
    createdAt?: Date;
    consentSource?: string;
  },
): Promise<SeededItem> {
  const sha = createHash('sha256').update(randomUUID()).digest('hex');
  const f = await pgc.query(
    `INSERT INTO cv_files (sha256, storage_key, mime_type, size_bytes, original_file_name, pages, has_text_layer)
     VALUES ($1, $2, 'application/pdf', 1000, 'cv-mau.pdf', 1, true) RETURNING id`,
    [sha, cvKey(sha, 'pdf')],
  );
  const at = o.createdAt ?? new Date();
  const i = await pgc.query(
    `INSERT INTO parse_items (cv_file_id, status, reasons, draft, total_pages, pages_read, processing_started_at,
                              uploaded_by, consent_source, created_at, finished_at)
     VALUES ($1, $2::parse_status, $3, $4, $5, $5, $6, $7, $8::consent_source, $6, $9) RETURNING id, version`,
    [
      f.rows[0].id,
      o.status,
      o.status === 'FAILED' ? (o.reasons ?? ['CONTACT_MISSING']) : [],
      o.status === 'PARSED' ? JSON.stringify(o.draft ?? {}) : null,
      o.status === 'PROCESSING' ? null : 1,
      at,
      o.uploadedBy,
      o.consentSource ?? 'job_portal',
      o.status === 'PROCESSING' ? null : at,
    ],
  );
  return { id: i.rows[0].id, cvFileId: f.rows[0].id, version: i.rows[0].version };
}

export async function seedUser(
  pgc: pg.Client,
  email: string,
  name: string,
): Promise<{ id: string; name: string; cookie: { Cookie: string } }> {
  const r = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ($1, $2, 'RECRUITER', 'active') RETURNING id`,
    [email, name],
  );
  const id = r.rows[0].id as string;
  return { id, name, cookie: await sessionCookieFor(pgc, id) };
}

const used = new Set<string>();
/**
 * A synthetic mobile number for these suites: prefix 0911 (other suites use 0900) and a random
 * subscriber part starting with 000, unique within the run, so no unexpected match appears.
 */
export function syntheticPhone(): string {
  for (;;) {
    const p = `0911000${String(randomInt(0, 1000)).padStart(3, '0')}`;
    if (!used.has(p)) {
      used.add(p);
      return p;
    }
  }
}
