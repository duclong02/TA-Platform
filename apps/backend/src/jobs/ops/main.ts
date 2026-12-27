// `node dist/jobs/ops/main.js --mode=hourly|refresh` (T-070; ADR-0012 review 3). The mode is fixed
// by the job definition: `tahub-ops` (Scheduler ops-hourly) or `tahub-ops-refresh` (started by the
// API after a user change). Exit 0 = done, 1 = a step failed, 2 = no known mode: nothing is done.
import { runJobMain } from '../job-context.js';
import { parseMode } from './mode.js';
import { createOpsContext } from './ops-context.js';
import { runHourly, runRefresh } from './run-ops.js';

const mode = parseMode(process.argv.slice(2));
if (mode === null) {
  process.stderr.write(
    `${JSON.stringify({ level: 'error', msg: 'ops job: use --mode=hourly or --mode=refresh' })}\n`,
  );
  process.exitCode = 2;
} else {
  runJobMain(`ops ${mode}`, () => {
    const ctx = createOpsContext(mode);
    return mode === 'hourly' ? runHourly(ctx) : runRefresh(ctx);
  });
}
