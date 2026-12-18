// Status rules (spec §4, TEST_PLAN §10.1): step, branch-edge, flow and requirement status
// from linked TCs, test results and flow traces.
import { edgeKey } from './check.ts';
import { stepOperations } from './flows.ts';
import type {
  BranchEdge,
  FlowDef,
  FlowStepDef,
  Inputs,
  RecordedCall,
  RunId,
  Status,
  TcResult,
} from './model.ts';
import { RUN_IDS, STATUS_RANK } from './model.ts';

export type DeviationKind = 'missing' | 'extra' | 'out-of-order';

export interface Deviation {
  step: string;
  kind: DeviationKind;
  operation: string;
  detail: string;
  test: string;
}

export interface ForgivenCall {
  step: string;
  operation: string;
  count: number;
  test: string;
}

export interface ObservedStep {
  step: string;
  status: 'passed' | 'failed';
  operations: string[];
}

export interface StepEval {
  step: FlowStepDef;
  status: Status;
  stub: boolean;
  tcs: { id: string; result: TcResult }[];
  traceRuns: number;
  deviations: Deviation[];
  ambientAllowed: ForgivenCall[];
  /**
   * Decision #26: ambient operations this step requires but did not call, because the same test
   * had already observed them in an earlier step (cached once per app session). `count` is 0.
   */
  ambientCached: ForgivenCall[];
  ignoredInternal: ForgivenCall[];
  slice: string;
}

export interface EdgeEval {
  edge: BranchEdge;
  status: Status;
  tcs: { id: string; result: TcResult }[];
  observed: number;
}

export interface FlowEval {
  flow: FlowDef;
  status: Status;
  steps: StepEval[];
  edges: EdgeEval[];
  counts: Record<Status, number>;
  /** Observed step/operation sequence per trace that touched this flow. */
  observed: { test: string; steps: ObservedStep[] }[];
}

export interface RequirementEval {
  unit: string;
  requirement: string;
  tcs: { id: string; result: TcResult }[];
  passed: boolean;
  slice: string;
}

export interface UnattributedCall {
  test: string;
  method: string;
  path: string;
  operation: string;
}

export interface GateEval {
  run: RunId;
  scope: string[];
  pass: boolean;
  reasons: string[];
}

export interface Evaluation {
  run: RunId;
  ambientOperations: string[];
  flows: FlowEval[];
  requirements: RequirementEval[];
  tcResults: Map<string, TcResult>;
  unattributed: UnattributedCall[];
  ignoredUnattributed: UnattributedCall[];
  gate: GateEval;
}

export function worst(statuses: Status[]): Status {
  let w: Status = 'VERIFIED';
  for (const s of statuses) if (STATUS_RANK[s] > STATUS_RANK[w]) w = s;
  return statuses.length === 0 ? 'UNTESTED' : w;
}

function emptyCounts(): Record<Status, number> {
  return { VERIFIED: 0, DEVIATED: 0, FAILED: 0, UNTESTED: 0 };
}

function opLabel(c: RecordedCall): string {
  return c.operationId ?? `unknown ${c.method} ${c.path}`;
}

function sliceRank(slice: string): number {
  const i = (RUN_IDS as readonly string[]).indexOf(slice);
  return i < 0 ? RUN_IDS.length : i;
}

