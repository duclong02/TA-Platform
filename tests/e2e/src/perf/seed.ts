#!/usr/bin/env node
// pnpm perf:seed -- --env local|stg --count 20000 [--seed S] [--append]      (T-055, TC-102/104)
// Loads synthetic talents (@tahub/synthdata, TEST_PLAN §7.5) with their children straight into the
// real schema. Contacts are stored as the application stores them (E.164, lower-case email).
// --count is the total wanted; --append keeps what is there and adds up to it.
// local: recreates the database `tahub_perf` with every migration, unless --append.
// stg: the database is already migrated; only an empty one, or one this script filled, is accepted.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { makeTalent, type Talent } from '../../../tools/synthdata/src/talents.ts';
import { PG_ADMIN_URL, REPO_ROOT } from '../env.ts';
import { PERF_DB_NAME, parseArgs, perfDatabaseUrl, report, round, withDb } from './lib.ts';

const MIGRATIONS = join(REPO_ROOT, 'apps/backend/prisma/migrations');
const OWNERS = 5;
const BATCH = 1000;

async function recreate(): Promise<void> {
  if (!/^[a-z_][a-z0-9_]*$/.test(PERF_DB_NAME)) throw new Error('PERF_DB_NAME: [a-z0-9_] only');
  await withDb(PG_ADMIN_URL, async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${PERF_DB_NAME}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${PERF_DB_NAME}"`);
  });
  await withDb(perfDatabaseUrl('local'), async (db) => {
    for (const name of readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()) {
      await db.query('BEGIN');
      await db.query(readFileSync(join(MIGRATIONS, name, 'migration.sql'), 'utf8'));
      await db.query('COMMIT');
    }
  });
}

interface Lookups {
  owners: string[];
  provinces: string[];
  statuses: string[];
  channels: string[];
  positions: string[];
}

