// T-036 (ADR-0011 round 3, R2-07): the child-process memory table, measured where it matters,
// inside the backend image:
//   node dist/tools/measure-children.js --out /tmp/mem.json [--pages 20]
// Inputs are synthetic and generated at run time (tools/measure/fixtures.ts). Every child is
// started as production starts it (spawnIsolated, the same arguments, CPU/file limits), except
// that `prlimit --as` is left off so the natural VmPeak is seen; each child is also run once WITH
// the production limits, to show it survives them. MALLOC_ARENA_MAX=2 (production) and unset are
// both measured. Peaks are sampled every 50 ms (tools/measure/sampler.ts).
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { convertToPdf, sofficeArgs, writeLockedProfile } from '../parsing/convert/convert.js';
import { tesseractArgs } from '../parsing/extract/ocr.js';
import { pdftoppmArgs } from '../parsing/extract/pdf-tools.js';
import { PDFTOPPM, SOFFICE, TESSERACT } from '../parsing/isolation/limits.js';
import {
  failureKind,
  spawnIsolated,
  withPrivateDir,
  type ChildLimits,
} from '../parsing/isolation/spawn-isolated.js';
import { pdfFromJpegs } from '../uploads/combine/jpeg-pdf.js';
import {
  COMBINE_LIMITS,
  COMBINE_RSS_BYTES,
  HEADER_LIMITS,
  HEADER_RSS_BYTES,
  headerArgs,
  vipsThumbnailArgs,
} from '../uploads/combine/photo-tools.js';
import { JPEG_QUALITY, LONG_SIDE } from '../uploads/combine/combine.service.js';
import { MARKER, cvDocx } from './measure/fixtures.js';
import { SAMPLE_MS, sampleChildren } from './measure/sampler.js';

const run = promisify(execFile);
const MIB = 1024 * 1024;
/** Keep `prlimit --as` only while valid peaks stay below this share of it (R2-07). */
const HEADROOM = 0.7;
const TIMEOUT_MS = 120_000;

type ChildName = 'header (node)' | 'vips' | 'soffice' | 'pdftoppm' | 'tesseract';

/** The production memory limit of each child: `--as` (virtual) or the RSS watchdog. */
const MEMORY_LIMIT: Record<ChildName, { kind: 'as' | 'rss'; bytes: number }> = {
  'header (node)': { kind: 'rss', bytes: HEADER_RSS_BYTES },
  vips: { kind: 'rss', bytes: COMBINE_RSS_BYTES },
  soffice: { kind: 'as', bytes: SOFFICE.limits.asBytes as number },
  pdftoppm: { kind: 'as', bytes: PDFTOPPM.limits.asBytes as number },
  tesseract: { kind: 'as', bytes: TESSERACT.limits.asBytes as number },
};

interface Row {
  scenario: string;
  child: ChildName;
  mallocArenaMax: 2 | null;
  calls: number;
  failed: number;
  samples: number;
  maxProcessVmPeakMiB: number;
  groupVmPeakMiB: number;
  groupVmHwmMiB: number;
  meanMs: number;
  maxMs: number;
  /** arena=2 only: the first call repeated with the production limits. */
  withProductionLimits?: 'ok' | string;
}

interface Call {
  child: ChildName;
  tool: string;
  limits: ChildLimits;
  rssLimitBytes?: number;
  /** Prepares the private dir and returns the tool's arguments. */
  args: (dir: string) => Promise<string[]> | string[];
}

const mib = (bytes: number): number => Math.round((bytes / MIB) * 10) / 10;

async function invoke(
  call: Call,
  arena: 2 | null,
  limits: ChildLimits,
  rssLimitBytes?: number,
): Promise<{ failure: string | null; ms: number; peaks: Awaited<ReturnType<typeof peaksOf>> }> {
  return withPrivateDir(async (dir) => {
    const args = await call.args(dir);
    // spawnIsolated always sets MALLOC_ARENA_MAX=2; `env -u` removes it for the other variant.
    const [tool, argv] =
      arena === 2
        ? [call.tool, args]
        : ['env', ['-u', 'MALLOC_ARENA_MAX', call.tool, ...args] as string[]];
    const t0 = performance.now();
    const peaks = await peaksOf(() =>
      spawnIsolated(tool, argv, { dir, timeoutMs: TIMEOUT_MS, limits, rssLimitBytes }),
    );
    return {
      failure: failureKind(peaks.result),
      ms: Math.round(performance.now() - t0),
      peaks,
    };
  });
}

