import type { FlowDef } from './model.ts';

/** Source text of `src/step-ids.ts`, the `StepId` union that makes `flowStep` type-safe. */
export function renderStepIds(flows: FlowDef[]): string {
  const ids = flows.flatMap((f) => f.steps.map((s) => s.id));
  return [
    '// Generated from docs/requirements/flows.yaml by `pnpm --filter @tahub/workflow-graph gen:step-ids`.',
    '// Do not edit. The consistency check fails when this file and flows.yaml disagree.',
    'export const STEP_IDS = [',
    ...ids.map((id) => `  '${id}',`),
    '] as const;',
    '',
    'export type StepId = (typeof STEP_IDS)[number];',
    '',
  ].join('\n');
}