async function lookups(db: pg.Client): Promise<Lookups> {
  const owners: string[] = [];
  for (let i = 1; i <= OWNERS; i++) {
    const r = await db.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, status, updated_at)
       VALUES ($1, $2, 'RECRUITER', 'active', now())
       ON CONFLICT (email) DO UPDATE SET status = 'active' RETURNING id`,
      [`perf-owner-${i}@example.test`, `Perf Owner ${i} (synthetic)`],
    );
    owners.push(r.rows[0]!.id);
  }
  const column = async (sql: string): Promise<string[]> =>
    (await db.query<{ v: string }>(sql)).rows.map((r) => r.v);
  if ((await column(`SELECT id AS v FROM positions WHERE title LIKE 'Perf position %'`)).length < 1)
    await db.query(
      `INSERT INTO positions (level_code, title, updated_at)
       SELECT code, 'Perf position ' || code || ' ' || n, now()
       FROM position_levels, generate_series(1, 5) AS n`,
    );
  return {
    owners,
    provinces: await column('SELECT code AS v FROM provinces ORDER BY code'),
    statuses: await column(`SELECT code AS v FROM value_list_items WHERE kind = 'status'`),
    channels: await column(`SELECT code AS v FROM value_list_items WHERE kind = 'channel'`),
    positions: await column(`SELECT id AS v FROM positions WHERE title LIKE 'Perf position %'`),
  };
}

type Row = Record<string, unknown>;

/** 'MM/YYYY' -> 'YYYY-MM'. */
const month = (s: string): string => `${s.slice(3)}-${s.slice(0, 2)}`;

function rowsOf(t: Talent, l: Lookups): Record<string, Row[]> {
  const pick = <T>(list: T[], k = 0): T | null =>
    list.length === 0 ? null : (list[(t.index + k) % list.length] as T);
  const owner = pick(l.owners);
  const contacts: Row[] = [];
  const phones = [...new Set(t.phones.map((p) => p.e164))];
  const emails = [...new Set(t.emails.map((e) => e.toLowerCase()))];
  for (const [type, values] of [
    ['phone', phones],
    ['email', emails],
  ] as const)
    values.forEach((value, i) =>
      contacts.push({
        talent_id: t.id,
        type,
        value,
        normalized_value: value,
        is_primary: i === 0,
        sort_order: i,
      }),
    );
  return {
    talents: [
      {
        id: t.id,
        full_name: t.fullName,
        headline: t.experiences.at(-1)?.titleVi ?? null,
        summary: t.hostile ?? t.summary,
        birth_date: t.birth.iso,
        birth_date_precision: t.birth.precision,
        gender: t.gender === 'm' ? 'male' : 'female',
        province_code: pick(l.provinces),
        location_text: t.address,
        source_channel_code: pick(l.channels),
        owner_id: owner,
        consent_status: t.consent.status === 'granted' ? 'given' : 'unknown',
        review_status: t.reviewStatus,
        created_at: t.updatedAt,
        updated_at: t.updatedAt,
        created_by: owner,
        updated_by: owner,
      },
    ],
    talent_contacts: contacts,
    talent_experiences: t.experiences.map((e, i) => ({
      talent_id: t.id,
      company: e.company,
      title: e.titleVi,
      start_month: month(e.from),
      end_month: e.to === null ? null : month(e.to),
      date_precision: 'month',
      is_current: e.to === null,
      bullets: e.bulletsVi,
      sort_order: i,
    })),
    talent_educations: t.educations.map((e, i) => ({
      talent_id: t.id,
      level: 'DAI_HOC',
      school: e.school,
      major: e.majorVi,
      start_month: `${e.from}-09`,
      end_month: `${e.to}-06`,
      sort_order: i,
    })),
    talent_skills: t.skills.map((s, i) => ({
      talent_id: t.id,
      raw_text: s,
      canonical_name: s,
      category: 'hard',
      sort_order: i,
    })),
    talent_items: t.items.map((s, i) => ({
      talent_id: t.id,
      kind: s.kind,
      name: s.text,
      sort_order: i,
    })),
    consents: [
      { talent_id: t.id, source: 'job_portal', granted_date: t.consent.at, created_by: owner },
    ],
    applications: t.applications.map((a, i) => ({
      talent_id: t.id,
      position_id: pick(l.positions, i),
      applied_date: a.appliedAt,
      status_code: pick(l.statuses, i),
      channel_code: pick(l.channels, i),
    })),
    talent_history: t.history.map((h) => ({
      talent_id: t.id,
      at: h.at,
      actor_id: owner,
      action: 'update',
      field: h.field,
      old_value: h.oldValue,
      new_value: h.newValue,
    })),
  };
}

async function insert(db: pg.Client, name: string, rows: Row[]): Promise<void> {
  if (rows.length === 0) return;
  // Every column a row names; the others keep their defaults (and search_name is generated).
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))].join(', ');
  await db.query(
    `INSERT INTO ${name} (${columns})
     SELECT ${columns} FROM jsonb_populate_recordset(NULL::${name}, $1::jsonb)`,
    [JSON.stringify(rows)],
  );
}

const args = parseArgs(process.argv.slice(2), ['count', 'seed', 'append']);
const count = args.num('count', 20_000);
const seed = args.num('seed', 20261227);
const url = perfDatabaseUrl(args.env);
const started = performance.now();

if (args.env === 'local' && !args.has('append')) await recreate();

await withDb(url, async (db) => {
  const existing = await db.query<{ total: string; own: string }>(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE u.email LIKE 'perf-owner-%@example.test') AS own
     FROM talents t JOIN users u ON u.id = t.owner_id`,
  );
  const have = Number(existing.rows[0]!.total);
  if (have !== Number(existing.rows[0]!.own))
    throw new Error('the database holds talents this script did not create: refused');
  if (have > count) throw new Error(`already ${have} talents, more than --count ${count}`);
  const l = await lookups(db);
  for (let from = have; from < count; from += BATCH) {
    const batch: Record<string, Row[]> = {};
    for (let i = from; i < Math.min(count, from + BATCH); i++) {
      for (const [name, rows] of Object.entries(rowsOf(makeTalent({ seed }, i), l)))
        (batch[name] ??= []).push(...rows);
    }
    await db.query('BEGIN');
    for (const [name, rows] of Object.entries(batch)) await insert(db, name, rows);
    await db.query('COMMIT');
    process.stdout.write(`\rperf:seed: ${Math.min(count, from + BATCH)}/${count}`);
  }
  await db.query('ANALYZE');
  const counts: string[] = [];
  for (const name of [
    'talents',
    'talent_contacts',
    'talent_experiences',
    'talent_educations',
    'talent_skills',
    'talent_items',
    'consents',
    'applications',
    'talent_history',
  ]) {
    const r = await db.query<{ n: string }>(`SELECT count(*) AS n FROM ${name}`);
    counts.push(`${name} ${r.rows[0]!.n}`);
  }
  const seconds = round((performance.now() - started) / 1000, 1);
  console.log(`\nperf:seed: ${counts.join(', ')} in ${seconds} s`);
  report(
    args.env,
    `Seed: ${count} talents`,
    `Synthetic (generator seed ${seed}), ${have === 0 ? 'into an empty database' : `added to ${have} already there`}, ${seconds} s.\n\nRows: ${counts.join(', ')}.`,
  );
});