const peaksOf = sampleChildren<Awaited<ReturnType<typeof spawnIsolated>>>;

async function measure(scenario: string, calls: Call[]): Promise<Row[]> {
  const rows: Row[] = [];
  const children = [...new Set(calls.map((c) => c.child))];
  for (const arena of [2, null] as const) {
    for (const child of children) {
      const mine = calls.filter((c) => c.child === child);
      const row: Row = {
        scenario,
        child,
        mallocArenaMax: arena,
        calls: mine.length,
        failed: 0,
        samples: 0,
        maxProcessVmPeakMiB: 0,
        groupVmPeakMiB: 0,
        groupVmHwmMiB: 0,
        meanMs: 0,
        maxMs: 0,
      };
      let total = 0;
      for (const call of mine) {
        const r = await invoke(call, arena, { ...call.limits, asBytes: undefined });
        if (r.failure !== null) row.failed += 1;
        const p = r.peaks.peaks;
        row.samples += p.samples;
        row.maxProcessVmPeakMiB = Math.max(row.maxProcessVmPeakMiB, mib(p.maxProcessVmPeakBytes));
        row.groupVmPeakMiB = Math.max(row.groupVmPeakMiB, mib(p.groupVmPeakBytes));
        row.groupVmHwmMiB = Math.max(row.groupVmHwmMiB, mib(p.groupVmHwmBytes));
        row.maxMs = Math.max(row.maxMs, r.ms);
        total += r.ms;
      }
      row.meanMs = Math.round(total / mine.length);
      if (arena === 2) {
        const first = mine[0] as Call;
        const r = await invoke(first, arena, first.limits, first.rssLimitBytes);
        row.withProductionLimits = r.failure ?? 'ok';
      }
      rows.push(row);
      console.error(`measured ${scenario} / ${child} / arena=${arena ?? 'unset'}`);
    }
  }
  return rows;
}

// --- calls, one per child process production would start ---

const header = (file: string): Call => ({
  child: 'header (node)',
  tool: process.execPath,
  limits: HEADER_LIMITS,
  rssLimitBytes: HEADER_RSS_BYTES,
  args: () => headerArgs(file),
});

const thumbnail = (file: string): Call => ({
  child: 'vips',
  tool: 'vips',
  limits: COMBINE_LIMITS,
  rssLimitBytes: COMBINE_RSS_BYTES,
  args: (dir) =>
    vipsThumbnailArgs(file, join(dir, 'out.jpg'), {
      longSide: LONG_SIDE,
      quality: JPEG_QUALITY,
    }),
});

const soffice = (docx: string): Call => ({
  child: 'soffice',
  tool: 'soffice',
  limits: SOFFICE.limits,
  args: async (dir) => {
    await copyFile(docx, join(dir, 'in.docx'));
    return sofficeArgs(await writeLockedProfile(dir), join(dir, 'out'), join(dir, 'in.docx'));
  },
});

const render = (pdf: string, page: number, dpi: number): Call => ({
  child: 'pdftoppm',
  tool: 'pdftoppm',
  limits: PDFTOPPM.limits,
  args: (dir) => pdftoppmArgs(pdf, page, dpi, join(dir, 'p')),
});

const ocr = (image: string): Call => ({
  child: 'tesseract',
  tool: 'tesseract',
  limits: TESSERACT.limits,
  args: () => tesseractArgs(image),
});

// --- synthetic inputs ---

interface Inputs {
  jpeg40: string;
  /** null = this machine has no HEVC encoder, so the HEIC input cannot be made. */
  heic40: string | null;
  photos12: string[];
  docx: string;
  scanPdf: string;
  /** Page images of the scan per dpi, for tesseract (as pdftoppm renders them in production). */
  pageImages: Map<number, string[]>;
  sizes: Record<string, number>;
}

const DPIS = [200, 300] as const;

