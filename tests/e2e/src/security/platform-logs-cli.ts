#!/usr/bin/env node
// pnpm security:platform-logs -- --env stg --project <gcp project> [--since <ISO time>]
// STAGING ONLY (TC-113, G2-05). NOT RUN YET: it needs the staging project and a full E2E run there.
// Prints the Cloud Logging queries (Cloud Run request and application logs, api and worker) for
// the values planted by the security specs of that run; run each and expect no entry. Cloudflare
// Worker logs have no gcloud query: search the same values in the Workers Logs view of the
// dashboard (invocation logs are off, apps/frontend/wrangler.jsonc).
import { plantedCanaries } from './canaries.ts';
import { cloudLoggingFilters } from './log-scan.ts';

const args = process.argv.slice(2).filter((a) => a !== '--');
const value = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args[i + 1];
};

const env = value('env');
const project = value('project');
const since = new Date(value('since') ?? Date.now() - 24 * 3600_000);
if ((env !== 'stg' && env !== 'prod') || project === undefined || Number.isNaN(since.getTime())) {
  console.error('usage: security:platform-logs -- --env stg|prod --project <id> [--since <ISO>]');
  process.exit(2);
}
const canaries = plantedCanaries(value('canaries'));
if (canaries.length === 0) {
  console.error('platform-logs: no planted values; run the @security E2E against staging first');
  process.exit(1);
}
for (const filter of cloudLoggingFilters(project, env, canaries, since)) {
  console.log(
    `gcloud logging read --project ${project} --limit 20 --format=json '${filter.replace(/'/g, `'\\''`)}'`,
  );
}
