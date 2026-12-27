// TC-068 (parse result time) and TC-070 (parse finishes although the client has gone), T-055.
//   pnpm perf:parse -- --env local|stg [--n 100] [--burst 10] [--interval 5s] [--tc070 10]
//                      [--idle 0s] [--seed N]
// P-02 mix: 80% text PDF, 5% DOC/DOCX, 15% scans and photo captures (one capture of 10 photos).
// Time is measured from the completeCvUpload response to the first getParseItem that is not
// PROCESSING; the bytes transfer is outside. On staging, --idle waits before the first upload so
// the service scales to zero. All files are generated synthetic data.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { uniquePdf } from '../../../tools/synthdata/src/e2e-files.ts';
import { REPO_ROOT } from '../env.ts';
import {
  machine,
  mixOf,
  openApi,
  parseArgs,
  percentile,
  perfDatabaseUrl,
  report,
  round,
  sessionCookie,
  table,
  withDb,
  type Api,
} from './lib.ts';

type Group = 'text PDF' | 'DOC/DOCX' | 'scanned PDF (OCR)' | 'photo capture (OCR)';

interface Upload {
  group: Group;
  kind: 'document' | 'photos';
  files: { bytes: Buffer; ext: string; mime: string }[];
}

interface Result {
  group: Group;
  photos: number;
  itemId: string;
  completeMs: number;
  /** completeCvUpload response -> first answer that is not PROCESSING. */
  parseMs: number;
  status: string;
  reasons: string[];
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpg: 'image/jpeg',
};
const GIVE_UP_MS = 300_000;
const POLL_MS = 500;

