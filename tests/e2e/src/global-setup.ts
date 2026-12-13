// Runs once before the suite: old flow traces are removed so `pnpm workflow-graph` reads only
// this run's evidence (a stale passing trace must never hide a step that now fails).
import { mkdirSync, rmSync } from 'node:fs';
import { FLOW_TRACE_DIR } from './env.ts';

export default function globalSetup(): void {
  rmSync(FLOW_TRACE_DIR, { recursive: true, force: true });
  mkdirSync(FLOW_TRACE_DIR, { recursive: true });
}
