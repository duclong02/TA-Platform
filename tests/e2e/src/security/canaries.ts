// The values the security specs plant (test-results/e2e/security/canaries.jsonl, git-ignored,
// emptied by global setup), and every personal value in the E2E database.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import pg from 'pg';
import { CANARY_FILE, databaseUrl } from '../env.ts';
import type { Canary, CanaryKind } from './log-scan.ts';

export function plant(
  kind: CanaryKind,
  value: string,
  list: Canary[] = [],
  opts: Pick<Canary, 'sentInUrl'> = {},
): string {
  const canary: Canary = { kind, value, ...opts };
  list.push(canary);
  mkdirSync(dirname(CANARY_FILE), { recursive: true });
  appendFileSync(CANARY_FILE, `${JSON.stringify(canary)}\n`);
  return value;
}

export function plantedCanaries(file: string = CANARY_FILE): Canary[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as Canary);
}

const QUERIES: [CanaryKind, string][] = [
  ['email', 'SELECT email AS v FROM users'],
  ['name', 'SELECT display_name AS v FROM users'],
  ['name', 'SELECT full_name AS v FROM talents'],
  ['phone', `SELECT value AS v FROM talent_contacts WHERE type = 'phone'`],
  ['phone', `SELECT normalized_value AS v FROM talent_contacts WHERE type = 'phone'`],
  ['email', `SELECT value AS v FROM talent_contacts WHERE type = 'email'`],
  ['text', 'SELECT left(summary, 60) AS v FROM talents'],
  ['text', 'SELECT left(self_introduction, 60) AS v FROM talents'],
  ['text', 'SELECT location_text AS v FROM talents'],
  ['name', `SELECT draft->>'fullName' AS v FROM parse_items`],
  ['file', 'SELECT original_file_name AS v FROM cv_files WHERE length(original_file_name) >= 10'],
];

/** Every personal value the run left in the database. */
export async function databaseCanaries(url: string = databaseUrl()): Promise<Canary[]> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const out: Canary[] = [];
    for (const [kind, sql] of QUERIES) {
      const r = await db.query<{ v: string | null }>(sql);
      for (const row of r.rows)
        if (row.v !== null && row.v !== '') out.push({ kind, value: row.v });
    }
    return out;
  } finally {
    await db.end();
  }
}
