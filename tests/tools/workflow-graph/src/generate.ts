// Loads every input from a repository root, runs the checks and builds the output files.
// Read-only: nothing is written here (the CLI writes the returned files).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { checkConsistency } from './check.ts';
import { parseContract } from './contract.ts';
import {
  parseInteractions,
  parsePlanTasks,
  parseRequirementSections,
  parseRequirementTables,
  parseState,
  parseTestPlan,
} from './docs.ts';
import { evaluate, type Evaluation } from './evaluate.ts';
import { parseFlows, resolveFlows } from './flows.ts';
import type { Inputs, LoadedTrace, Problem, RunId, TestResult } from './model.ts';
import {
  renderDeviations,
  renderFlow,
  renderHarness,
  renderIndex,
  renderOverview,
  renderSummary,
  renderTraceability,
  type Diagram,
} from './render.ts';
import { isPlaywrightReport, parseJUnit, parsePlaywright, parseTrace } from './results.ts';

/** Input paths, relative to the root. Defaults match the repository layout. */
export const DEFAULT_PATHS = {
  flows: 'docs/requirements/flows.yaml',
  planned: 'docs/requirements/flows.planned.yaml',
  interactions: 'docs/requirements/interactions.md',
  contract: 'contracts/openapi.yaml',
  testPlan: 'docs/test/TEST_PLAN.md',
  requirements: 'docs/requirements/REQUIREMENTS.md',
  backend: 'docs/requirements/backend.md',
  frontend: 'docs/requirements/frontend.md',
  plan: 'docs/plan/IMPLEMENTATION_PLAN.md',
  state: 'docs/harness/STATE.md',
  results: 'test-results',
  traces: 'test-results/flow-trace',
  stepIds: 'tests/tools/workflow-graph/src/step-ids.ts',
};
export type InputPaths = typeof DEFAULT_PATHS;

export interface LoadOptions {
  root: string;
  paths?: Partial<InputPaths>;
  /** Use flows.planned.yaml for operationIds that flows.yaml leaves empty (default true). */
  usePlanned?: boolean;
}

function read(root: string, rel: string, problems: Problem[], required = true): string | undefined {
  const p = join(root, rel);
  if (!existsSync(p)) {
    if (required) problems.push({ rule: 'input-missing', detail: `${rel} not found` });
    return undefined;
  }
  return readFileSync(p, 'utf8');
}

function listFiles(dir: string, skip: string | undefined): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (skip !== undefined && p === skip) continue;
      if (statSync(p).isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(dir);
  return out;
}

function posix(p: string): string {
  return p.split(sep).join('/');
}

export function loadInputs(opts: LoadOptions): { inputs: Inputs; problems: Problem[] } {
  const paths: InputPaths = { ...DEFAULT_PATHS, ...opts.paths };
  const root = opts.root;
  const problems: Problem[] = [];

  const mainRaw = parseFlows(
    read(root, paths.flows, problems) ?? 'flows: []',
    paths.flows,
    problems,
  );
  const plannedText =
    opts.usePlanned === false ? undefined : read(root, paths.planned, problems, false);
  const plannedRaw =
    plannedText === undefined ? undefined : parseFlows(plannedText, paths.planned, problems);
  const { flows, operationIdSource } = resolveFlows(mainRaw, plannedRaw, problems);

  const contract = parseContract(read(root, paths.contract, problems) ?? '{}', problems);
  const interactionSteps = parseInteractions(read(root, paths.interactions, problems) ?? '');
  const { testCases, slices } = parseTestPlan(read(root, paths.testPlan, problems) ?? '', problems);

  const reqTables = parseRequirementTables(read(root, paths.requirements, problems) ?? '');
  const be = parseRequirementSections(read(root, paths.backend, problems) ?? '');
  const fe = parseRequirementSections(read(root, paths.frontend, problems) ?? '');
  const requirementIds = new Set([...reqTables.ids, ...be.ids, ...fe.ids]);
  const requirementUnits = [...reqTables.units, ...be.units, ...fe.units];

  const tasks = parsePlanTasks(read(root, paths.plan, problems, false) ?? '');
  const harness = parseState(read(root, paths.state, problems, false) ?? '');

  const tracesDir = join(root, paths.traces);
  const results: TestResult[] = [];
  for (const file of listFiles(join(root, paths.results), tracesDir)) {
    const rel = posix(relative(root, file));
    if (file.endsWith('.xml')) results.push(...parseJUnit(readFileSync(file, 'utf8'), rel));
    else if (file.endsWith('.json')) {
      let doc: unknown;
      try {
        doc = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        continue;
      }
      if (isPlaywrightReport(doc)) results.push(...parsePlaywright(doc, rel));
    }
  }
  const traces: LoadedTrace[] = [];
  for (const file of listFiles(tracesDir, undefined)) {
    if (!file.endsWith('.json')) continue;
    const rel = posix(relative(root, file));
    let doc: unknown;
    try {
      doc = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      problems.push({ rule: 'trace-format', detail: `${rel}: not valid JSON` });
      continue;
    }
    const t = parseTrace(doc, rel, problems);
    if (t) traces.push({ ...t, source: rel });
  }

  const inputs: Inputs = {
    flows,
    operationIdSource,
    interactionSteps,
    contract,
    testCases,
    requirementIds,
    requirementUnits,
    slices,
    tasks,
    harness,
    results,
    traces,
  };
  const stepIds = read(root, paths.stepIds, problems, false);
  if (stepIds !== undefined) inputs.stepIdsSource = stepIds;
  return { inputs, problems };
}

export interface GenerateResult {
  /** Errors: when there is one, nothing is built. */
  problems: Problem[];
  warnings: Problem[];
  evaluation?: Evaluation;
  /** Output files keyed by path relative to the output folder. Empty when problems exist. */
  files: Map<string, string>;
}

/** Consistency only (PR mode): load and check, build nothing. */
export function checkOnly(opts: LoadOptions): Problem[] {
  const { inputs, problems } = loadInputs(opts);
  return [...problems, ...checkConsistency(inputs)];
}

export function generate(
  opts: LoadOptions & { run: RunId; mermaidScript: string },
): GenerateResult {
  const { inputs, problems: loadProblems } = loadInputs(opts);
  const all = [...loadProblems, ...checkConsistency(inputs)];
  const problems = all.filter((p) => !p.warning);
  const warnings = all.filter((p) => p.warning);
  if (problems.length > 0) return { problems, warnings, files: new Map() };
  const ev = evaluate(inputs, opts.run);
  const files = new Map<string, string>();
  const diagrams: Diagram[] = [];
  const add = (file: string, title: string, source: string): void => {
    files.set(file, source);
    diagrams.push({ file, title, source });
  };
  add('harness.mmd', 'Harness phases and gates', renderHarness(inputs.harness, opts.run));
  add('overview.mmd', 'Overview: all flows', renderOverview(ev));
  for (const f of ev.flows)
    add(
      `flows/${f.flow.id}.mmd`,
      `${f.flow.id} ${f.flow.name} (${f.status})`,
      renderFlow(f, opts.run),
    );
  add(
    'traceability.mmd',
    'Traceability: requirement → task → TC → result',
    renderTraceability(ev, inputs),
  );
  const deviations = renderDeviations(ev);
  files.set('deviations.md', deviations);
  files.set('summary.json', renderSummary(ev, inputs, warnings));
  files.set('index.html', renderIndex(ev, diagrams, deviations, opts.mermaidScript));
  return {
    problems,
    warnings,
    evaluation: ev,
    files: new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}
