import { parse } from 'yaml';
import type { BranchEdge, FlowDef, FlowStepDef, Problem } from './model.ts';

/** Spec §1: step keys outside this list are an error. */
export const STEP_KEYS = [
  'id',
  'actor',
  'action',
  'from',
  'to',
  'operationId',
  'extraOperationIds',
  'external',
  'branch',
  'repeat',
  'ambient',
] as const;
const FLOW_KEYS = ['id', 'name', 'requirements', 'steps', 'branches'];
const BRANCH_KEYS = ['from', 'to', 'label'];
const BOOLEAN_KEYS = ['external', 'branch', 'repeat', 'ambient'] as const;
const STRING_KEYS = ['actor', 'action', 'from', 'to'] as const;

export const FLOW_ID = /^INT-\d{3}$/;
export const STEP_ID = /^INT-\d{3}\.\d+[a-z]?$/;

export function flowOf(stepId: string): string {
  return stepId.replace(/\..*$/, '');
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Raw step as written (before operationIds from flows.planned.yaml are merged in). */
export interface RawStep {
  def: FlowStepDef;
  /** `operationId` key present (possibly empty string). */
  hasOperationId: boolean;
  /** `extraOperationIds` key present (entries possibly empty strings). */
  hasExtra: boolean;
}

export interface RawFlows {
  flows: FlowDef[];
  raw: Map<string, RawStep>;
}

/**
 * Parses and validates one flows file. Problems are appended; the result holds what could
 * be read. Empty operationIds are kept as `''` here and judged by {@link resolveFlows}.
 */
export function parseFlows(text: string, file: string, problems: Problem[]): RawFlows {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (err) {
    problems.push({ rule: 'flows-yaml', detail: `${file}: YAML error: ${(err as Error).message}` });
    return { flows: [], raw: new Map() };
  }
  if (!isRecord(doc) || !Array.isArray(doc.flows)) {
    problems.push({ rule: 'flows-yaml', detail: `${file}: top-level \`flows:\` list missing` });
    return { flows: [], raw: new Map() };
  }
  const flows: FlowDef[] = [];
  const raw = new Map<string, RawStep>();
  const flowIds = new Set<string>();
  for (const [fi, f] of doc.flows.entries()) {
    if (!isRecord(f)) {
      problems.push({ rule: 'flows-yaml', detail: `${file}: flow #${fi + 1} is not a mapping` });
      continue;
    }
    const id = typeof f.id === 'string' ? f.id : '';
    const where = `${file}: ${id || `flow #${fi + 1}`}`;
    for (const k of Object.keys(f)) {
      if (!FLOW_KEYS.includes(k))
        problems.push({ rule: 'flow-key', detail: `${where}: unknown flow key \`${k}\`` });
    }
    if (!FLOW_ID.test(id))
      problems.push({ rule: 'flow-id', detail: `${where}: flow id must look like INT-nnn` });
    if (flowIds.has(id))
      problems.push({ rule: 'duplicate-flow', detail: `${where}: flow id is duplicated` });
    flowIds.add(id);
    const flow: FlowDef = {
      id,
      name: typeof f.name === 'string' ? f.name : '',
      requirements: Array.isArray(f.requirements) ? f.requirements.map(String) : [],
      steps: [],
      branches: [],
    };
    if (flow.name === '')
      problems.push({ rule: 'flows-yaml', detail: `${where}: \`name\` missing` });
    const steps = Array.isArray(f.steps) ? f.steps : [];
    if (steps.length === 0) problems.push({ rule: 'flows-yaml', detail: `${where}: no steps` });
    for (const [si, s] of steps.entries()) {
      const step = parseStep(s, flow.id, si, where, problems);
      if (!step) continue;
      if (raw.has(step.def.id)) {
        problems.push({
          rule: 'duplicate-step',
          detail: `${file}: step id ${step.def.id} is duplicated`,
        });
        continue;
      }
      raw.set(step.def.id, step);
      flow.steps.push(step.def);
    }
    const branches = f.branches === undefined ? [] : f.branches;
    if (!Array.isArray(branches)) {
      problems.push({ rule: 'flows-yaml', detail: `${where}: \`branches\` must be a list` });
    } else {
      for (const b of branches) {
        const edge = parseBranch(b, flow.id, where, problems);
        if (edge) flow.branches.push(edge);
      }
    }
    flows.push(flow);
  }
  for (const flow of flows) {
    for (const b of flow.branches) {
      for (const end of [b.from, b.to]) {
        if (!raw.has(end)) {
          problems.push({
            rule: 'branch-step',
            detail: `${file}: branch ${b.from}→${b.to} names unknown step ${end}`,
          });
        }
      }
    }
  }
  return { flows, raw };
}

function parseStep(
  s: unknown,
  flowId: string,
  index: number,
  where: string,
  problems: Problem[],
): RawStep | undefined {
  if (!isRecord(s)) {
    problems.push({ rule: 'flows-yaml', detail: `${where}: step #${index + 1} is not a mapping` });
    return undefined;
  }
  const id = typeof s.id === 'string' ? s.id : '';
  const at = `${where} step ${id || `#${index + 1}`}`;
  for (const k of Object.keys(s)) {
    if (!(STEP_KEYS as readonly string[]).includes(k)) {
      problems.push({
        rule: 'step-key',
        detail: `${at}: key \`${k}\` is not allowed (allowed: ${STEP_KEYS.join(', ')}; quote an action that contains a comma)`,
      });
    }
  }
  if (!STEP_ID.test(id) || flowOf(id) !== flowId) {
    problems.push({ rule: 'step-id', detail: `${at}: step id must look like ${flowId}.<n>[a-z]` });
  }
  for (const k of BOOLEAN_KEYS) {
    if (s[k] !== undefined && typeof s[k] !== 'boolean') {
      problems.push({ rule: 'step-boolean', detail: `${at}: \`${k}\` must be true or false` });
    }
  }
  for (const k of STRING_KEYS) {
    if (s[k] !== undefined && typeof s[k] !== 'string') {
      problems.push({ rule: 'step-type', detail: `${at}: \`${k}\` must be a string` });
    }
  }
  for (const k of ['action', 'from', 'to'] as const) {
    if (typeof s[k] !== 'string' || s[k] === '')
      problems.push({ rule: 'step-type', detail: `${at}: \`${k}\` missing` });
  }
  const hasOperationId = s.operationId !== undefined;
  if (hasOperationId && typeof s.operationId !== 'string') {
    problems.push({ rule: 'step-type', detail: `${at}: \`operationId\` must be a string` });
  }
  const hasExtra = s.extraOperationIds !== undefined;
  let extra: string[] = [];
  if (hasExtra) {
    if (
      !Array.isArray(s.extraOperationIds) ||
      s.extraOperationIds.some((e) => typeof e !== 'string')
    ) {
      problems.push({
        rule: 'step-type',
        detail: `${at}: \`extraOperationIds\` must be a list of strings`,
      });
    } else {
      extra = s.extraOperationIds as string[];
    }
  }
  const def: FlowStepDef = {
    id,
    flow: flowId,
    index,
    action: typeof s.action === 'string' ? s.action : '',
    from: typeof s.from === 'string' ? s.from : '',
    to: typeof s.to === 'string' ? s.to : '',
    extraOperationIds: extra,
    external: s.external === true,
    branch: s.branch === true,
    repeat: s.repeat === true,
    ambient: s.ambient === true,
  };
  if (typeof s.actor === 'string') def.actor = s.actor;
  if (typeof s.operationId === 'string') def.operationId = s.operationId;
  return { def, hasOperationId, hasExtra };
}

function parseBranch(
  b: unknown,
  flowId: string,
  where: string,
  problems: Problem[],
): BranchEdge | undefined {
  if (!isRecord(b) || typeof b.from !== 'string' || typeof b.to !== 'string') {
    problems.push({ rule: 'flows-yaml', detail: `${where}: a branch needs \`from\` and \`to\`` });
    return undefined;
  }
  for (const k of Object.keys(b)) {
    // Spec §1 restricts step keys only, so an unknown branch key is a warning. It usually
    // means an unquoted comma in `label` (YAML then reads the rest as a key).
    if (!BRANCH_KEYS.includes(k)) {
      problems.push({
        rule: 'branch-key',
        warning: true,
        detail: `${where}: branch ${String(b.from)}→${String(b.to)} has unknown key \`${k}\` (quote a label that contains a comma)`,
      });
    }
  }
  return {
    from: b.from,
    to: b.to,
    label: typeof b.label === 'string' ? b.label : '',
    flow: flowId,
  };
}

/** Everything except the operation fields, to prove flows.planned.yaml is a twin of flows.yaml. */
function shape(flows: FlowDef[], raw: Map<string, RawStep>): string {
  return JSON.stringify(
    flows.map((f) => ({
      id: f.id,
      name: f.name,
      requirements: f.requirements,
      branches: f.branches,
      steps: f.steps.map((s) => {
        const r = raw.get(s.id);
        return {
          ...s,
          operationId: r?.hasOperationId ?? false,
          extraOperationIds: r?.hasExtra ? s.extraOperationIds.length : -1,
        };
      }),
    })),
  );
}

export interface ResolvedFlows {
  flows: FlowDef[];
  operationIdSource: Record<string, 'flows.yaml' | 'flows.planned.yaml'>;
}

/**
 * Applies the empty-operationId rule. `flows.yaml` is the source of truth for steps. Where it
 * holds `operationId: ""` (or an empty `extraOperationIds` entry) and a `flows.planned.yaml`
 * twin is given, the value is taken from the twin (Agent 3 fills operationIds there). An
 * operationId that stays empty is an error, and so is a twin that differs in anything but
 * the operation values, or a non-empty value in flows.yaml that the twin contradicts.
 */
export function resolveFlows(
  main: RawFlows,
  planned: RawFlows | undefined,
  problems: Problem[],
): ResolvedFlows {
  const operationIdSource: Record<string, 'flows.yaml' | 'flows.planned.yaml'> = {};
  if (planned && shape(main.flows, main.raw) !== shape(planned.flows, planned.raw)) {
    problems.push({
      rule: 'planned-twin',
      detail:
        'flows.planned.yaml differs from flows.yaml in more than operationId/extraOperationIds values',
    });
    planned = undefined;
  }
  const flows = main.flows.map((f) => ({
    ...f,
    steps: f.steps.map((s) => {
      const r = main.raw.get(s.id);
      const twin = planned?.raw.get(s.id)?.def;
      const out: FlowStepDef = { ...s, extraOperationIds: [...s.extraOperationIds] };
      if (r?.hasOperationId) {
        let op = s.operationId ?? '';
        let source: 'flows.yaml' | 'flows.planned.yaml' = 'flows.yaml';
        const twinOp = twin?.operationId ?? '';
        if (op === '' && twinOp !== '') {
          op = twinOp;
          source = 'flows.planned.yaml';
        } else if (op !== '' && twinOp !== '' && twinOp !== op) {
          problems.push({
            rule: 'planned-twin',
            detail: `${s.id}: operationId ${op} in flows.yaml but ${twinOp} in flows.planned.yaml`,
          });
        }
        if (op === '')
          problems.push({ rule: 'empty-operationId', detail: `${s.id}: operationId is empty` });
        out.operationId = op;
        operationIdSource[s.id] = source;
      }
      out.extraOperationIds = s.extraOperationIds.map((e, i) => {
        const twinE = twin?.extraOperationIds[i] ?? '';
        if (e === '' && twinE !== '') {
          operationIdSource[s.id] = 'flows.planned.yaml';
          return twinE;
        }
        if (e !== '' && twinE !== '' && e !== twinE) {
          problems.push({
            rule: 'planned-twin',
            detail: `${s.id}: extraOperationIds[${i}] ${e} in flows.yaml but ${twinE} in flows.planned.yaml`,
          });
        }
        if (e === '')
          problems.push({
            rule: 'empty-operationId',
            detail: `${s.id}: extraOperationIds[${i}] is empty`,
          });
        return e;
      });
      if (out.operationId === undefined && out.extraOperationIds.length > 0) {
        problems.push({
          rule: 'flows-yaml',
          detail: `${s.id}: extraOperationIds without operationId`,
        });
      }
      return out;
    }),
  }));
  return { flows, operationIdSource };
}

/** The operations a step must call: `operationId` plus `extraOperationIds`. */
export function stepOperations(step: FlowStepDef): string[] {
  const ops = step.operationId
    ? [step.operationId, ...step.extraOperationIds]
    : [...step.extraOperationIds];
  return ops.filter((o) => o !== '');
}
