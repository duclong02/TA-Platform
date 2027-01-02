#!/usr/bin/env node
// pnpm smoke:proxy -- --env local|stg|prod [--url <backend origin>]   (T-067, TC-121)
// Calls every contract operation straight on the backend (on Cloud Run: the run.app address),
// without X-Proxy-Auth and with a wrong one. Every answer must be 403. Bodies are empty, so
// nothing can change even if the guard were broken on a write. No credentials are needed.
// local: the running backend (tests/e2e/src/stack/serve.ts backend). stg/prod: --url or
// SMOKE_BACKEND_URL. STAGING RUN NOT DONE YET.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseContract } from '@tahub/workflow-graph';
import { BACKEND_ORIGIN, CONTRACT_PATH } from '../env.ts';
import { buildMatrix, fillPath, isStateChanging } from './matrix.ts';

const args = process.argv.slice(2).filter((a) => a !== '--');
const value = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args[i + 1];
};

const env = value('env') ?? 'local';
const url =
  value('url') ?? process.env.SMOKE_BACKEND_URL ?? (env === 'local' ? BACKEND_ORIGIN : undefined);
if (!['local', 'stg', 'prod'].includes(env) || url === undefined) {
  console.error('usage: smoke:proxy -- --env local|stg|prod [--url <backend origin>]');
  process.exit(2);
}

const rows = buildMatrix(parseContract(readFileSync(CONTRACT_PATH, 'utf8'))).filter(
  (r) => r.access !== 'INTERNAL',
);
let failures = 0;
let calls = 0;
for (const row of rows) {
  for (const headers of [{}, { 'X-Proxy-Auth': 'not-the-secret' }] as Record<string, string>[]) {
    const res = await fetch(
      `${url.replace(/\/$/, '')}/api/v1${fillPath(row.path, {}, () => randomUUID())}`,
      {
        method: row.method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        ...(isStateChanging(row.method) && row.method !== 'DELETE' ? { body: '{}' } : {}),
        redirect: 'manual',
      },
    );
    calls++;
    if (res.status !== 403) {
      failures++;
      console.error(`smoke:proxy: ${row.operationId} answered ${res.status}, expected 403`);
    }
  }
}
console.log(
  `smoke:proxy (${env}): ${rows.length} operations, ${calls} calls, ${failures} not refused`,
);
process.exit(failures === 0 ? 0 : 1);
