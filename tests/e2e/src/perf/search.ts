#!/usr/bin/env node
// pnpm perf:search -- --env local|stg --duration 5m [--warmup 1m] [--vus 10] [--think 0] [--idle]
// TC-104 (T-055 full run, T-072 smoke): virtual users call listTalents in a closed loop with the
// TEST_PLAN mix. A Node load runner (k6 is not installable here: dl.k6.io is not an allowed host,
// and the npm package `k6` carries no binary). Every answer is checked: status 200, and a search
// for a person who is in the database must find someone, so a fast empty answer cannot pass.
import { readFileSync, statSync } from 'node:fs';
import { stripDiacritics } from '../../../tools/synthdata/src/text.ts';
import {
  BACKEND_LOG,
  machine,
  openApi,
  parseArgs,
  percentile,
  perfDatabaseUrl,
  report,
  round,
  sessionCookie,
  table,
  withDb,
} from './lib.ts';

const PAGE_SIZE = 50;
const P95_LIMIT_MS = 1000;

const args = parseArgs(process.argv.slice(2), ['duration', 'warmup', 'vus', 'think', 'idle']);
const duration = args.seconds('duration', 300);
const warmup = args.seconds('warmup', 60);
const vus = args.num('vus', 10);
const think = args.num('think', 0);
const url = perfDatabaseUrl(args.env);

interface Person {
  name: string;
  phone: string | null;
  email: string | null;
}

const { people, total } = await withDb(url, async (db) => {
  const r = await db.query<Person>(
    `SELECT t.full_name AS name,
       (SELECT value FROM talent_contacts c WHERE c.talent_id = t.id AND c.type = 'phone' LIMIT 1) AS phone,
       (SELECT value FROM talent_contacts c WHERE c.talent_id = t.id AND c.type = 'email' LIMIT 1) AS email
     FROM talents t ORDER BY md5(t.id::text) LIMIT 2000`,
  );
  const n = await db.query<{ n: string }>('SELECT count(*) AS n FROM talents');
  return { people: r.rows, total: Number(n.rows[0]!.n) };
});
if (people.length === 0) throw new Error('no talents: run perf:seed first');

const withD = people.filter((p) => /[Đđ]/.test(p.name));
const withPhone = people.filter((p) => p.phone !== null);
const withEmail = people.filter((p) => p.email !== null);
const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)] as T;
const lastPage = Math.ceil(total / PAGE_SIZE);

interface Query {
  kind: string;
  body: Record<string, unknown>;
  /** The query names an existing talent. */
  mustFind: boolean;
}

function nameQuery(): Query {
  const diacritics = Math.random() < 0.5;
  // One name search in five is a name with Đ/đ.
  const name = pick(Math.random() < 0.2 && withD.length > 0 ? withD : people).name;
  const words = name.split(' ');
  const q = Math.random() < 0.5 ? name : words.slice(-2).join(' ');
  return {
    kind: diacritics ? 'name, with diacritics' : 'name, without diacritics',
    body: { q: diacritics ? q : stripDiacritics(q).toLowerCase(), pageSize: PAGE_SIZE },
    mustFind: true,
  };
}

function phoneQuery(): Query {
  const e164 = pick(withPhone).phone as string;
  const national = `0${e164.slice(3)}`;
  const q = pick([
    national,
    e164,
    `${national.slice(0, 4)} ${national.slice(4, 7)} ${national.slice(7)}`,
  ]);
  return { kind: 'phone', body: { q, pageSize: PAGE_SIZE }, mustFind: true };
}

/** TC-104 mix: 30 / 10 / 15 / 30 / 10 / 5 %. */
function query(): Query {
  const r = Math.random() * 100;
  if (r < 30) return { kind: 'list page 1', body: { pageSize: PAGE_SIZE }, mustFind: true };
  if (r < 40)
    return {
      kind: 'deep page',
      // Page 300 of 20,000/50; the last page when there are fewer.
      body: { page: Math.min(300, lastPage), pageSize: PAGE_SIZE },
      mustFind: true,
    };
  if (r < 55)
    return {
      kind: 'review-status filter',
      body: { reviewStatus: pick(['checked', 'unchecked']), pageSize: PAGE_SIZE },
      mustFind: true,
    };
  if (r < 85) return nameQuery();
  if (r < 95) return phoneQuery();
  return {
    kind: 'email',
    body: { q: pick(withEmail).email, pageSize: PAGE_SIZE },
    mustFind: true,
  };
}

