#!/usr/bin/env node
// pnpm benchmark:synthetic [-- --limit N] [--update-baseline] [--parser rules|fixed]
// T-064 / TC-060: synthetic labelled benchmark of the configured CV parser (BE-031 AC1 regression,
// BR-009), black box through the backend's own API: sign in, upload each CV (or photo capture),
// poll the parse item, compare the draft with the generator's truth.json.
//   corpus   500 items, generated on demand and cached (test-results/benchmark/corpus-*):
//            `synthdata cvs --count 472 --seed 64 --defects --formats pdf,docx,doc --text-layer mixed`
//            (472 CVs + 7 defect files + 1 sensitive-sections CV) and 20 phone photos from
//            `synthdata cvs --count 25 --seed 65` + `synthdata photos` (first page, EXIF orientations).
//   backend  a fresh database (E2E_DB_NAME, default tahub_bench) via `stack:up --no-build`, then
//            apps/backend/dist/main.js started like the E2E backend (tests/e2e/src/stack/serve.ts),
//            with PARSER_IMPL from --parser (E2E_PARSER_IMPL; the gate fails with `fixed`).
//   output   test-results/benchmark/synthetic-report.json (aggregate numbers only, no file names,
//            no extracted values); --update-baseline writes tests/benchmarks/synthetic/
//            baseline.synthetic.json. Gate (P-01): phone-or-email >= 95 %, name + contact >= 85 %,
//            FAILED <= 12 %, and no metric more than 1 point worse than the baseline. Exit 1 on fail.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MailpitClient, linksIn } from '../mailpit.ts';
import { REPO_ROOT, RESULTS_DIR } from '../env.ts';
import { BOOTSTRAP_ADMIN } from '../users.ts';

const args = process.argv.slice(2).filter((a, i) => !(a === '--' && i === 0));
const flag = (name: string): boolean => args.includes(`--${name}`);
const opt = (name: string, def: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? (args[i + 1] as string) : def;
};

const LIMIT = Number(opt('limit', '0'));
const PARSER = opt('parser', 'rules');
const PORT = Number(process.env.BENCH_BACKEND_PORT ?? 18990);
const DB = process.env.E2E_DB_NAME ?? 'tahub_bench';
const BACKEND = `http://127.0.0.1:${PORT}`;
const FRONTEND = 'http://localhost:18991'; // CSRF origin the backend is told to expect
const PROXY = `bench-${createHash('sha256').update(String(process.pid)).digest('hex').slice(0, 32)}`;
const BENCH_DIR = join(RESULTS_DIR, 'benchmark');
const BASELINE = join(REPO_ROOT, 'tests/benchmarks/synthetic/baseline.synthetic.json');
const REPORT = join(BENCH_DIR, 'synthetic-report.json');
const CLI = join(REPO_ROOT, 'tests/tools/synthdata/src/cli.ts');
const CORPUS_VERSION = 'v2'; // bump when the generator's output changes (cache key)
const GATE = { phoneOrEmail: 95, nameAndContact: 85, failedMax: 12, maxDrop: 1 };

const log = (m: string): void => console.log(`benchmark:synthetic: ${m}`);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Truth {
  id: string;
  file: string;
  format: 'pdf' | 'doc' | 'docx';
  textLayer: string;
  language: string;
  defect: string | null;
  name: string | null;
  phones: string[];
  emails: string[];
  birth: { iso: string; precision: string } | null;
  experienceCount: number;
  educationCount: number;
  expected: { status: string; reasons: string[] };
}
interface Item {
  truth: Truth;
  path: string;
  mime: string;
  kind: 'document' | 'photos';
  group: string;
}

function synth(cmdArgs: string[], out: string): void {
  if (existsSync(join(out, 'manifest.json'))) return;
  mkdirSync(out, { recursive: true });
  const r = spawnSync(process.execPath, [CLI, ...cmdArgs, '--out', out], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`synthdata ${cmdArgs[0]} failed`);
}