async function resize(from: string, to: string, width: number, height: number): Promise<void> {
  await run('vips', [
    'thumbnail',
    from,
    to,
    String(width),
    '--height',
    `${height}`,
    '--size',
    'force',
  ]);
}

async function inputs(dir: string, pages: number): Promise<Inputs> {
  // The scan: pages of text laid out by LibreOffice, rasterised at 300 dpi, one image per page.
  const textPdf = join(dir, 'text.pdf');
  await writeFile(textPdf, await convertToPdf(cvDocx({ pages, linesPerPage: 24 }), 'docx'));
  const pagePrefix = join(dir, 'raster');
  await run('pdftoppm', [
    '-r',
    '300',
    '-jpeg',
    '-f',
    '1',
    '-l',
    String(pages),
    textPdf,
    pagePrefix,
  ]);
  const pad = String(pages).length;
  const rasters = Array.from(
    { length: pages },
    (_, i) => `${pagePrefix}-${String(i + 1).padStart(pad, '0')}.jpg`,
  );
  const scanPdf = join(dir, 'scan.pdf');
  await writeFile(scanPdf, pdfFromJpegs(await Promise.all(rasters.map((f) => readFile(f)))));

  const first = rasters[0] as string;
  const jpeg40 = join(dir, 'jpeg40.jpg');
  await resize(first, jpeg40, 7300, 5479); // 39,996,700 pixels, just under the 40 MP cap
  const heicPath = join(dir, 'heic40.heic');
  const heic40 = await run('vips', ['copy', jpeg40, `${heicPath}[compression=hevc,Q=70]`]).then(
    () => heicPath,
    () => null,
  );
  const photo12 = join(dir, 'photo12.jpg');
  await resize(first, photo12, 3000, 4000);
  const photos12 = Array.from({ length: 10 }, (_, i) => join(dir, `photo-${i}.jpg`));
  await Promise.all(photos12.map((f) => copyFile(photo12, f)));

  const docx = join(dir, 'large.docx');
  await writeFile(docx, cvDocx({ pages, imagePixels: 385 }));

  const pageImages = new Map<number, string[]>();
  for (const dpi of DPIS) {
    const out = join(dir, `dpi${dpi}`);
    await mkdir(out);
    await run('pdftoppm', ['-r', `${dpi}`, '-gray', '-png', scanPdf, join(out, 'p')]);
    pageImages.set(
      dpi,
      Array.from({ length: pages }, (_, i) =>
        join(out, `p-${String(i + 1).padStart(pad, '0')}.png`),
      ),
    );
  }

  const sizes: Record<string, number> = {};
  for (const [name, file] of Object.entries({ jpeg40, heic40, photo12, docx, scanPdf }))
    if (file !== null) sizes[name] = (await stat(file)).size;
  return { jpeg40, heic40, photos12, docx, scanPdf, pageImages, sizes };
}

async function version(tool: string, args: string[]): Promise<string> {
  try {
    const r = await run(tool, args);
    return (r.stdout + r.stderr).trim().split('\n')[0] as string;
  } catch {
    return 'not available';
  }
}

async function osName(): Promise<string> {
  const s = await readFile('/etc/os-release', 'utf8').catch(() => '');
  return /^PRETTY_NAME="?([^"\n]*)/m.exec(s)?.[1] ?? 'unknown';
}

export function decisions(rows: readonly Row[]) {
  return (Object.keys(MEMORY_LIMIT) as ChildName[]).flatMap((child) => {
    const mine = rows.filter((r) => r.child === child && r.mallocArenaMax === 2);
    if (mine.length === 0) return [];
    const { kind, bytes } = MEMORY_LIMIT[child];
    const peak = Math.max(
      ...mine.map((r) => (kind === 'as' ? r.maxProcessVmPeakMiB : r.groupVmHwmMiB)),
    );
    const share = peak / mib(bytes);
    const survived = mine.every((r) => r.failed === 0 && r.withProductionLimits === 'ok');
    const seen = mine.some((r) => r.samples > 0);
    const limit = kind === 'as' ? 'prlimit --as' : 'the RSS watchdog';
    return [
      {
        child,
        limit: kind === 'as' ? 'prlimit --as (VmPeak)' : 'RSS watchdog (VmHWM)',
        limitMiB: mib(bytes),
        worstPeakMiB: peak,
        percentOfLimit: Math.round(share * 100),
        verdict: !seen
          ? 'not sampled'
          : survived && share < HEADROOM
            ? `keep ${limit}`
            : `over 70% or failed: change ${limit} (ADR-0011 fallback)`,
      },
    ];
  });
}

