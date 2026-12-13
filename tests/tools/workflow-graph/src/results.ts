// Test evidence readers: JUnit XML, Playwright JSON report, flow-trace files.
import type { FlowTrace, Problem, RecordedCall, StepRecord, TestResult } from './model.ts';

const TC_REF = /TC-\d{3}/g;
const REAL_SMOKE_TAG = /@smoke-real\b/;

function tcsIn(text: string): string[] {
  return [...new Set(text.match(TC_REF) ?? [])].sort();
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

function attr(attrs: string, name: string): string {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
  return m ? decodeXml(m[1] as string) : '';
}

/** JUnit XML: one result per `<testcase>`; `<failure>`/`<error>` = failed, `<skipped>` = skipped. */
export function parseJUnit(xml: string, source: string): TestResult[] {
  const out: TestResult[] = [];
  const re = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of xml.matchAll(re)) {
    const attrs = m[1] ?? '';
    const body = m[2] ?? '';
    const title = [attr(attrs, 'classname'), attr(attrs, 'name')]
      .filter((s) => s !== '')
      .join(' › ');
    const status = /<(failure|error)\b/.test(body)
      ? 'failed'
      : /<skipped\b/.test(body)
        ? 'skipped'
        : 'passed';
    out.push({ title, status, tcs: tcsIn(title), realSmoke: REAL_SMOKE_TAG.test(title), source });
  }
  return out;
}

interface PwSuite {
  title?: string;
  suites?: PwSuite[];
  specs?: { title?: string; tags?: string[]; tests?: { status?: string }[] }[];
}

/** Playwright JSON reporter output (`suites` → `specs` → `tests[].status`). */
export function parsePlaywright(report: unknown, source: string): TestResult[] {
  const out: TestResult[] = [];
  const walk = (suite: PwSuite, path: string[]): void => {
    const here = suite.title ? [...path, suite.title] : path;
    for (const spec of suite.specs ?? []) {
      const tags = (spec.tags ?? []).map((t) => (t.startsWith('@') ? t : `@${t}`));
      const title = [...here, spec.title ?? '', ...tags].filter((s) => s !== '').join(' › ');
      for (const t of spec.tests ?? []) {
        const s = t.status;
        const status =
          s === 'expected' || s === 'flaky' ? 'passed' : s === 'skipped' ? 'skipped' : 'failed';
        out.push({
          title,
          status,
          tcs: tcsIn(title),
          realSmoke: REAL_SMOKE_TAG.test(title),
          source,
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  const r = report as { suites?: PwSuite[] };
  for (const s of r.suites ?? []) walk(s, []);
  return out;
}

export function isPlaywrightReport(v: unknown): boolean {
  return typeof v === 'object' && v !== null && Array.isArray((v as { suites?: unknown }).suites);
}

function isCall(v: unknown): v is RecordedCall {
  if (typeof v !== 'object' || v === null) return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.method === 'string' &&
    typeof c.path === 'string' &&
    (c.operationId === null || typeof c.operationId === 'string')
  );
}

function isStepRecord(v: unknown): v is StepRecord {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.flow === 'string' &&
    typeof r.step === 'string' &&
    (r.status === 'passed' || r.status === 'failed') &&
    Array.isArray(r.operations) &&
    r.operations.every(isCall) &&
    typeof r.test === 'string' &&
    typeof r.durationMs === 'number'
  );
}

/** Validates a flow-trace file written by {@link FlowRecorder}. */
export function parseTrace(v: unknown, source: string, problems: Problem[]): FlowTrace | undefined {
  const t = v as Partial<FlowTrace> | null;
  if (
    !t ||
    t.schema !== 'flow-trace/1' ||
    typeof t.test !== 'string' ||
    !Array.isArray(t.steps) ||
    !t.steps.every(isStepRecord) ||
    !Array.isArray(t.unattributed) ||
    !t.unattributed.every(isCall)
  ) {
    problems.push({ rule: 'trace-format', detail: `${source}: not a flow-trace/1 file` });
    return undefined;
  }
  return t as FlowTrace;
}
