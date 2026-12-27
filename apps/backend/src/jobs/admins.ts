// Who gets the system mails (Q-049): every active Admin, read with the job's own database role.
import type pg from 'pg';

export async function activeAdminEmails(db: pg.Client): Promise<string[]> {
  const r = await db.query<{ email: string }>(
    `SELECT email FROM users WHERE role = 'ADMIN' AND status = 'active' ORDER BY email`,
  );
  return r.rows.map((x) => x.email);
}
