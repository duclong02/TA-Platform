// Consistency checks (spec §6 failure rules and TC-119). Each returns problems; none throws.
import { flowOf, stepOperations } from './flows.ts';
import type { Inputs, Problem } from './model.ts';
import { renderStepIds } from './step-ids-source.ts';

export function edgeKey(from: string, to: string): string {
  return `${from}→${to}`;
}

export function checkConsistency(inputs: Inputs): Problem[] {
  const problems: Problem[] = [];
  const add = (rule: string, detail: string): void => {
    problems.push({ rule, detail });
  };
  const steps = new Map(inputs.flows.flatMap((f) => f.steps.map((s) => [s.id, s] as const)));
  const edges = new Set(inputs.flows.flatMap((f) => f.branches.map((b) => edgeKey(b.from, b.to))));
  const ops = new Map(inputs.contract.operations.map((o) => [o.operationId, o]));

  // flows.yaml <-> interactions.md
  const flowIds = new Set(inputs.flows.map((f) => f.id));
  for (const f of inputs.flows) {
    const mdSteps = inputs.interactionSteps.get(f.id);
    if (!mdSteps) {
      add('interactions-mismatch', `${f.id} is in flows.yaml but not in interactions.md`);
      continue;
    }
    for (const s of f.steps) {
      if (!mdSteps.includes(s.id))
        add('interactions-mismatch', `${s.id} is in flows.yaml but not in interactions.md`);
    }
    const yamlSteps = new Set(f.steps.map((s) => s.id));
    for (const id of mdSteps) {
      if (!yamlSteps.has(id))
        add('interactions-mismatch', `${id} is in interactions.md but not in flows.yaml`);
    }
    const dup = mdSteps.filter((id, i) => mdSteps.indexOf(id) !== i);
    for (const id of [...new Set(dup)])
      add('duplicate-step', `${id} is numbered twice in interactions.md`);
  }
  for (const id of [...inputs.interactionSteps.keys()].sort()) {
    if (!flowIds.has(id))
      add('interactions-mismatch', `${id} is in interactions.md but not in flows.yaml`);
  }

  // contract
  const seenOps = new Set<string>();
  for (const o of inputs.contract.operations) {
    if (seenOps.has(o.operationId)) add('contract', `operationId ${o.operationId} is used twice`);
    seenOps.add(o.operationId);
    if (!o.roles || o.roles.length === 0) add('x-roles', `${o.operationId} has no x-roles`);
  }
  const usedOps = new Set<string>();
  for (const s of steps.values()) {
    for (const op of stepOperations(s)) {
      usedOps.add(op);
      const o = ops.get(op);
      if (!o) {
        add('unknown-operationId', `${s.id}: operationId ${op} is not in openapi.yaml`);
        continue;
      }
      if (!o.flowSteps.includes(s.id))
        add('x-flow-steps', `${op} does not list ${s.id} in x-flow-steps`);
    }
  }
  for (const o of inputs.contract.operations) {
    if (!usedOps.has(o.operationId) && !o.internal) {
      add('operation-without-step', `${o.operationId} is in no flow step and is not x-internal`);
    }
    for (const sid of o.flowSteps) {
      const s = steps.get(sid);
      if (!s) {
        add('x-flow-steps', `${o.operationId} lists unknown step ${sid} in x-flow-steps`);
        continue;
      }
      const declared = stepOperations(s);
      if (declared.length > 0 && !declared.includes(o.operationId)) {
        add(
          'x-flow-steps',
          `${o.operationId} lists ${sid}, but that step declares ${declared.join(', ')}`,
        );
      } else if (declared.length === 0 && !s.branch) {
        add(
          'x-flow-steps',
          `${o.operationId} lists ${sid}, which has no operationId and is not a branch step`,
        );
      }
    }
  }

  // TEST_PLAN Covers: IDs exist; every unit, step and branch edge has a TC
  const units = new Set(inputs.requirementUnits.map((u) => u.unit));
  const covered = new Set<string>();
  for (const tc of inputs.testCases) {
    for (const item of tc.covers) {
      covered.add(item);
      const base = item.replace(/\/AC\d+$/, '');
      const ok = item.includes('→')
        ? edges.has(item)
        : /^INT-/.test(item)
          ? steps.has(item)
          : item.includes('/')
            ? units.has(item)
            : inputs.requirementIds.has(base);
      if (!ok) add('unknown-covers-id', `${tc.id}: Covers ${item} does not exist`);
    }
  }
  for (const u of inputs.requirementUnits) {
    if (!covered.has(u.unit)) add('requirement-without-tc', `${u.unit} has no TC in TEST_PLAN.md`);
  }
  for (const s of steps.values()) {
    if (!covered.has(s.id)) add('step-without-tc', `${s.id} has no TC in TEST_PLAN.md`);
  }
  for (const e of [...edges].sort()) {
    if (!covered.has(e)) add('branch-without-tc', `${e} has no TC in TEST_PLAN.md`);
  }

  // traces
  for (const t of inputs.traces) {
    for (const r of t.steps) {
      if (!steps.has(r.step))
        add('trace-unknown-step', `${t.source}: step ${r.step} is not in flows.yaml`);
      else if (r.flow !== flowOf(r.step))
        add('trace-format', `${t.source}: step ${r.step} recorded under flow ${r.flow}`);
    }
  }

  // committed StepId union
  if (inputs.stepIdsSource !== undefined && inputs.stepIdsSource !== renderStepIds(inputs.flows)) {
    add(
      'step-ids-stale',
      'tests/tools/workflow-graph/src/step-ids.ts is out of date: run `pnpm --filter @tahub/workflow-graph gen:step-ids`',
    );
  }
  return problems;
}