export function evaluate(inputs: Inputs, run: RunId): Evaluation {
  const ops = new Map(inputs.contract.operations.map((o) => [o.operationId, o]));
  const isInternal = (op: string | null): boolean => op !== null && ops.get(op)?.internal === true;
  const allSteps = inputs.flows.flatMap((f) => f.steps);
  const stepById = new Map(allSteps.map((s) => [s.id, s]));
  const ambientOperations = [
    ...new Set(allSteps.filter((s) => s.ambient).flatMap(stepOperations)),
  ].sort();
  const ambient = new Set(ambientOperations);
  const edgeSet = new Set(
    inputs.flows.flatMap((f) => f.branches.map((b) => edgeKey(b.from, b.to))),
  );

  // TC results: failed if any linked test failed, passed if one passed, else not run.
  const tcResults = new Map<string, TcResult>();
  const realSmokePass = new Set<string>();
  const tcLevel = new Map(inputs.testCases.map((t) => [t.id, t.level]));
  for (const tc of inputs.testCases) tcResults.set(tc.id, 'not-run');
  for (const r of inputs.results) {
    for (const id of r.tcs) {
      const before = tcResults.get(id) ?? 'not-run';
      if (r.status === 'failed') tcResults.set(id, 'failed');
      else if (r.status === 'passed' && before !== 'failed') tcResults.set(id, 'passed');
      if (r.status === 'passed' && (r.realSmoke || /^smoke-real\b/.test(tcLevel.get(id) ?? ''))) {
        realSmokePass.add(id);
      }
    }
  }
  for (const id of [...realSmokePass]) if (tcResults.get(id) === 'failed') realSmokePass.delete(id);

  const coveredBy = new Map<string, string[]>();
  for (const tc of inputs.testCases) {
    for (const item of tc.covers) {
      const list = coveredBy.get(item) ?? [];
      if (!list.includes(tc.id)) list.push(tc.id);
      coveredBy.set(item, list);
    }
  }
  const tcsFor = (item: string): { id: string; result: TcResult }[] =>
    (coveredBy.get(item) ?? [])
      .sort()
      .map((id) => ({ id, result: tcResults.get(id) ?? 'not-run' }));

  // Contract `x-flow-steps` that name a step without its own operation (branch outcomes)
  // allow, but do not require, that operation in the step's window.
  const allowedFor = new Map<string, Set<string>>();
  for (const o of inputs.contract.operations) {
    for (const sid of o.flowSteps) {
      const set = allowedFor.get(sid) ?? new Set<string>();
      set.add(o.operationId);
      allowedFor.set(sid, set);
    }
  }

  const deviations = new Map<string, Deviation[]>();
  const ambientAllowed = new Map<string, ForgivenCall[]>();
  const ambientCached = new Map<string, ForgivenCall[]>();
  const ignoredInternal = new Map<string, ForgivenCall[]>();
  const records = new Map<string, { status: 'passed' | 'failed'; test: string }[]>();
  const observedEdges = new Map<string, number>();
  const observedByFlow = new Map<string, { test: string; steps: ObservedStep[] }[]>();
  const push = <T>(m: Map<string, T[]>, k: string, v: T): void => {
    const list = m.get(k) ?? [];
    list.push(v);
    m.set(k, list);
  };

  const traces = [...inputs.traces].sort((a, b) =>
    a.test === b.test ? (a.source < b.source ? -1 : 1) : a.test < b.test ? -1 : 1,
  );
  const unattributed: UnattributedCall[] = [];
  const ignoredUnattributed: UnattributedCall[] = [];
  for (const t of traces) {
    for (const c of t.unattributed) {
      const call = { test: t.test, method: c.method, path: c.path, operation: opLabel(c) };
      (isInternal(c.operationId) ? ignoredUnattributed : unattributed).push(call);
    }
    const lastInFlow = new Map<string, string>();
    let lastAny: string | undefined;
    let lastMain: string | undefined;
    const perFlow = new Map<string, ObservedStep[]>();
    // Operations observed so far in this test, in any step window (decision #26).
    const seenInTest = new Set<string>();
    for (const r of t.steps) {
      const step = stepById.get(r.step);
      if (!step) continue;
      const seenBefore = new Set(seenInTest);
      for (const c of r.operations) if (c.operationId !== null) seenInTest.add(c.operationId);
      push(records, step.id, { status: r.status, test: t.test });
      push(perFlow, step.flow, {
        step: step.id,
        status: r.status,
        operations: r.operations.map(opLabel),
      });
      // A branch edge is observed when its two steps follow each other (ambient steps in
      // between, such as a session restore, do not break the pair).
      const candidates = new Set([lastAny, lastMain].filter((x): x is string => x !== undefined));
      if (r.status === 'passed') {
        for (const prev of candidates) {
          const k = edgeKey(prev, step.id);
          if (edgeSet.has(k)) observedEdges.set(k, (observedEdges.get(k) ?? 0) + 1);
        }
      }
      lastAny = step.id;
      if (!step.ambient) lastMain = step.id;
      if (r.status !== 'passed') continue;

      // Operation comparison inside the step's own window.
      const expected = stepOperations(step).filter((o) => !isInternal(o));
      const allowed = allowedFor.get(step.id) ?? new Set<string>();
      const counts = new Map<string, number>();
      const forgiven = new Map<string, number>();
      const internal = new Map<string, number>();
      for (const c of r.operations) {
        const label = opLabel(c);
        if (isInternal(c.operationId)) {
          internal.set(label, (internal.get(label) ?? 0) + 1);
        } else if (
          c.operationId !== null &&
          !expected.includes(c.operationId) &&
          ambient.has(c.operationId)
        ) {
          forgiven.set(label, (forgiven.get(label) ?? 0) + 1);
        } else {
          counts.set(label, (counts.get(label) ?? 0) + 1);
        }
      }
      for (const [operation, count] of [...forgiven].sort())
        push(ambientAllowed, step.id, { step: step.id, operation, count, test: t.test });
      for (const [operation, count] of [...internal].sort())
        push(ignoredInternal, step.id, { step: step.id, operation, count, test: t.test });
      for (const op of expected) {
        if (!counts.has(op) && ambient.has(op) && seenBefore.has(op)) {
          // Decision #26: an ambient operation cached once per app session, already observed
          // earlier in the same test, satisfies a later step that requires it.
          push(ambientCached, step.id, { step: step.id, operation: op, count: 0, test: t.test });
        } else if (!counts.has(op)) {
          push(deviations, step.id, {
            step: step.id,
            kind: 'missing',
            operation: op,
            detail: 'expected, not observed',
            test: t.test,
          });
        }
      }
      for (const [label, count] of [...counts].sort()) {
        const known = expected.includes(label) || allowed.has(label);
        if (!known) {
          push(deviations, step.id, {
            step: step.id,
            kind: 'extra',
            operation: label,
            detail: count > 1 ? `not expected (${count} calls)` : 'not expected',
            test: t.test,
          });
        } else if (count > 1 && !step.repeat) {
          push(deviations, step.id, {
            step: step.id,
            kind: 'extra',
            operation: label,
            detail: `called ${count} times; step has no \`repeat: true\``,
            test: t.test,
          });
        }
      }

      // Order inside the flow: later step, same step, or along a declared branch edge.
      if (!step.ambient) {
        const prev = lastInFlow.get(step.flow);
        if (prev !== undefined && prev !== step.id) {
          const p = stepById.get(prev);
          const flow = inputs.flows.find((f) => f.id === step.flow);
          const viaEdge = flow?.branches.some((b) => b.from === prev && b.to === step.id) ?? false;
          if (p && p.index > step.index && !viaEdge) {
            push(deviations, step.id, {
              step: step.id,
              kind: 'out-of-order',
              operation: stepOperations(step).join(', ') || '-',
              detail: `observed after ${prev}`,
              test: t.test,
            });
          }
        }
        lastInFlow.set(step.flow, step.id);
      }
    }
    for (const [flow, list] of [...perFlow].sort())
      push(observedByFlow, flow, { test: t.test, steps: list });
  }

  const flows: FlowEval[] = inputs.flows.map((flow) => {
    const steps: StepEval[] = flow.steps.map((step) => {
      const tcs = tcsFor(step.id);
      const recs = records.get(step.id) ?? [];
      const devs = [...(deviations.get(step.id) ?? [])];
      const failed =
        tcs.some((t) => t.result === 'failed') || recs.some((r) => r.status === 'failed');
      const passed =
        tcs.some((t) => t.result === 'passed') || recs.some((r) => r.status === 'passed');
      let status: Status;
      if (failed) status = 'FAILED';
      else if (!passed) status = 'UNTESTED';
      else {
        const browserOps =
          step.from === 'FE' ? stepOperations(step).filter((o) => !isInternal(o)) : [];
        if (browserOps.length > 0 && !recs.some((r) => r.status === 'passed')) {
          for (const op of browserOps) {
            devs.push({
              step: step.id,
              kind: 'missing',
              operation: op,
              detail: 'no flowStep trace observed this step',
              test: '-',
            });
          }
        }
        status = devs.length > 0 ? 'DEVIATED' : 'VERIFIED';
      }
      const stub = step.external && !tcs.some((t) => realSmokePass.has(t.id));
      return {
        step,
        status,
        stub,
        tcs,
        traceRuns: recs.length,
        deviations: status === 'DEVIATED' ? devs : [],
        ambientAllowed: ambientAllowed.get(step.id) ?? [],
        ambientCached: ambientCached.get(step.id) ?? [],
        ignoredInternal: ignoredInternal.get(step.id) ?? [],
        slice: inputs.slices.get(step.id) ?? inputs.slices.get(flow.id) ?? '',
      };
    });
    const edges: EdgeEval[] = flow.branches.map((edge) => {
      const key = edgeKey(edge.from, edge.to);
      const tcs = tcsFor(key);
      const observed = observedEdges.get(key) ?? 0;
      const status: Status = tcs.some((t) => t.result === 'failed')
        ? 'FAILED'
        : tcs.some((t) => t.result === 'passed') || observed > 0
          ? 'VERIFIED'
          : 'UNTESTED';
      return { edge, status, tcs, observed };
    });
    const counts = emptyCounts();
    for (const s of steps) counts[s.status]++;
    return {
      flow,
      status: worst(steps.map((s) => s.status)),
      steps,
      edges,
      counts,
      observed: observedByFlow.get(flow.id) ?? [],
    };
  });

  const tcSlice = new Map(inputs.testCases.map((t) => [t.id, t.slice ?? '']));
  const requirements: RequirementEval[] = inputs.requirementUnits.map((u) => {
    const tcs = tcsFor(u.unit);
    const slices = tcs.map((t) => tcSlice.get(t.id) ?? '').filter((s) => s !== '');
    slices.sort((a, b) => sliceRank(a) - sliceRank(b));
    return {
      unit: u.unit,
      requirement: u.requirement,
      tcs,
      passed: tcs.some((t) => t.result === 'passed'),
      slice: slices[0] ?? '',
    };
  });

  return {
    run,
    ambientOperations,
    flows,
    requirements,
    tcResults,
    unattributed,
    ignoredUnattributed,
    gate: gateFor(run, flows, requirements),
  };
}

