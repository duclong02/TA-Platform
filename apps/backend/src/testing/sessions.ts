// Test helper: a real session row for a user, and the Cookie header that carries it, so tests of
// other operations sign in through the real resolver (T-015) without walking the email flow.
import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { SESSION_COOKIE } from '../auth/session-cookie.js';

export async function sessionCookieFor(
  db: pg.Client,
  userId: string,
  expiresAt: Date = new Date(Date.now() + 3_600_000),
): Promise<{ Cookie: string }> {
  const id = randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ($1, $2, $3)`, [
    createHash('sha256').update(id).digest(),
    userId,
    expiresAt,
  ]);
  return { Cookie: `${SESSION_COOKIE}=${id}` };
}
