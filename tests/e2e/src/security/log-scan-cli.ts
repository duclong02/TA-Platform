#!/usr/bin/env node
// pnpm security:log-scan   (TC-113, local part)
// Run after a full E2E run (`pnpm e2e`): scans the captured backend and Worker logs for every
// personal value in the E2E database and every value the security specs planted. Exit 1 on a hit,
// or when the logs are too empty to prove anything.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SERVER_LOG_DIR } from '../env.ts';
import { databaseCanaries, plantedCanaries } from './canaries.ts';
import { MIN_CANARY_LENGTH, scanLog } from './log-scan.ts';

const planted = plantedCanaries();
const stored = await databaseCanaries();
const canaries = [...planted, ...stored];
const usable = new Set(
  canaries.filter((c) => c.value.trim().length >= MIN_CANARY_LENGTH).map((c) => c.value),
);
console.log(
  `log-scan: ${planted.length} planted and ${stored.length} database values (${usable.size} distinct of ${MIN_CANARY_LENGTH}+ characters)`,
);

let failed = false;
for (const name of ['backend', 'worker']) {
  const file = join(SERVER_LOG_DIR, `${name}.log`);
  if (!existsSync(file)) {
    console.error(`log-scan: ${file} is missing: run \`pnpm e2e\` first`);
    failed = true;
    continue;
  }
  const text = readFileSync(file, 'utf8');
  const requests = text.split('\n').filter((l) => l.includes('"route":')).length;
  const hits = scanLog(name, text, canaries);
  console.log(
    `log-scan: ${name}.log ${text.split('\n').length} lines, ${requests} request lines, ${hits.length} hit(s)`,
  );
  if (requests < 100) {
    console.error(`log-scan: ${name}.log has ${requests} request lines; too few for a full run`);
    failed = true;
  }
  for (const h of hits.slice(0, 50))
    console.error(`log-scan: HIT ${h.source}.log:${h.line} ${h.kind} ${JSON.stringify(h.value)}`);
  if (hits.length > 0) failed = true;
}
if (usable.size < 20) {
  console.error('log-scan: too few values to scan for; is this the database of the run?');
  failed = true;
}
console.log(failed ? 'log-scan: FAILED' : 'log-scan: OK');
process.exit(failed ? 1 : 0);