function gateFor(run: RunId, flows: FlowEval[], requirements: RequirementEval[]): GateEval {
  const limit = sliceRank(run);
  const inScope = (slice: string): boolean =>
    run === 'release' || (slice !== '' && sliceRank(slice) <= limit);
  const scope = new Set<string>();
  const reasons: string[] = [];
  // Steps outside the run's scope never block the gate (loop below); edges follow decision #29.
  const sliceOf = new Map(flows.flatMap((f) => f.steps.map((s) => [s.step.id, s.slice] as const)));
  for (const f of flows) {
    for (const s of f.steps) {
      if (!inScope(s.slice)) continue;
      scope.add(f.flow.id);
      if (s.status !== 'VERIFIED') reasons.push(`${s.step.id} is ${s.status}`);
      if (run === 'release' && s.stub) reasons.push(`${s.step.id} carries a stub badge`);
    }
    for (const e of f.edges) {
      // Decision #29: an edge is in scope only when BOTH ends are, i.e. the later of the two
      // steps' slices is (the `to` step may be in another flow, e.g. INT-006.5p -> INT-007.1).
      const fromSlice = sliceOf.get(e.edge.from);
      const toSlice = sliceOf.get(e.edge.to);
      if (
        fromSlice !== undefined &&
        toSlice !== undefined &&
        inScope(fromSlice) &&
        inScope(toSlice) &&
        e.status !== 'VERIFIED'
      ) {
        reasons.push(`branch ${edgeKey(e.edge.from, e.edge.to)} is ${e.status}`);
      }
    }
  }
  if (run === 'release') {
    for (const r of requirements) if (!r.passed) reasons.push(`${r.unit} has no passing TC`);
  }
  return { run, scope: [...scope].sort(), pass: reasons.length === 0, reasons };
}
