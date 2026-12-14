// T-023 / ADR-0014: the TS search key and the SQL expression of the stored column produce the
// same key on the shared golden file (TC-030 search part, BE-013 AC1). Real Postgres.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { searchKey } from './normalize.js';

interface Golden {
  cases: { input: string; key: string }[];
}
const golden = JSON.parse(
  readFileSync(join(process.cwd(), 'src/common/normalize/search-key.golden.json'), 'utf8'),
) as Golden;

let client: pg.Client;
beforeAll(async () => {
  client = new pg.Client({ connectionString: process.env.INT_DATABASE_URL as string });
  await client.connect();
});
afterAll(async () => client.end());

describe('search key parity, TS vs SQL (ADR-0014)', () => {
  it('lower(f_unaccent(normalize(x, NFC))) equals searchKey(x) and the golden key for every case', async () => {
    const inputs = golden.cases.map((c) => c.input);
    const r = await client.query<{ i: number; k: string }>(
      `SELECT i::int, lower(f_unaccent(normalize(x, NFC))) AS k
         FROM unnest($1::text[]) WITH ORDINALITY AS t(x, i) ORDER BY i`,
      [inputs],
    );
    const rows = r.rows.map((row) => {
      const c = golden.cases[row.i - 1] as { input: string; key: string };
      return { input: c.input, sql: row.k, ts: searchKey(c.input), golden: c.key };
    });
    const mismatches = rows.filter((x) => x.sql !== x.ts || x.ts !== x.golden);
    expect(mismatches).toEqual([]);
    expect(rows).toHaveLength(golden.cases.length);
  });
});
