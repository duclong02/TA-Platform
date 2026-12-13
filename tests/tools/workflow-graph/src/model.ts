// Shared types of the workflow-graph generator (spec: docs/harness/WORKFLOW-GRAPH.md).

export const STATUSES = ['VERIFIED', 'DEVIATED', 'FAILED', 'UNTESTED'] as const;
export type Status = (typeof STATUSES)[number];

/** Worst-first ranking used for a flow's colour ("a flow's colour is its worst step's colour"). */
export const STATUS_RANK: Record<Status, number> = {
  VERIFIED: 0,
  UNTESTED: 1,
  DEVIATED: 2,
  FAILED: 3,
};

export const STATUS_COLOUR: Record<Status, string> = {
  VERIFIED: '#2e7d32',
  DEVIATED: '#ef6c00',
  FAILED: '#c62828',
  UNTESTED: '#757575',
};

export const RUN_IDS = ['M1.0', 'M1.1', 'M1.2', 'M1.3', 'M1.4', 'M1.5', 'M1.6', 'release'] as const;
export type RunId = (typeof RUN_IDS)[number];

export interface FlowStepDef {
  id: string;
  flow: string;
  index: number;
  actor?: string;
  action: string;
  from: string;
  to: string;
  operationId?: string;
  extraOperationIds: string[];
  external: boolean;
  branch: boolean;
  repeat: boolean;
  ambient: boolean;
}

export interface BranchEdge {
  from: string;
  to: string;
  label: string;
  flow: string;
}

export interface FlowDef {
  id: string;
  name: string;
  requirements: string[];
  steps: FlowStepDef[];
  branches: BranchEdge[];
}

export interface Operation {
  operationId: string;
  method: string;
  path: string;
  internal: boolean;
  flowSteps: string[];
  roles: string[] | undefined;
}

export interface Contract {
  basePath: string;
  operations: Operation[];
}

export interface TestCaseDef {
  id: string;
  title: string;
  /** Parsed, non-descriptive Covers items: requirement units, step IDs, branch edges `A→B`, risks. */
  covers: string[];
  level: string;
  slice?: string;
}

export interface TaskDef {
  id: string;
  title: string;
  milestone: string;
  tcs: string[];
}

export interface RequirementUnit {
  /** e.g. `BR-001`, `BE-012/AC1`, `BE-041` (requirement without ACs). */
  unit: string;
  requirement: string;
}

export interface GateRow {
  gate: string;
  name: string;
  status: string;
  round: string;
  review: string;
  date: string;
}

export interface MilestoneRow {
  id: string;
  name: string;
  status: string;
  g3m: string;
}

export interface HarnessState {
  gates: GateRow[];
  milestones: MilestoneRow[];
}

export type TcResult = 'passed' | 'failed' | 'not-run';

export interface TestResult {
  title: string;
  status: 'passed' | 'failed' | 'skipped';
  tcs: string[];
  realSmoke: boolean;
  source: string;
}

export interface RecordedCall {
  method: string;
  path: string;
  /** `null` when the path is under the API base path but matches no contract operation. */
  operationId: string | null;
}

export interface StepRecord {
  flow: string;
  step: string;
  status: 'passed' | 'failed';
  operations: RecordedCall[];
  test: string;
  durationMs: number;
}

export interface FlowTrace {
  schema: 'flow-trace/1';
  test: string;
  steps: StepRecord[];
  unattributed: RecordedCall[];
}

export interface LoadedTrace extends FlowTrace {
  source: string;
}

export interface Inputs {
  flows: FlowDef[];
  /** Where operationIds came from: `flows.yaml`, or `flows.planned.yaml` for values flows.yaml left empty. */
  operationIdSource: Record<string, 'flows.yaml' | 'flows.planned.yaml'>;
  interactionSteps: Map<string, string[]>;
  contract: Contract;
  testCases: TestCaseDef[];
  requirementIds: Set<string>;
  requirementUnits: RequirementUnit[];
  /** flow or step ID → slice (from TEST_PLAN §5.2). */
  slices: Map<string, string>;
  tasks: TaskDef[];
  harness: HarnessState;
  results: TestResult[];
  traces: LoadedTrace[];
  /** Committed `StepId` union, when present, to check it against flows.yaml. */
  stepIdsSource?: string;
}

export interface Problem {
  rule: string;
  detail: string;
  /** Warnings are printed and listed in summary.json but do not fail the run. */
  warning?: boolean;
}
