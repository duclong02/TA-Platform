import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate, type GenerateResult } from '../src/generate.ts';
import type { FlowTrace, RecordedCall, RunId, StepRecord } from '../src/model.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE = join(HERE, 'fixtures/repo');
export const REPO = resolve(HERE, '../../../..');
export const CLI = join(HERE, '../src/cli.ts');

const made: string[] = [];

/** A writable copy of the fixture repository. */
export function fixtureRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wg-fixture-'));
  cpSync(FIXTURE, dir, { recursive: true });
  made.push(dir);
  return dir;
}

export function cleanup(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

export function edit(root: string, rel: string, fn: (text: string) => string): void {
  const p = join(root, rel);
  writeFileSync(p, fn(readFileSync(p, 'utf8')));
}

const OPS: Record<string, [string, string]> = {
  listItems: ['GET', '/api/v1/items'],
  getItem: ['GET', '/api/v1/items/i1'],
  saveItem: ['PUT', '/api/v1/items/i1'],
  deleteItem: ['DELETE', '/api/v1/items/i1'],
  searchItems: ['POST', '/api/v1/items/search'],
  pollJob: ['GET', '/api/v1/jobs/j1'],
  getJob: ['GET', '/api/v1/jobs/j1/detail'],
  loadForm: ['GET', '/api/v1/form'],
  loadExtra: ['GET', '/api/v1/form/extra'],
  getSession: ['GET', '/api/v1/session'],
  listPositions: ['GET', '/api/v1/positions'],
  openForm: ['GET', '/api/v1/editor'],
  runJob: ['POST', '/api/v1/internal/jobs'],
};

export function call(op: string): RecordedCall {
  const hit = OPS[op];
  if (!hit) return { method: 'GET', path: `/api/v1/${op}`, operationId: null };
  return { method: hit[0], path: hit[1], operationId: op };
}

export function step(
  id: string,
  ops: string[],
  status: 'passed' | 'failed' = 'passed',
  test = 'test',
): StepRecord {
  return {
    flow: id.replace(/\..*$/, ''),
    step: id,
    status,
    operations: ops.map(call),
    test,
    durationMs: 5,
  };
}

let traceNo = 0;
export function addTrace(
  root: string,
  test: string,
  steps: StepRecord[],
  unattributed: string[] = [],
): void {
  const trace: FlowTrace = {
    schema: 'flow-trace/1',
    test,
    steps: steps.map((s) => ({ ...s, test })),
    unattributed: unattributed.map(call),
  };
  const dir = join(root, 'test-results/flow-trace');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `trace-${String(++traceNo).padStart(3, '0')}.json`),
    JSON.stringify(trace),
  );
}

export function addJUnit(
  root: string,
  cases: { name: string; status: 'passed' | 'failed' | 'skipped' }[],
): void {
  const body = cases
    .map((c) =>
      c.status === 'passed'
        ? `<testcase classname="suite" name="${c.name}"/>`
        : `<testcase classname="suite" name="${c.name}">${c.status === 'failed' ? '<failure message="boom"/>' : '<skipped/>'}</testcase>`,
    )
    .join('\n');
  const dir = join(root, 'test-results/junit');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `junit-${String(++traceNo).padStart(3, '0')}.xml`),
    `<?xml version="1.0"?>\n<testsuite>\n${body}\n</testsuite>\n`,
  );
}

export function run(root: string, runId: RunId = 'M1.0'): GenerateResult {
  return generate({ root, run: runId, mermaidScript: '/* mermaid stub */' });
}

export function stepStatus(r: GenerateResult, id: string): string {
  for (const f of r.evaluation?.flows ?? []) {
    for (const s of f.steps) if (s.step.id === id) return s.stub ? `${s.status}+stub` : s.status;
  }
  return 'absent';
}

export function deviationsOf(r: GenerateResult, id: string): string[] {
  for (const f of r.evaluation?.flows ?? []) {
    for (const s of f.steps)
      if (s.step.id === id) return s.deviations.map((d) => `${d.kind}:${d.operation}`);
  }
  return [];
}

export function rules(r: GenerateResult): string[] {
  return [...new Set(r.problems.map((p) => p.rule))].sort();
}