function corpus(): Item[] {
  const main = join(BENCH_DIR, `corpus-${CORPUS_VERSION}-cvs-472-64`);
  synth(
    [
      'cvs',
      '--count',
      '471',
      '--seed',
      '64',
      '--defects',
      '--formats',
      'pdf,docx,doc',
      '--text-layer',
      'mixed',
    ],
    main,
  );
  const src = join(BENCH_DIR, `corpus-${CORPUS_VERSION}-photo-src-25-65`);
  synth(['cvs', '--count', '25', '--seed', '65'], src);
  const photos = join(BENCH_DIR, `corpus-${CORPUS_VERSION}-photos-25-65`);
  synth(['photos', '--from', src, '--seed', '65'], photos);

  const mimeOf = (f: string): string =>
    f.endsWith('.pdf')
      ? 'application/pdf'
      : f.endsWith('.docx')
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/msword';
  const items: Item[] = [];
  for (const f of readdirSync(main)
    .filter((x) => x.endsWith('.truth.json'))
    .sort()) {
    const truth = JSON.parse(readFileSync(join(main, f), 'utf8')) as Truth;
    const group = truth.defect
      ? 'defect'
      : `${truth.format}-${truth.format === 'pdf' ? truth.textLayer : 'text'}`;
    items.push({
      truth,
      path: join(main, truth.file),
      mime: mimeOf(truth.file),
      kind: 'document',
      group,
    });
  }
  for (const f of readdirSync(photos)
    .filter((x) => /-photo-o\d\.jpg$/.test(x))
    .sort()) {
    const id = f.replace(/-photo-o\d\.jpg$/, '');
    const truth = JSON.parse(readFileSync(join(src, `${id}.truth.json`), 'utf8')) as Truth;
    items.push({
      truth,
      path: join(photos, f),
      mime: 'image/jpeg',
      kind: 'photos',
      group: 'photo',
    });
  }
  return LIMIT > 0
    ? items.filter((_, i) => i % Math.ceil(items.length / LIMIT) === 0).slice(0, LIMIT)
    : items;
}

