// Runs once before the suite: old flow traces are removed so `pnpm workflow-graph` reads only
// this run's evidence (a stale passing trace must never hide a step that now fails). Locks left
// by an aborted run are removed too (src/lock.ts). The captured-mail directory is emptied by the
// backend server start (src/stack/serve.ts), which owns it.
import { mkdirSync, rmSync } from 'node:fs';
import { CANARY_FILE, FLOW_TRACE_DIR, LOCK_DIR } from './env.ts';

export default function globalSetup(): void {
  rmSync(FLOW_TRACE_DIR, { recursive: true, force: true });
  mkdirSync(FLOW_TRACE_DIR, { recursive: true });
  rmSync(LOCK_DIR, { recursive: true, force: true });
  mkdirSync(LOCK_DIR, { recursive: true });
  rmSync(CANARY_FILE, { force: true }); // TC-113: values of this run only
}
