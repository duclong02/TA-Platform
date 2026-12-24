// T-022 integration (real Postgres, migrations 0001-0003): the talent data model.
// TC-022 (several of each related record; constraints), TC-023 (no forbidden fields, database
// and contract), TC-028 (`unchecked` exists), BE-011 AC3 (NFC enforced), ADR-0014 (search_name
// generated column + GIN trigram index), ADR-0012 round 2 (db_write_marker on the new tables),
// BE-014 (children and history go with the talent). All data is synthetic.
import { createHash } from 'node:crypto';
import pg from 'pg';
import type { Database } from '../database/database.module.js';
import { Prisma } from '../generated/prisma/client.js';
import { contractDoc } from '../testing/contract.js';
import { forbiddenNames } from './forbidden-fields.js';
import { TalentsReadService } from './talents-read.service.js';

const url = process.env.INT_DATABASE_URL as string;
let c: pg.Client;
const q = (sql: string, params: unknown[] = []) => c.query(sql, params);
async function sqlState(sql: string, params: unknown[] = []): Promise<string | undefined> {
  try {
    await q(sql, params);
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  }
}

let owner: string;
async function talent(name = 'Nguyễn Văn A', review = 'checked'): Promise<string> {
  const r = await q(
    `INSERT INTO talents (full_name, owner_id, consent_status, review_status)
     VALUES ($1, $2, 'given', $3) RETURNING id`,
    [name, owner, review],
  );
  return r.rows[0].id as string;
}

beforeAll(async () => {
  c = new pg.Client({ connectionString: url });
  await c.connect();
  const u = await q(
    `INSERT INTO users (email, display_name, role, status)
     VALUES ('schema.owner@example.test', 'Người Thử', 'RECRUITER', 'active') RETURNING id`,
  );
  owner = u.rows[0].id as string;
});
// The integration suites share one database: leave no talent behind, so a suite that deletes
// users is not blocked by talents.owner_id.
afterAll(async () => {
  await q(`DELETE FROM talents WHERE owner_id = $1`, [owner]);
  await q(`DELETE FROM users WHERE id = $1`, [owner]);
  await c.end();
});

const TALENT_TABLES = [
  'applications',
  'consents',
  'talent_contacts',
  'talent_educations',
  'talent_experiences',
  'talent_history',
  'talent_items',
  'talent_skills',
  'talents',
];
const CATALOGUE_TABLES = [
  'position_departments',
  'position_levels',
  'positions',
  'provinces',
  'value_list_items',
  'value_lists',
];

