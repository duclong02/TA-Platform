// `flowStep(stepId, fn)`: the E2E step-tagging helper (spec §3). It is browser-agnostic:
// T-011 forwards Playwright's `page.on('request')` events to `recordRequest`, and writes the
// trace with `writeFlowTrace` after each test. Unit tests drive it without a browser.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OperationMatcher, parseContract } from './contract.ts';
import { flowOf } from './flows.ts';
import type { Contract, FlowTrace, RecordedCall, StepRecord } from './model.ts';
import { STEP_IDS, type StepId } from './step-ids.ts';

export type { StepId } from './step-ids.ts';

const KNOWN_STEPS: ReadonlySet<string> = new Set(STEP_IDS);

export interface RequestLike {
  method: string;
  url: string;
}

export interface FlowRecorderOptions {
  /** The contract, as parsed by {@link parseContract}, or its YAML text. */
  contract: Contract | string;
  /** Test title; should contain the TC IDs it automates (e.g. `TC-015 sign-in @M1.1`). */
  test: string;
  /** Clock for `durationMs`; injectable for tests. */
  now?: () => number;
}

interface OpenStep {
  id: StepId;
  operations: RecordedCall[];
  started: number;
}

export class FlowRecorder {
  readonly test: string;
  private readonly matcher: OperationMatcher;
  private readonly now: () => number;
  private readonly steps: StepRecord[] = [];
  private readonly unattributed: RecordedCall[] = [];
  private open: OpenStep | undefined;

  constructor(opts: FlowRecorderOptions) {
    const contract =
      typeof opts.contract === 'string' ? parseContract(opts.contract) : opts.contract;
    this.matcher = new OperationMatcher(contract);
    this.test = opts.test;
    this.now = opts.now ?? (() => performance.now());
  }

  /**
   * Runs one flow step and records every API request made while it runs. The step's
   * status is `failed` when `fn` throws (the error is re-thrown). Steps cannot nest.
   */
  async flowStep<T>(stepId: StepId, fn: () => T | Promise<T>): Promise<T> {
    if (!KNOWN_STEPS.has(stepId)) throw new Error(`flowStep: unknown step id ${String(stepId)}`);
    if (this.open)
      throw new Error(`flowStep: ${stepId} started inside ${this.open.id}; steps cannot nest`);
    const open: OpenStep = { id: stepId, operations: [], started: this.now() };
    this.open = open;
    let status: 'passed' | 'failed' = 'failed';
    try {
      const value = await fn();
      status = 'passed';
      return value;
    } finally {
      this.open = undefined;
      this.steps.push({
        flow: flowOf(stepId),
        step: stepId,
        status,
        operations: open.operations,
        test: this.test,
        durationMs: Math.max(0, Math.round(this.now() - open.started)),
      });
    }
  }

  /** Feed every request the page makes. Non-API requests (assets, signed storage URLs) are ignored. */
  recordRequest(req: RequestLike): void {
    const call = this.matcher.toCall(req.method, req.url);
    if (call === null) return;
    (this.open ? this.open.operations : this.unattributed).push(call);
  }

  trace(): FlowTrace {
    return {
      schema: 'flow-trace/1',
      test: this.test,
      steps: this.steps.map((s) => ({ ...s, operations: [...s.operations] })),
      unattributed: [...this.unattributed],
    };
  }
}

/** Convenience: a bound `flowStep` function for a test body. */
export function createFlowStep(
  recorder: FlowRecorder,
): <T>(stepId: StepId, fn: () => T | Promise<T>) => Promise<T> {
  return (stepId, fn) => recorder.flowStep(stepId, fn);
}

/** Writes `<dir>/<slug>-<hash>.json` (default dir `test-results/flow-trace`) and returns the path. */
export function writeFlowTrace(trace: FlowTrace, dir = 'test-results/flow-trace'): string {
  const slug = trace.test
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  const hash = createHash('sha256').update(trace.test).digest('hex').slice(0, 10);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug || 'test'}-${hash}.json`);
  writeFileSync(file, `${JSON.stringify(trace, null, 2)}\n`);
  return file;
}