const api = await openApi(args.env);
let failed = false;
try {
  const cookie = await sessionCookie(url);
  const headers = { ...api.headers, Cookie: cookie, 'Content-Type': 'application/json' };
  const call = async (q: Query) => {
    const started = performance.now();
    const res = await fetch(`${api.base}/api/v1/talents/search`, {
      method: 'POST',
      headers,
      body: JSON.stringify(q.body),
    });
    const text = await res.text();
    const ms = performance.now() - started;
    const found = res.status === 200 ? (JSON.parse(text) as { total: number }).total : 0;
    return { ms, status: res.status, found, bytes: Buffer.byteLength(text) };
  };

  // Cold start (reported, not gated, P-03): the first search after the backend starts.
  let cold = '';
  if (args.has('idle')) {
    const first = await call({ kind: 'first', body: { pageSize: PAGE_SIZE }, mustFind: true });
    cold =
      args.env === 'local'
        ? `Cold start (local, not Cloud Run or Neon): backend process ready after ${round(api.startMs ?? 0)} ms; first search ${round(first.ms)} ms.`
        : `First search of this run: ${round(first.ms)} ms (cold only if staging had scaled to zero and Neon had suspended before the run).`;
  }

  const samples = new Map<string, number[]>();
  let errors = 0;
  let misses = 0;
  let bytes = 0;
  const run = async (seconds: number, record: boolean): Promise<void> => {
    const end = performance.now() + seconds * 1000;
    await Promise.all(
      Array.from({ length: vus }, async () => {
        while (performance.now() < end) {
          const q = query();
          const r = await call(q);
          if (record) {
            if (r.status !== 200) errors++;
            else if (q.mustFind && r.found === 0) misses++;
            bytes += r.bytes;
            const list = samples.get(q.kind) ?? [];
            list.push(r.ms);
            samples.set(q.kind, list);
          }
          if (think > 0) await new Promise((done) => setTimeout(done, think));
        }
      }),
    );
  };
  console.log(`perf:search: ${total} talents, warm-up ${warmup} s, then ${duration} s, ${vus} VU`);
  await run(warmup, false);
  const logged = args.env === 'local' ? statSync(BACKEND_LOG).size : 0;
  await run(duration, true);
  // BE-013 AC3 states server response time: locally the backend's own request log has it.
  let server = '';
  if (args.env === 'local') {
    await new Promise((done) => setTimeout(done, 500));
    const durations = readFileSync(BACKEND_LOG)
      .subarray(logged)
      .toString('utf8')
      .split('\n')
      .filter((l) => l.includes('talents/search') && l.includes('durationMs'))
      .map((l) => (JSON.parse(l) as { durationMs: number }).durationMs);
    server = `Server side (backend request log, ${durations.length} requests): p50 ${round(percentile(durations, 50), 1)} ms, p95 ${round(percentile(durations, 95), 1)} ms, p99 ${round(percentile(durations, 99), 1)} ms.`;
  }

  const all = [...samples.values()].flat();
  const stats = (name: string, v: number[]) => [
    name,
    v.length,
    round(percentile(v, 50), 1),
    round(percentile(v, 95), 1),
    round(percentile(v, 99), 1),
    round(Math.max(...v), 1),
  ];
  const rows = [...samples.entries()].sort().map(([k, v]) => stats(k, v));
  rows.push(stats('**all**', all));
  const p95 = percentile(all, 95);
  failed = !(p95 < P95_LIMIT_MS) || errors > 0 || misses > 0;
  const body = [
    cold,
    `Load: ${vus} virtual users, closed loop, think time ${think} ms, ${warmup} s warm-up (not counted) + ${duration} s measured; page size ${PAGE_SIZE}. Node load runner (not k6). Latency is measured by the client ${args.env === 'local' ? 'on the same machine, straight at the API (no Worker)' : `at ${api.base} (includes the network)`}.`,
    await machine(url),
    `Talents: ${total}. Requests: ${all.length} (${round(all.length / duration, 1)}/s). Errors (non-200): ${errors}. Searches for an existing person that found nothing: ${misses}. Mean response ${round(bytes / Math.max(1, all.length) / 1024, 1)} KiB.`,
    table(['query', 'requests', 'p50 ms', 'p95 ms', 'p99 ms', 'max ms'], rows),
    server,
    `Result against P-03 / T-01 (p95 < ${P95_LIMIT_MS} ms, error rate 0): **${failed ? 'NOT MET' : 'met'}** (${args.env}).`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const file = report(args.env, `TC-104 list and search, ${total} talents, ${duration} s`, body);
  console.log(body);
  console.log(`perf:search: written to ${file}`);
} finally {
  await api.stop();
}
process.exit(failed ? 1 : 0);
