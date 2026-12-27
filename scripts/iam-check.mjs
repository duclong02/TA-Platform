// pnpm iam:check -- --env stg|prod   (T-010, TC-148; run by the deployer, who can read IAM,
// the billing account's policy and the secrets)
//   --env-file FILE   settings (default infra/env/<env>.env)
//   --record FILE     also write what was read (no secret values, no personal addresses)
//   --from-file FILE  check a recording instead of the live project
// Exit 0: the rights are exactly those of ADR-0012. 1: they differ. 2: could not check.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { collect, evaluate } from './lib/iam-check.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const REQUIRED = [
  'PROJECT_ID',
  'REGION',
  'BILLING_ACCOUNT',
  'GITHUB_REPO',
  'DEPLOYER_MEMBER',
  'CF_ACCOUNT_ID',
  'R2_BUCKET_CV',
  'R2_BUCKET_BACKUPS',
  'R2_BUCKET_OPS',
];

function readSettings(file, env) {
  if (!existsSync(file)) throw new Error(`no settings file ${file}`);
  const settings = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (m) settings[m[1]] = m[2];
  }
  if (settings.ENV_NAME !== env) throw new Error(`${file} is not for --env ${env}`);
  const empty = [...REQUIRED, ...(env === 'stg' ? ['CTO_STAGING_MEMBER'] : [])].filter(
    (k) => !settings[k],
  );
  if (empty.length > 0) throw new Error(`${file}: empty ${empty.join(', ')}`);
  return settings;
}

async function gcloud(args) {
  try {
    const { stdout } = await promisify(execFile)('gcloud', args, { maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (e) {
    // The command line holds names only; its output could hold a value, so only the first line of
    // the error is kept.
    const why = String(e.stderr || e.message)
      .trim()
      .split('\n')[0];
    throw new Error(`gcloud ${args.slice(0, 4).join(' ')} failed: ${why}`);
  }
}

export async function main(argv, { run = gcloud, fetchImpl, out = console } = {}) {
  try {
    const { values } = parseArgs({
      args: argv.filter((a) => a !== '--'),
      options: {
        env: { type: 'string' },
        'env-file': { type: 'string' },
        'from-file': { type: 'string' },
        record: { type: 'string' },
      },
    });
    const env = values.env;
    if (env !== 'stg' && env !== 'prod')
      throw new Error('usage: pnpm iam:check -- --env stg|prod [--from-file F] [--record F]');
    const settings = readSettings(
      values['env-file'] ?? join(root, 'infra', 'env', `${env}.env`),
      env,
    );
    const snapshot = values['from-file']
      ? JSON.parse(readFileSync(values['from-file'], 'utf8'))
      : await collect({ settings, run, fetchImpl });
    if (values.record)
      writeFileSync(values.record, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 });
    const expected = JSON.parse(
      readFileSync(join(root, 'infra', 'gcp', 'expected-rights.json'), 'utf8'),
    );
    const { findings, table } = evaluate(expected, snapshot, settings);
    for (const row of table) out.log(row);
    if (findings.length === 0) {
      out.log(`iam:check ${env}: OK, the rights match ADR-0012`);
      return 0;
    }
    for (const f of findings) out.error(`FAIL ${f}`);
    out.error(`iam:check ${env}: ${findings.length} difference(s) from ADR-0012`);
    return 1;
  } catch (e) {
    out.error(`iam:check could not run: ${e.message}`);
    return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