describe('migrations 0002 and 0003', () => {
  it('are recorded as applied after 0001', async () => {
    const m = await q(
      `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY 1`,
    );
    // Later migrations (0005 uploads/parsing, T-035) follow; these four come first, in order.
    expect(m.rows.map((r) => r.migration_name).slice(0, 4)).toEqual([
      '0001_baseline',
      '0002_talents',
      '0003_reference_data',
      '0004_talent_search_history',
    ]);
  });

  it('create every talent and catalogue table (plan §1.2)', async () => {
    const t = await q(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = t.rows.map((r) => r.table_name as string);
    for (const n of [...TALENT_TABLES, ...CATALOGUE_TABLES]) expect(names).toContain(n);
  });
});

describe('TC-023: no field for hobbies, bank, social-insurance or health data', () => {
  it('no table or column name in the database matches the forbidden list', async () => {
    const r = await q(
      `SELECT table_name || '.' || column_name AS n FROM information_schema.columns WHERE table_schema = 'public'
       UNION SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = r.rows.map((x) => x.n as string);
    expect(names.length).toBeGreaterThan(50);
    expect(forbiddenNames(names)).toEqual([]);
  });

  it('no talent-related contract schema has such a property', () => {
    const schemas = contractDoc().components.schemas as Record<string, unknown>;
    const props = new Set<string>();
    const walk = (node: unknown, prefix: string): void => {
      if (Array.isArray(node)) return node.forEach((n) => walk(n, prefix));
      if (node === null || typeof node !== 'object') return;
      const o = node as Record<string, unknown>;
      if (o.properties && typeof o.properties === 'object') {
        for (const [k, v] of Object.entries(o.properties as Record<string, unknown>)) {
          props.add(`${prefix}.${k}`);
          walk(v, `${prefix}.${k}`);
        }
      }
      for (const key of ['allOf', 'anyOf', 'oneOf', 'items']) if (key in o) walk(o[key], prefix);
    };
    for (const [name, s] of Object.entries(schemas)) walk(s, name);
    expect(props.size).toBeGreaterThan(100);
    expect(forbiddenNames([...props].map((p) => p.split('.').slice(1).join('.')))).toEqual([]);
  });
});

describe('TC-022: a talent holds several of each related record', () => {
  it('stores and reads 3 contacts, 3 experiences, 2 educations, 5 skills, 2 items, 2 consents, 2 applications', async () => {
    const id = await talent('Trần Thị Bích');
    await q(
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value, is_primary) VALUES
         ($1, 'phone', '+84900000101', '+84900000101', true),
         ($1, 'phone', '+84900000102', '+84900000102', false),
         ($1, 'email', 'tran.b.1@example.test', 'tran.b.1@example.test', true)`,
      [id],
    );
    await q(
      `INSERT INTO talent_experiences (talent_id, company, title, start_month, end_month, date_precision, is_current, bullets)
       VALUES ($1, 'Công ty A', 'Kế toán', '2019-01', '2020-12', 'month', false, ARRAY['Lập báo cáo', 'Đối chiếu']),
              ($1, 'Công ty B', NULL, '2021-01', NULL, 'month', true, '{}'),
              ($1, 'Công ty C', 'Thực tập', '2018-06', NULL, 'year', false, '{}')`,
      [id],
    );
    await q(
      `INSERT INTO talent_educations (talent_id, level, school, major) VALUES
         ($1, 'DAI_HOC', 'Trường Đại học X', 'Kế toán'), ($1, 'THPT', 'Trường THPT Y', NULL)`,
      [id],
    );
    await q(
      `INSERT INTO talent_skills (talent_id, raw_text, canonical_name, category, level) VALUES
         ($1, 'Excel', 'MS Excel', 'tool', NULL), ($1, 'Tin học văn phòng', 'MS Office', 'tool', NULL),
         ($1, 'Kế toán thuế', NULL, 'hard', NULL), ($1, 'Giao tiếp', NULL, 'soft', NULL),
         ($1, 'Tiếng Anh', 'English', 'language', 'B1')`,
      [id],
    );
    await q(
      `INSERT INTO talent_items (talent_id, kind, name, issuer, year) VALUES
         ($1, 'certificate', 'Chứng chỉ kế toán', 'Hội X', 2021), ($1, 'award', 'Nhân viên xuất sắc', NULL, 2022)`,
      [id],
    );
    await q(
      `INSERT INTO consents (talent_id, source, granted_date) VALUES ($1, 'job_portal', '2025-01-02'), ($1, 'email', '2026-03-04')`,
      [id],
    );
    await q(
      `INSERT INTO applications (talent_id, applied_date, status_code, channel_code) VALUES
         ($1, '2025-01-02', 'NEW', 'JOB_PORTAL'), ($1, '2026-03-04', 'INTERVIEW', NULL)`,
      [id],
    );
    const counts = await q(
      `SELECT (SELECT count(*) FROM talent_contacts WHERE talent_id = $1)::int AS contacts,
              (SELECT count(*) FROM talent_experiences WHERE talent_id = $1)::int AS experiences,
              (SELECT count(*) FROM talent_educations WHERE talent_id = $1)::int AS educations,
              (SELECT count(DISTINCT category) FROM talent_skills WHERE talent_id = $1)::int AS categories,
              (SELECT count(*) FROM talent_skills WHERE talent_id = $1)::int AS skills,
              (SELECT count(*) FROM talent_items WHERE talent_id = $1)::int AS items,
              (SELECT count(*) FROM consents WHERE talent_id = $1)::int AS consents,
              (SELECT count(*) FROM applications WHERE talent_id = $1)::int AS applications`,
      [id],
    );
    expect(counts.rows[0]).toEqual({
      contacts: 3,
      experiences: 3,
      educations: 2,
      categories: 4,
      skills: 5,
      items: 2,
      consents: 2,
      applications: 2,
    });
    // Deleting one child leaves the others.
    await q(`DELETE FROM talent_skills WHERE talent_id = $1 AND raw_text = 'Excel'`, [id]);
    expect(
      (await q(`SELECT count(*)::int AS n FROM talent_skills WHERE talent_id = $1`, [id])).rows[0]
        .n,
    ).toBe(4);
    const exp = await q(
      `SELECT bullets FROM talent_experiences WHERE talent_id = $1 AND company = 'Công ty A'`,
      [id],
    );
    expect(exp.rows[0].bullets).toEqual(['Lập báo cáo', 'Đối chiếu']);
  });

  it('refuses two primary phones, but allows a primary phone and a primary email', async () => {
    const id = await talent('Lê Văn C');
    await q(
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value, is_primary) VALUES
         ($1, 'phone', '+84900000201', '+84900000201', true), ($1, 'email', 'le.c@example.test', 'le.c@example.test', true)`,
      [id],
    );
    expect(
      await sqlState(
        `INSERT INTO talent_contacts (talent_id, type, value, normalized_value, is_primary) VALUES ($1, 'phone', '+84900000202', '+84900000202', true)`,
        [id],
      ),
    ).toBe('23505');
    // In one statement too.
    const other = await talent('Lê Văn D');
    expect(
      await sqlState(
        `INSERT INTO talent_contacts (talent_id, type, value, normalized_value, is_primary) VALUES
           ($1, 'phone', '+84900000203', '+84900000203', true), ($1, 'phone', '+84900000204', '+84900000204', true)`,
        [other],
      ),
    ).toBe('23505');
    // Moving the primary flag is allowed.
    await q(
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value) VALUES ($1, 'phone', '+84900000205', '+84900000205')`,
      [id],
    );
    await q(
      `UPDATE talent_contacts SET is_primary = (value = '+84900000205') WHERE talent_id = $1 AND type = 'phone'`,
      [id],
    );
  });

  it.each([
    [
      'a contact without a type',
      `INSERT INTO talent_contacts (talent_id, value) VALUES ($1, '+84900000301')`,
      '23502',
    ],
    [
      'an unknown contact type',
      `INSERT INTO talent_contacts (talent_id, type, value) VALUES ($1, 'zalo', 'x')`,
      '22P02',
    ],
    [
      'an education level outside the enum',
      `INSERT INTO talent_educations (talent_id, level) VALUES ($1, 'PHD')`,
      '22P02',
    ],
    [
      'an upper-case email',
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value) VALUES ($1, 'email', 'A@example.test', 'A@example.test')`,
      '23514',
    ],
    [
      'a phone key that is not E.164',
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value) VALUES ($1, 'phone', '0900000301', '0900000301')`,
      '23514',
    ],
    [
      'the same contact twice',
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value) VALUES ($1, 'email', 'dup@example.test', 'dup@example.test'), ($1, 'email', 'dup@example.test', 'dup@example.test')`,
      '23505',
    ],
    [
      'a month that is not YYYY-MM',
      `INSERT INTO talent_experiences (talent_id, company, start_month) VALUES ($1, 'X', '2020-13')`,
      '23514',
    ],
    [
      'an item year before 1950',
      `INSERT INTO talent_items (talent_id, kind, name, year) VALUES ($1, 'award', 'X', 1900)`,
      '23514',
    ],
    [
      'a consent purpose other than recruitment',
      `INSERT INTO consents (talent_id, purpose, source) VALUES ($1, 'marketing', 'form')`,
      '23514',
    ],
    [
      'an application status outside the list',
      `INSERT INTO applications (talent_id, applied_date, status_code) VALUES ($1, '2026-01-01', 'MAYBE')`,
      '23503',
    ],
    [
      'an application channel outside the list',
      `INSERT INTO applications (talent_id, applied_date, status_code, channel_code) VALUES ($1, '2026-01-01', 'NEW', 'RADIO')`,
      '23503',
    ],
    [
      'a status code used as a channel',
      `INSERT INTO applications (talent_id, applied_date, status_code, channel_code) VALUES ($1, '2026-01-01', 'NEW', 'HIRED')`,
      '23503',
    ],
    [
      'a channel list kind that is not channel',
      `INSERT INTO applications (talent_id, applied_date, status_code, channel_list, channel_code) VALUES ($1, '2026-01-01', 'NEW', 'status', 'NEW')`,
      '23514',
    ],
    [
      'a null channel list kind',
      `INSERT INTO applications (talent_id, applied_date, status_code, channel_list) VALUES ($1, '2026-01-01', 'NEW', NULL)`,
      '23514',
    ],
  ])('refuses %s', async (_what, sql, state) => {
    const id = await talent('Phạm Thị E');
    expect(await sqlState(sql, [id])).toBe(state);
  });

  it('refuses talents with an unknown province, a non-NFC or blank name, or a written search_name', async () => {
    expect(
      await sqlState(
        `INSERT INTO talents (full_name, owner_id, consent_status, province_code) VALUES ('A', $1, 'given', '99')`,
        [owner],
      ),
    ).toBe('23503');
    expect(
      await sqlState(
        `INSERT INTO talents (full_name, owner_id, consent_status) VALUES ($1, $2, 'given')`,
        ['Nguyễn'.normalize('NFD'), owner],
      ),
    ).toBe('23514');
    expect(
      await sqlState(
        `INSERT INTO talents (full_name, owner_id, consent_status) VALUES ('  ', $1, 'given')`,
        [owner],
      ),
    ).toBe('23514');
    expect(
      await sqlState(
        `INSERT INTO talents (full_name, search_name, owner_id, consent_status) VALUES ('A', 'a', $1, 'given')`,
        [owner],
      ),
    ).toBe('428C9');
  });

  it('a value in use cannot be deleted from its list; an unused one can (BE-010 AC5 in the database)', async () => {
    const id = await talent('Võ Văn F');
    await q(
      `INSERT INTO applications (talent_id, applied_date, status_code, channel_code) VALUES ($1, '2026-01-01', 'OFFER', 'TIKTOK')`,
      [id],
    );
    expect(
      await sqlState(`DELETE FROM value_list_items WHERE kind = 'status' AND code = 'OFFER'`),
    ).toBe('23503');
    await q('BEGIN');
    await q(`DELETE FROM value_list_items WHERE kind = 'channel' AND code = 'LINKEDIN'`);
    await q('ROLLBACK');
  });
});

describe('TC-028: review status', () => {
  it('defaults to checked; unchecked can be stored (for the later migration)', async () => {
    const a = await talent('Đặng Văn G');
    const b = await talent('Đặng Văn H', 'unchecked');
    const r = await q(
      `INSERT INTO talents (full_name, owner_id, consent_status) VALUES ('Bùi I', $1, 'given') RETURNING review_status, version, provenance`,
      [owner],
    );
    expect(r.rows[0]).toEqual({ review_status: 'checked', version: 1, provenance: {} });
    const s = await q(
      `SELECT id, review_status FROM talents WHERE id = ANY($1::uuid[]) ORDER BY review_status`,
      [[a, b]],
    );
    expect(s.rows.map((x) => x.review_status)).toEqual(['checked', 'unchecked']);
  });
});

describe('search_name (ADR-0014)', () => {
  it('is generated as lower(f_unaccent(full_name)) and kept up to date', async () => {
    const id = await talent('Nguyễn Văn Đức');
    expect(
      (await q(`SELECT search_name FROM talents WHERE id = $1`, [id])).rows[0].search_name,
    ).toBe('nguyen van duc');
    await q(`UPDATE talents SET full_name = 'Đỗ Thị Hồng' WHERE id = $1`, [id]);
    expect(
      (await q(`SELECT search_name FROM talents WHERE id = $1`, [id])).rows[0].search_name,
    ).toBe('do thi hong');
  });

  it('has a GIN trigram index the planner can use for an infix search', async () => {
    const idx = await q(
      `SELECT indexdef FROM pg_indexes WHERE indexname = 'talents_search_name_idx'`,
    );
    expect(idx.rows[0].indexdef).toMatch(/USING gin \(search_name gin_trgm_ops\)/);
    await q('BEGIN');
    try {
      await q('SET LOCAL enable_seqscan = off');
      const plan = await q(`EXPLAIN SELECT id FROM talents WHERE search_name LIKE '%van duc%'`);
      expect(plan.rows.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/talents_search_name_idx/);
    } finally {
      await q('ROLLBACK');
    }
  });
});

describe('contact key indexes (BE-011, BE-013 AC2, ADR-0014)', () => {
  // A few thousand synthetic contacts, so the planner has something to choose between. Everything
  // happens in one transaction that is rolled back.
  const SEEDED_TALENTS = 3000;
  // Seed g has the email md5(g)[0..12]@example.test: varied addresses, as real ones are (the
  // trigram index is of no use to the planner when every address starts the same way).
  const localPart = createHash('md5').update('1234').digest('hex').slice(0, 12);
  const email = `${localPart}@example.test`;

  beforeAll(async () => {
    await q('BEGIN');
    await q(
      `WITH seeded AS (
         INSERT INTO talents (full_name, owner_id, consent_status)
         SELECT 'Index Seed ' || g, $1, 'given' FROM generate_series(1, $2::int) g
         RETURNING id, split_part(full_name, ' ', 3) AS n
       )
       INSERT INTO talent_contacts (talent_id, type, value, normalized_value)
       SELECT s.id, k.type::contact_type, k.v, k.v FROM seeded s
         CROSS JOIN LATERAL (VALUES
           ('email', substr(md5(s.n), 1, 12) || '@example.test'),
           ('phone', '+8491' || lpad(s.n, 7, '0'))) AS k(type, v)`,
      [owner, SEEDED_TALENTS],
    );
    // Fresh rows wait in the GIN pending list, which autovacuum empties in a live database.
    await q(`SELECT gin_clean_pending_list('talent_contacts_normalized_value_trgm_idx')`);
    await q('ANALYZE talents');
    await q('ANALYZE talent_contacts');
    // Shows that an index can serve the condition, whatever the table size.
    await q('SET LOCAL enable_seqscan = off');
  });
  afterAll(async () => {
    await q('ROLLBACK');
  });

  const explain = async (sql: string, params: unknown[]): Promise<string> =>
    (await q(`EXPLAIN ${sql}`, params)).rows.map((r) => r['QUERY PLAN'] as string).join('\n');

  it('are a btree (exact keys) and a GIN trigram index (prefix), as schema.prisma says', async () => {
    const idx = await q(
      `SELECT i.relname AS name, am.amname AS method, op.opcname AS opclass
         FROM pg_index x
         JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_am am ON am.oid = i.relam
         JOIN pg_opclass op ON op.oid = x.indclass[0]
         JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = x.indkey[0]
        WHERE x.indrelid = 'talent_contacts'::regclass AND a.attname = 'normalized_value'
        ORDER BY i.relname`,
    );
    expect(idx.rows).toEqual([
      { name: 'talent_contacts_normalized_value_idx', method: 'btree', opclass: 'text_ops' },
      { name: 'talent_contacts_normalized_value_trgm_idx', method: 'gin', opclass: 'gin_trgm_ops' },
    ]);
  });

  it.each([
    ['a phone key', 'c.normalized_value = $1', '+84910001234'],
    ['an email key', 'c.normalized_value = $1', email],
    ['duplicate keys', 'c.normalized_value = ANY($1::text[])', ['+84910001234', '+84910002345']],
  ])('an exact match on %s uses the btree index', async (_what, condition, value) => {
    const plan = await explain(`SELECT c.talent_id FROM talent_contacts c WHERE ${condition}`, [
      value,
    ]);
    expect(plan).toMatch(/talent_contacts_normalized_value_idx/);
  });

  it.each([`${localPart}@%`, `${localPart.slice(0, 5)}%`])(
    'the email prefix search (LIKE %j) uses the trigram index',
    async (pattern) => {
      const plan = await explain(
        `SELECT c.talent_id FROM talent_contacts c WHERE c.type = 'email' AND c.normalized_value LIKE $1`,
        [pattern],
      );
      expect(plan).toMatch(/Bitmap Index Scan on talent_contacts_normalized_value_trgm_idx/);
    },
  );

  it("the search service's own email queries (list and count) use the trigram index", async () => {
    const sent: Prisma.Sql[] = [];
    const capture = {
      $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
        sent.push(Prisma.sql(strings, ...values));
        return Promise.resolve([]);
      },
    } as unknown as Database;
    await new TalentsReadService(capture).search({ q: `${localPart}@`, page: 1, pageSize: 25 });
    expect(sent).toHaveLength(2);
    for (const statement of sent)
      expect(await explain(statement.text, statement.values)).toMatch(
        /Bitmap Index Scan on talent_contacts_normalized_value_trgm_idx/,
      );
  });
});

describe('BE-014 groundwork: deleting a talent removes its children and history', () => {
  it('cascades to every child table', async () => {
    const id = await talent('Hồ Văn K');
    await q(
      `INSERT INTO talent_contacts (talent_id, type, value, normalized_value) VALUES ($1, 'email', 'ho.k@example.test', 'ho.k@example.test')`,
      [id],
    );
    await q(`INSERT INTO consents (talent_id, source) VALUES ($1, 'form')`, [id]);
    await q(
      `INSERT INTO applications (talent_id, applied_date, status_code) VALUES ($1, '2026-01-01', 'NEW')`,
      [id],
    );
    await q(
      `INSERT INTO talent_history (talent_id, actor_id, action, field, old_value, new_value) VALUES ($1, $2, 'update', 'fullName', '"A"', '"B"')`,
      [id, owner],
    );
    await q(`DELETE FROM talents WHERE id = $1`, [id]);
    for (const t of TALENT_TABLES.filter((x) => x !== 'talents')) {
      const n = await q(`SELECT count(*)::int AS n FROM ${t} WHERE talent_id = $1`, [id]);
      expect([t, n.rows[0].n]).toEqual([t, 0]);
    }
  });
});

describe('db_write_marker is attached to every new business table (ADR-0012 round 2)', () => {
  it.each([...TALENT_TABLES, ...CATALOGUE_TABLES])('%s', async (table) => {
    const r = await q(
      `SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname = $1 AND t.tgname = $1 || '_bump_db_write_marker' AND NOT t.tgisinternal`,
      [table],
    );
    expect(r.rows[0].n).toBe(1);
  });

  it('a write to talents bumps the marker', async () => {
    const before = (await q(`SELECT last_write_at FROM db_write_marker`)).rows[0]
      .last_write_at as Date;
    await talent('Ngô Thị L');
    const after = (await q(`SELECT last_write_at FROM db_write_marker`)).rows[0]
      .last_write_at as Date;
    expect(after.getTime()).toBeGreaterThan(before.getTime());
  });
});