function table(rows: readonly Row[]): string {
  const head =
    '| scenario | child | arena | calls (failed) | VmPeak max proc MiB | VmPeak group MiB | VmHWM group MiB | mean ms | with limits |\n' +
    '|---|---|---|---|---|---|---|---|---|';
  const lines = rows.map(
    (r) =>
      `| ${r.scenario} | ${r.child} | ${r.mallocArenaMax ?? 'unset'} | ${r.calls} (${r.failed}) | ` +
      `${r.samples ? r.maxProcessVmPeakMiB : 'n/a'} | ${r.samples ? r.groupVmPeakMiB : 'n/a'} | ` +
      `${r.samples ? r.groupVmHwmMiB : 'n/a'} | ${r.meanMs} | ${r.withProductionLimits ?? '-'} |`,
  );
  return [head, ...lines].join('\n');
}

function argOf(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<number> {
  const out = argOf('--out');
  const pages = Number(argOf('--pages') ?? '20');
  if (out === undefined || !Number.isInteger(pages) || pages < 1 || pages > 20) {
    console.error('usage: measure-children --out <file.json> [--pages 1..20]');
    return 2;
  }
  const dir = await mkdtemp(join(tmpdir(), 'tahub-measure-'));
  try {
    console.error(`generating synthetic inputs (${MARKER}) ...`);
    const i = await inputs(dir, pages);
    const skipped = i.heic40 === null ? ['40 MP HEIC: no HEVC encoder on this machine'] : [];
    const rows = [
      ...(i.heic40 === null
        ? []
        : await measure('40 MP HEIC', [header(i.heic40), thumbnail(i.heic40)])),
      ...(await measure('40 MP JPEG', [header(i.jpeg40), thumbnail(i.jpeg40)])),
      ...(await measure(
        '10-photo combine (12 MP)',
        i.photos12.flatMap((f) => [header(f), thumbnail(f)]),
      )),
      ...(await measure(`${pages}-page DOCX`, [soffice(i.docx)])),
    ];
    for (const dpi of DPIS) {
      const images = i.pageImages.get(dpi) as string[];
      rows.push(
        ...(await measure(
          `${pages}-page scan at ${dpi} dpi`,
          images.flatMap((image, p) => [render(i.scanPdf, p + 1, dpi), ocr(image)]),
        )),
      );
    }
    const report = {
      data: MARKER,
      generatedAt: new Date().toISOString(),
      machine: {
        os: await osName(),
        node: process.version,
        arch: process.arch,
        cpus: availableParallelism(),
        memoryMiB: Math.round(totalmem() / MIB),
      },
      tools: {
        vips: await version('vips', ['--version']),
        soffice: await version('soffice', ['--version']),
        tesseract: await version('tesseract', ['--version']),
        pdftoppm: await version('pdftoppm', ['-v']),
      },
      sampleMs: SAMPLE_MS,
      pages,
      inputBytes: i.sizes,
      skipped,
      rows,
      decisions: decisions(rows),
    };
    await writeFile(out, JSON.stringify(report, null, 2) + '\n');
    console.log(table(rows));
    console.log('\ndecisions (arena=2, the production setting):');
    for (const d of report.decisions)
      console.log(
        `- ${d.child}: ${d.worstPeakMiB} MiB of ${d.limitMiB} MiB ${d.limit} (${d.percentOfLimit}%) -> ${d.verdict}`,
      );
    for (const s of skipped) console.log(`SKIPPED ${s}`);
    console.log(`\nreport written to ${out}`);
    if (skipped.length > 0) return 1;
    // A valid synthetic input that a child cannot process is a finding, not a measurement.
    return rows.some((r) => r.failed > 0 || (r.withProductionLimits ?? 'ok') !== 'ok') ? 1 : 0;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`measure-children: ${(e as Error).message}`);
    process.exit(2);
  },
);
