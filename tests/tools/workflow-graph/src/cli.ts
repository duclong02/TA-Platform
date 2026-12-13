#!/usr/bin/env node
// pnpm workflow-graph -- --run <M1.0..M1.6|release> [--out DIR] [--mode status|consistency]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOnly, DEFAULT_PATHS, generate, loadInputs, type InputPaths } from './generate.ts';
import { RUN_IDS, type RunId } from './model.ts';
import { renderStepIds } from './step-ids-source.ts';

const USAGE = `workflow-graph --run <${RUN_IDS.join('|')}> [options]
  --out DIR             output folder (default docs/reports/workflow-graph/<run>)
  --mode status         checks + graphs from test evidence (default; gates)
  --mode consistency    checks only, writes nothing (pull requests)
  --root DIR            repository root (default: git top level)
  --results DIR         JUnit XML / Playwright JSON folder (default test-results)
  --traces DIR          flow-trace folder (default test-results/flow-trace)
  --no-planned          do not take empty operationIds from flows.planned.yaml
  --no-strict           calls outside any flowStep window do not fail the run
  --check-gate          exit 1 when the gate rule (spec §5) for --run is not met
workflow-graph gen-step-ids [--root DIR]   rewrite src/step-ids.ts from flows.yaml
exit 0 ok | 1 consistency errors, unattributed calls (strict) or gate not met | 2 usage or internal error`;

function gitRoot(): string {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return process.cwd();
  }
}

function mermaidBundle(): string {
  const url = import.meta.resolve('mermaid/dist/mermaid.min.js');
  return readFileSync(fileURLToPath(url), 'utf8');
}

function main(argv: string[]): number {
  const args = argv.filter((a, i) => !(a === '--' && i === 0));
  if (args[0] === 'gen-step-ids') {
    const rootArg = args.indexOf('--root');
    const root = resolve(rootArg >= 0 ? (args[rootArg + 1] ?? '.') : gitRoot());
    const { inputs, problems: all } = loadInputs({ root });
    const problems = all.filter((p) => !p.warning);
    if (problems.length > 0) {
      for (const p of problems) console.error(`workflow-graph: [${p.rule}] ${p.detail}`);
      return 1;
    }
    const target = join(root, DEFAULT_PATHS.stepIds);
    writeFileSync(target, renderStepIds(inputs.flows));
    console.log(`workflow-graph: wrote ${DEFAULT_PATHS.stepIds}`);
    return 0;
  }
  let run: string | undefined;
  let out: string | undefined;
  let mode = 'status';
  let root: string | undefined;
  let strict = true;
  let usePlanned = true;
  let checkGate = false;
  const paths: Partial<InputPaths> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    const value = (): string => {
      const v = args[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      return v;
    };
    if (a === '--run') run = value();
    else if (a === '--out') out = value();
    else if (a === '--mode') mode = value();
    else if (a === '--root') root = value();
    else if (a === '--results') paths.results = value();
    else if (a === '--traces') paths.traces = value();
    else if (a === '--no-planned') usePlanned = false;
    else if (a === '--no-strict') strict = false;
    else if (a === '--strict') strict = true;
    else if (a === '--check-gate') checkGate = true;
    else if (a === '--help' || a === '-h') {
      console.log(USAGE);
      return 0;
    } else throw new UsageError(`unknown argument ${a}`);
  }
  if (mode !== 'status' && mode !== 'consistency')
    throw new UsageError(`--mode must be status or consistency`);
  const rootDir = resolve(root ?? gitRoot());
  if (mode === 'consistency') {
    const all = checkOnly({ root: rootDir, paths, usePlanned });
    for (const p of all)
      console.error(`workflow-graph: ${p.warning ? 'warning ' : ''}[${p.rule}] ${p.detail}`);
    const problems = all.filter((p) => !p.warning);
    console.log(
      `workflow-graph: consistency ${problems.length === 0 ? 'OK' : `FAILED (${problems.length} problem(s))`}`,
    );
    return problems.length === 0 ? 0 : 1;
  }
  if (!run || !(RUN_IDS as readonly string[]).includes(run))
    throw new UsageError(`--run must be one of ${RUN_IDS.join(', ')}`);
  const result = generate({
    root: rootDir,
    paths,
    usePlanned,
    run: run as RunId,
    mermaidScript: mermaidBundle(),
  });
  for (const w of result.warnings) console.error(`workflow-graph: warning [${w.rule}] ${w.detail}`);
  if (result.problems.length > 0 || !result.evaluation) {
    for (const p of result.problems) console.error(`workflow-graph: [${p.rule}] ${p.detail}`);
    console.error(
      `workflow-graph: FAILED, ${result.problems.length} consistency problem(s); nothing written`,
    );
    return 1;
  }
  const ev = result.evaluation;
  const outDir = resolve(out ?? join(rootDir, 'docs/reports/workflow-graph', run));
  // Replace only what this tool writes: the known files and flows/*.mmd. Never remove the folder.
  for (const f of [
    'harness.mmd',
    'overview.mmd',
    'traceability.mmd',
    'deviations.md',
    'summary.json',
    'index.html',
  ]) {
    rmSync(join(outDir, f), { force: true });
  }
  if (existsSync(join(outDir, 'flows'))) {
    for (const f of readdirSync(join(outDir, 'flows')))
      if (f.endsWith('.mmd')) rmSync(join(outDir, 'flows', f));
  }
  for (const [rel, content] of result.files) {
    const p = join(outDir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  const steps = ev.flows.flatMap((f) => f.steps);
  const n = (s: string): number => steps.filter((x) => x.status === s).length;
  console.log(`workflow-graph: ambient operations: ${ev.ambientOperations.join(', ') || 'none'}`);
  console.log(
    `workflow-graph: run ${run}: ${ev.flows.length} flows, ${steps.length} steps: VERIFIED ${n('VERIFIED')}, DEVIATED ${n('DEVIATED')}, FAILED ${n('FAILED')}, UNTESTED ${n('UNTESTED')}; unattributed calls ${ev.unattributed.length}; gate ${ev.gate.pass ? 'PASS' : 'not met'}`,
  );
  console.log(`workflow-graph: wrote ${result.files.size} files to ${outDir}`);
  let code = 0;
  if (strict && ev.unattributed.length > 0) {
    console.error(
      `workflow-graph: ${ev.unattributed.length} call(s) outside any flowStep window (strict); see deviations.md`,
    );
    code = 1;
  }
  if (checkGate && !ev.gate.pass) {
    for (const r of ev.gate.reasons) console.error(`workflow-graph: gate: ${r}`);
    code = 1;
  }
  return code;
}

class UsageError extends Error {}

try {
  process.exit(main(process.argv.slice(2)));
} catch (err) {
  if (err instanceof UsageError) {
    console.error(`workflow-graph: ${err.message}\n${USAGE}`);
  } else {
    console.error(`workflow-graph: cannot run: ${(err as Error).message}`);
  }
  process.exit(2);
}