async function startBackend(): Promise<ChildProcess> {
  const env = {
    ...process.env,
    E2E_DB_NAME: DB,
    E2E_BACKEND_PORT: String(PORT),
    E2E_BASE_URL: FRONTEND,
    E2E_PROXY_SECRET: PROXY,
    E2E_PARSER_IMPL: PARSER === 'rules' ? '' : PARSER,
  };
  const up = spawnSync(
    process.execPath,
    [join(REPO_ROOT, 'tests/e2e/src/stack/up.ts'), '--no-build'],
    {
      env,
      stdio: 'inherit',
    },
  );
  if (up.status !== 0) throw new Error('stack:up failed');
  const child = spawn(
    process.execPath,
    [join(REPO_ROOT, 'tests/e2e/src/stack/serve.ts'), 'backend'],
    {
      env,
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BACKEND}/api/v1/health`, { headers: { 'X-Proxy-Auth': PROXY } });
      if (r.ok) return child;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  child.kill('SIGTERM');
  throw new Error('backend did not start');
}

let cookie = '';
async function api(method: string, path: string, body?: unknown): Promise<Response> {
  const r = await fetch(`${BACKEND}/api/v1${path}`, {
    method,
    headers: {
      'X-Proxy-Auth': PROXY,
      Origin: FRONTEND,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0] as string;
  return r;
}

async function signIn(): Promise<void> {
  const mail = new MailpitClient(`${BACKEND}/__test/mail`);
  const since = new Date();
  const r = await api('POST', '/auth/sign-in-links', { email: BOOTSTRAP_ADMIN.email });
  if (r.status !== 202) throw new Error(`requestSignInLink ${r.status}`);
  const msg = await mail.waitForMessage({ to: BOOTSTRAP_ADMIN.email, since });
  const link = linksIn(msg, /\/sign-in\/confirm#t=/)[0] ?? '';
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get('t');
  const c = await api('POST', '/auth/sessions', { token });
  if (c.status !== 200) throw new Error(`confirmSignInLink ${c.status}`);
}

interface Outcome {
  status: string;
  reasons: string[];
  draft: {
    fullName?: string | null;
    birthDate?: string | null;
    contacts?: { type: string; value: string }[];
    experiences?: unknown[];
    educations?: unknown[];
  } | null;
  ms: number;
}

async function parseOne(item: Item): Promise<Outcome> {
  const t0 = Date.now();
  const bytes = readFileSync(item.path);
  const fileName = `bench.${item.path.split('.').pop() as string}`;
  const created = await api('POST', '/cv-uploads', {
    kind: item.kind,
    files: [{ fileName, mimeType: item.mime, sizeBytes: bytes.length }],
    consentSource: 'job_portal',
  });
  if (created.status !== 201) throw new Error(`createCvUpload ${created.status}`);
  const up = (await created.json()) as {
    uploadId: string;
    targets: { url: string; headers: Record<string, string> }[];
  };
  for (const tgt of up.targets) {
    const headers = Object.fromEntries(
      Object.entries(tgt.headers).filter(([k]) => k.toLowerCase() !== 'content-length'),
    );
    const put = await fetch(tgt.url, { method: 'PUT', headers, body: bytes });
    if (put.status >= 300) throw new Error(`storage PUT ${put.status}`);
  }
  const done = await api('POST', `/cv-uploads/${up.uploadId}/complete`);
  if (done.status === 400) {
    const e = (await done.json()) as { code: string };
    return { status: 'REJECTED', reasons: [e.code], draft: null, ms: Date.now() - t0 };
  }
  if (done.status !== 202 && done.status !== 200)
    throw new Error(`completeCvUpload ${done.status}`);
  const { parseItemId } = (await done.json()) as { parseItemId: string };
  for (;;) {
    const r = await api('GET', `/parse-items/${parseItemId}`);
    const it = (await r.json()) as {
      status: string;
      reasons: { code: string }[];
      draft: Outcome['draft'];
    };
    if (it.status !== 'PROCESSING') {
      return {
        status: it.status,
        reasons: it.reasons.map((x) => x.code),
        draft: it.draft,
        ms: Date.now() - t0,
      };
    }
    if (Date.now() - t0 > 180_000) throw new Error('still PROCESSING after 180 s');
    await sleep(1000);
  }
}

const pct = (n: number, d: number): number => (d === 0 ? 0 : Math.round((1000 * n) / d) / 10);

function score(items: Item[], out: Outcome[]): Record<string, unknown> {
  const fields = { name: [0, 0, 0], phone: [0, 0, 0], email: [0, 0, 0], birthDate: [0, 0, 0] }; // tp, predicted, truth
  let regular = 0;
  let phoneOrEmail = 0;
  let nameAndContact = 0;
  let failed = 0;
  let defects = 0;
  let defectsRight = 0;
  // Counts of the repeating groups (TC-060 "experience count, education count"): exact matches,
  // for the documents (photos show the first page only, so they are left out of these two).
  const counts = { experience: [0, 0], education: [0, 0] }; // right, total
  const defectsWrong: string[] = [];
  const groups: Record<string, number> = {};
  for (let i = 0; i < items.length; i++) {
    const { truth, group } = items[i] as Item;
    const o = out[i] as Outcome;
    groups[group] = (groups[group] ?? 0) + 1;
    if (truth.defect) {
      defects++;
      const same =
        o.status === truth.expected.status &&
        [...o.reasons].sort().join() === [...truth.expected.reasons].sort().join();
      if (same) defectsRight++;
      else defectsWrong.push(`${truth.id}: ${o.status} ${o.reasons.join('+')}`); // synthetic ids, codes only
      continue;
    }
    regular++;
    if (o.status !== 'PARSED') failed++;
    const d = o.draft ?? {};
    const phones = new Set(
      (d.contacts ?? []).filter((c) => c.type === 'phone').map((c) => c.value),
    );
    const emails = new Set(
      (d.contacts ?? []).filter((c) => c.type === 'email').map((c) => c.value.toLowerCase()),
    );
    const name = d.fullName ?? null;
    const add = (f: number[], tp: number, pred: number, tru: number): void => {
      f[0] = (f[0] as number) + tp;
      f[1] = (f[1] as number) + pred;
      f[2] = (f[2] as number) + tru;
    };
    const truePhones = truth.phones.filter((p) => phones.has(p)).length;
    const trueEmails = truth.emails.filter((e) => emails.has(e)).length;
    add(fields.phone, truePhones, phones.size, truth.phones.length);
    add(fields.email, trueEmails, emails.size, truth.emails.length);
    add(
      fields.name,
      name !== null && name === truth.name ? 1 : 0,
      name ? 1 : 0,
      truth.name ? 1 : 0,
    );
    if (truth.birth) {
      const cut = truth.birth.precision === 'day' ? 10 : truth.birth.precision === 'month' ? 7 : 4;
      const ok = !!d.birthDate && d.birthDate.slice(0, cut) === truth.birth.iso.slice(0, cut);
      add(fields.birthDate, ok ? 1 : 0, d.birthDate ? 1 : 0, 1);
    } else add(fields.birthDate, 0, d.birthDate ? 1 : 0, 0);
    if (items[i]?.kind === 'document') {
      counts.experience[1] = (counts.experience[1] as number) + 1;
      counts.education[1] = (counts.education[1] as number) + 1;
      if ((d.experiences ?? []).length === truth.experienceCount)
        counts.experience[0] = (counts.experience[0] as number) + 1;
      if ((d.educations ?? []).length === truth.educationCount)
        counts.education[0] = (counts.education[0] as number) + 1;
    }
    const contact = truePhones + trueEmails > 0;
    if (contact) phoneOrEmail++;
    if (contact && name !== null && name === truth.name) nameAndContact++;
  }
  const pr = (f: number[]): { precision: number; recall: number } => ({
    precision: pct(f[0] as number, f[1] as number),
    recall: pct(f[0] as number, f[2] as number),
  });
  const ms = out.map((o) => o.ms).sort((a, b) => a - b);
  return {
    schema: 'benchmark-synthetic/1',
    parser: PARSER,
    corpus: { items: items.length, regular, defects, groups, version: CORPUS_VERSION },
    defectsWrong,
    rates: {
      phoneOrEmail: pct(phoneOrEmail, regular),
      nameAndContact: pct(nameAndContact, regular),
      failed: pct(failed, regular),
      defectOutcomes: pct(defectsRight, defects),
    },
    fields: {
      name: pr(fields.name),
      phone: pr(fields.phone),
      email: pr(fields.email),
      birthDate: pr(fields.birthDate),
      experienceCount: {
        accuracy: pct(counts.experience[0] as number, counts.experience[1] as number),
      },
      educationCount: {
        accuracy: pct(counts.education[0] as number, counts.education[1] as number),
      },
    },
    seconds: {
      p50: Math.round((ms[Math.floor(ms.length * 0.5)] ?? 0) / 100) / 10,
      p95: Math.round((ms[Math.floor(ms.length * 0.95)] ?? 0) / 100) / 10,
    },
  };
}

/** Gate failures (empty = pass): P-01 thresholds and no drop > 1 point against the baseline. */
export function gate(
  report: Record<string, unknown>,
  baseline: Record<string, unknown> | null,
): string[] {
  const out: string[] = [];
  const rates = report.rates as Record<string, number>;
  if ((rates.phoneOrEmail ?? 0) < GATE.phoneOrEmail)
    out.push(`phone or email ${rates.phoneOrEmail} % < ${GATE.phoneOrEmail} %`);
  if ((rates.nameAndContact ?? 0) < GATE.nameAndContact)
    out.push(`name + contact ${rates.nameAndContact} % < ${GATE.nameAndContact} %`);
  if ((rates.failed ?? 100) > GATE.failedMax)
    out.push(`FAILED ${rates.failed} % > ${GATE.failedMax} %`);
  if (baseline) {
    const flat = (r: Record<string, unknown>): Record<string, number> => {
      const f: Record<string, number> = {};
      for (const [k, v] of Object.entries(r.rates as Record<string, number>)) f[`rates.${k}`] = v;
      for (const [k, v] of Object.entries(r.fields as Record<string, Record<string, number>>))
        for (const [m, n] of Object.entries(v)) f[`fields.${k}.${m}`] = n;
      return f;
    };
    const now = flat(report);
    for (const [k, was] of Object.entries(flat(baseline))) {
      const v = now[k];
      if (v === undefined) continue;
      const worse = k === 'rates.failed' ? v - was : was - v;
      if (worse > GATE.maxDrop)
        out.push(`${k} ${v} vs baseline ${was} (worse by ${Math.round(worse * 10) / 10} points)`);
    }
  }
  return out;
}

async function main(): Promise<number> {
  const items = corpus();
  log(`corpus: ${items.length} items; parser ${PARSER}; database ${DB}`);
  const backend = await startBackend();
  try {
    await signIn();
    const out: Outcome[] = new Array(items.length);
    let next = 0;
    let doneN = 0;
    // Two at a time: the queue is in-process and an item still PROCESSING after 5 min is swept.
    const worker = async (): Promise<void> => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        try {
          out[i] = await parseOne(items[i] as Item);
        } catch (e) {
          out[i] = {
            status: 'ERROR',
            reasons: [(e as Error).message.slice(0, 60)],
            draft: null,
            ms: 0,
          };
        }
        if (++doneN % 25 === 0) log(`${doneN}/${items.length}`);
      }
    };
    await Promise.all([worker(), worker()]);
    const report = score(items, out);
    mkdirSync(BENCH_DIR, { recursive: true });
    writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    log(`report: ${JSON.stringify({ rates: report.rates, fields: report.fields })}`);
    if (flag('update-baseline')) {
      mkdirSync(join(REPO_ROOT, 'tests/benchmarks/synthetic'), { recursive: true });
      writeFileSync(BASELINE, `${JSON.stringify(report, null, 2)}\n`);
      log(`baseline written: ${BASELINE}`);
    }
    const baseline = existsSync(BASELINE)
      ? (JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, unknown>)
      : null;
    const fails = gate(report, LIMIT > 0 ? null : baseline);
    if (fails.length > 0) {
      for (const f of fails) console.error(`benchmark:synthetic: GATE FAIL ${f}`);
      return 1;
    }
    log('gate PASS');
    return 0;
  } finally {
    backend.kill('SIGTERM');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(
    (c) => process.exit(c),
    (e: unknown) => {
      console.error(`benchmark:synthetic: ${(e as Error).message}`);
      process.exit(2);
    },
  );
}