function synthdata(...args: string[]): void {
  execFileSync(
    process.execPath,
    [join(REPO_ROOT, 'tests/tools/synthdata/src/cli.ts'), ...args.map(String)],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
}

function filesIn(dir: string, pattern: RegExp): Buffer[] {
  return readdirSync(dir)
    .filter((f) => pattern.test(f))
    .sort()
    .map((f) => readFileSync(join(dir, f)));
}

function need<T>(list: T[], count: number, what: string): T[] {
  if (list.length < count) throw new Error(`generator gave ${list.length} ${what}, need ${count}`);
  return list.slice(0, count);
}

/**
 * Generates the upload set in `root`. `tag` makes every PDF new, `seed` every other file (the
 * backend de-duplicates by SHA-256, so a repeated file would not be parsed again).
 */
function generate(
  root: string,
  seed: number,
  counts: ReturnType<typeof mixOf>,
  tenPhotos: boolean,
): Upload[] {
  const dir = (name: string): string => {
    const d = join(root, name);
    mkdirSync(d);
    return d;
  };
  const doc = (group: Group, bytes: Buffer, ext: string): Upload => ({
    group,
    kind: 'document',
    files: [
      {
        bytes: ext === 'pdf' ? uniquePdf(bytes, `perf ${seed}`) : bytes,
        ext,
        mime: MIME[ext]!,
      },
    ],
  });
  const uploads: Upload[] = [];
  const cvs = (name: string, count: number, s: number, format: string, layer: string): string => {
    const out = dir(name);
    synthdata(
      'cvs',
      '--count',
      String(count),
      '--seed',
      String(s),
      '--formats',
      format,
      '--text-layer',
      layer,
      '--out',
      out,
    );
    return out;
  };
  if (counts.text) {
    const d = cvs('text', counts.text, seed, 'pdf', 'present');
    for (const b of need(filesIn(d, /\.pdf$/), counts.text, 'text PDFs'))
      uploads.push(doc('text PDF', b, 'pdf'));
  }
  if (counts.office) {
    const nDoc = Math.floor(counts.office / 2.5);
    const nDocx = counts.office - nDoc;
    const x = cvs('docx', nDocx, seed + 1, 'docx', 'present');
    for (const b of need(filesIn(x, /\.docx$/), nDocx, 'DOCX'))
      uploads.push(doc('DOC/DOCX', b, 'docx'));
    if (nDoc) {
      // The generator writes .doc for index % 6 == 3 only.
      const d = cvs('doc', 6 * nDoc, seed + 2, 'doc', 'present');
      for (const b of need(filesIn(d, /\.doc$/), nDoc, 'DOC'))
        uploads.push(doc('DOC/DOCX', b, 'doc'));
    }
  }
  if (counts.scan) {
    const d = cvs('scan', counts.scan, seed + 3, 'pdf', 'absent');
    for (const b of need(filesIn(d, /\.pdf$/), counts.scan, 'scans'))
      uploads.push(doc('scanned PDF (OCR)', b, 'pdf'));
  }
  if (counts.photo) {
    const big = tenPhotos && counts.photo > 1;
    const total = counts.photo - (big ? 1 : 0) + (big ? 10 : 0);
    const from = cvs('photo-src', total, seed + 4, 'pdf', 'absent');
    const out = dir('photos');
    synthdata('photos', '--from', from, '--seed', String(seed), '--out', out);
    const shots = need(filesIn(out, /-photo-o\d\.jpg$/), total, 'photos').map((bytes) => ({
      bytes,
      ext: 'jpg',
      mime: MIME.jpg!,
    }));
    const group = 'photo capture (OCR)';
    if (big) uploads.push({ group, kind: 'photos', files: shots.splice(0, 10) });
    for (const shot of shots) uploads.push({ group, kind: 'photos', files: [shot] });
  }
  return uploads;
}

/** Spreads the groups evenly over the sequence, deterministically. */
function interleave(uploads: Upload[]): Upload[] {
  const size = new Map<Group, number>();
  for (const u of uploads) size.set(u.group, (size.get(u.group) ?? 0) + 1);
  const seen = new Map<Group, number>();
  return uploads
    .map((u) => {
      const i = seen.get(u.group) ?? 0;
      seen.set(u.group, i + 1);
      return { u, at: (i + 0.5) / size.get(u.group)! };
    })
    .sort((a, b) => a.at - b.at)
    .map((x) => x.u);
}

async function call<T>(
  api: Api,
  cookie: string,
  method: 'GET' | 'POST',
  path: string,
  expected: number[],
  body?: unknown,
): Promise<T> {
  const r = await fetch(`${api.base}/api/v1${path}`, {
    method,
    headers: {
      ...api.headers,
      Cookie: cookie,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  if (!expected.includes(r.status)) throw new Error(`${method} ${path}: ${r.status} ${text}`);
  return JSON.parse(text) as T;
}

/** createCvUpload, PUT, completeCvUpload. */
async function send(
  api: Api,
  cookie: string,
  u: Upload,
  name: string,
): Promise<{ itemId: string; completeMs: number; completedAt: number }> {
  const up = await call<{
    uploadId: string;
    targets: { index: number; url: string; headers: Record<string, string> }[];
  }>(api, cookie, 'POST', '/cv-uploads', [201], {
    kind: u.kind,
    files: u.files.map((f, i) => ({
      fileName: `${name}-${i}.${f.ext}`,
      mimeType: f.mime,
      sizeBytes: f.bytes.length,
    })),
    consentSource: 'job_portal',
  });
  for (const t of up.targets) {
    const headers = Object.fromEntries(
      Object.entries(t.headers).filter(([k]) => k.toLowerCase() !== 'content-length'),
    );
    const put = await fetch(t.url, {
      method: 'PUT',
      headers,
      body: new Uint8Array(u.files[t.index]!.bytes),
    });
    if (put.status >= 300) throw new Error(`storage PUT ${put.status}`);
  }
  const t0 = performance.now();
  const done = await call<{ parseItemId: string; outcome: string }>(
    api,
    cookie,
    'POST',
    `/cv-uploads/${up.uploadId}/complete`,
    [202],
  );
  const completedAt = Date.now();
  return { itemId: done.parseItemId, completeMs: performance.now() - t0, completedAt };
}

interface Item {
  status: string;
  reasons: { code: string }[];
}

async function uploadAndWait(api: Api, cookie: string, u: Upload, name: string): Promise<Result> {
  const sent = await send(api, cookie, u, name);
  const t0 = performance.now();
  for (;;) {
    const item = await call<Item>(api, cookie, 'GET', `/parse-items/${sent.itemId}`, [200]);
    const ms = performance.now() - t0;
    if (item.status !== 'PROCESSING' || ms > GIVE_UP_MS) {
      return {
        group: u.group,
        photos: u.kind === 'photos' ? u.files.length : 0,
        itemId: sent.itemId,
        completeMs: sent.completeMs,
        parseMs: ms,
        status: item.status,
        reasons: item.reasons.map((r) => r.code),
      };
    }
    await sleep(POLL_MS);
  }
}

const seconds = (ms: number): number => round(ms / 1000, 1);

function row(label: string, r: Result[]): (string | number)[] {
  const ms = r.map((x) => x.parseMs);
  return [
    label,
    r.length,
    seconds(percentile(ms, 50)),
    seconds(percentile(ms, 95)),
    seconds(Math.max(...ms)),
    r.filter((x) => x.status === 'PARSED').length,
    r.filter((x) => x.status === 'FAILED').length,
    r.filter((x) => x.status === 'PROCESSING').length,
  ];
}

const HEAD = ['uploads', 'count', 'p50 s', 'p95 s', 'max s', 'PARSED', 'FAILED', 'still running'];

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2), [
    'n',
    'burst',
    'interval',
    'tc070',
    'idle',
    'seed',
  ]);
  const n = args.num('n', 100);
  const burstSize = args.num('burst', 10);
  const interval = args.seconds('interval', 5);
  const scaleRuns = args.num('tc070', 10);
  const idle = args.seconds('idle', 0);
  const seed = args.num('seed', Math.floor(Date.now() / 1000) % 1_000_000);
  const dbUrl = perfDatabaseUrl(args.env);

  const root = mkdtempSync(join(tmpdir(), 'tahub-perf-files-'));
  let api: Api | undefined;
  try {
    console.log('perf:parse: generating synthetic files');
    const set = (name: string, count: number, offset: number, tenPhotos: boolean): Upload[] => {
      const d = join(root, name);
      mkdirSync(d);
      return interleave(generate(d, seed + offset, mixOf(count), tenPhotos));
    };
    const first = set('first', 1, 0, false);
    const stream = set('stream', n, 10, true);
    const burst = set('burst', burstSize, 20, false);
    const gone = set('tc070', scaleRuns, 30, false);

    const cookie = await sessionCookie(dbUrl);
    api = await openApi(args.env);
    if (idle) {
      console.log(`perf:parse: idle for ${idle} s before the first upload`);
      await sleep(idle * 1000);
    }
    const a = api;
    const firstResult = await uploadAndWait(a, cookie, first[0]!, 'perf-first');

    console.log(`perf:parse: ${stream.length} uploads, one every ${interval} s`);
    const start = performance.now();
    const running: Promise<Result>[] = [];
    for (const [i, u] of stream.entries()) {
      await sleep(Math.max(0, start + i * interval * 1000 - performance.now()));
      const p = uploadAndWait(a, cookie, u, `perf-${i}`);
      p.catch(() => {});
      running.push(p);
    }
    const results = await Promise.all(running);

    console.log(`perf:parse: burst of ${burst.length}`);
    const burstStart = performance.now();
    const burstResults = await Promise.all(
      burst.map((u, i) => uploadAndWait(a, cookie, u, `perf-burst-${i}`)),
    );
    const burstWall = performance.now() - burstStart;

    // TC-070: the client closes after completeCvUpload; nothing asks about the item until later.
    console.log(`perf:parse: TC-070, ${gone.length} uploads without reading the result`);
    const sent: { itemId: string; completedAt: number }[] = [];
    for (const [i, u] of gone.entries()) {
      sent.push(await send(a, cookie, u, `perf-gone-${i}`));
      await sleep(10_000);
    }
    await sleep(60_000);
    const rows = await withDb(dbUrl, (db) =>
      db.query<{ id: string; status: string; finished_at: Date | null; took_ms: string | null }>(
        `SELECT id, status::text, finished_at,
                extract(epoch FROM finished_at - processing_started_at) * 1000 AS took_ms
         FROM parse_items WHERE id = ANY($1::uuid[])`,
        [sent.map((s) => s.itemId)],
      ),
    );
    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    const took: number[] = [];
    let within = 0;
    let after = 0;
    for (const s of sent) {
      const r = byId.get(s.itemId);
      if (!r?.finished_at || r.took_ms === null) continue;
      const ms = Number(r.took_ms);
      took.push(ms);
      if (ms <= 60_000) within++;
      if (r.finished_at.getTime() > s.completedAt) after++;
    }

    const all = [firstResult, ...results, ...burstResults];
    const parserErrors = all.filter((r) => r.reasons.includes('PARSER_ERROR')).length;
    const failedReasons = new Map<string, number>();
    for (const r of all)
      if (r.status === 'FAILED') {
        const key = `${r.group}: ${r.reasons.join('+')}`;
        failedReasons.set(key, (failedReasons.get(key) ?? 0) + 1);
      }
    const p95 = percentile(
      results.map((r) => r.parseMs),
      95,
    );
    const groups = [...new Set(results.map((r) => r.group))].sort();
    const ocr = results.filter((r) => r.group.includes('OCR'));
    const ten = results.find((r) => r.photos === 10);
    const completeMs = results.map((r) => r.completeMs);
    const metP95 = p95 <= 60_000 && results.every((r) => r.status !== 'PROCESSING');
    const metGone = gone.length === 0 || within / gone.length >= 0.95;

    const body = [
      args.env === 'local'
        ? 'Local differences from the gate: the in-process queue starts every job at once (staging: Cloud Tasks, 3 dispatches, ADR-0009), local file storage instead of R2, no scale-to-zero (the "first upload" is the first one after the backend process started), and the machine below instead of Cloud Run.'
        : `Idle before the first upload: ${idle} s. Confirm in Cloud Run that the instance count was 0.`,
      await machine(dbUrl),
      `Files: synthetic (generator seed ${seed}). Stream: ${results.length} uploads, one every ${interval} s; then a burst of ${burstResults.length} at once. Polling every ${POLL_MS} ms (adds up to that much to each time).`,
      table(HEAD, [
        row('first upload after start/idle', [firstResult]),
        ...groups.map((g) =>
          row(
            g,
            results.filter((r) => r.group === g),
          ),
        ),
        ...(ocr.length ? [row('OCR cases together', ocr)] : []),
        row('**stream, all**', results),
        ...(burstResults.length ? [row('burst (reported apart)', burstResults)] : []),
      ]),
      `Burst wall time until the last result: ${seconds(burstWall)} s.`,
      `completeCvUpload response: p50 ${round(percentile(completeMs, 50))} ms, p95 ${round(percentile(completeMs, 95))} ms${ten ? `; the 10-photo capture: **${round(ten.completeMs)} ms** to answer, then ${seconds(ten.parseMs)} s to parse (${ten.status})` : ''}.`,
      failedReasons.size
        ? `FAILED items by reason: ${[...failedReasons].map(([k, v]) => `${k} x${v}`).join('; ')}.`
        : 'No FAILED items.',
      `Result against T-02 (p95 <= 60 s, stream): **${metP95 ? 'met' : 'NOT met'}** (p95 ${seconds(p95)} s). PARSER_ERROR items: ${parserErrors}.`,
      `TC-070 (${gone.length} uploads, no request for the item after completeCvUpload, read once 60 s after the last): ${took.length} finished, ${within} within 60 s (max ${seconds(Math.max(0, ...took))} s), ${after} finished after the completeCvUpload response had arrived. **${metGone ? 'met' : 'NOT met'}** (>= 95% within 60 s).`,
    ].join('\n\n');
    const file = report(args.env, 'TC-068 and TC-070: parse time', body);
    console.log(body);
    console.log(`perf:parse: written to ${file}`);
    return metP95 && metGone && parserErrors === 0 ? 0 : 1;
  } finally {
    await api?.stop();
    rmSync(root, { recursive: true, force: true });
  }
}

process.exit(await main());
