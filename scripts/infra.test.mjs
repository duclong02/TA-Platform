// T-010: the provisioning scripts of infra/, without any cloud account.
//   1. shellcheck
//   2. --dry-run of every script against stg.env.example: runs nothing, and shows the sizes, limits,
//      flags, schedules and rights of the plan and ADRs
//   3. real runs against recording stubs with canary secrets: a secret reaches a tool on stdin or
//      in a private file, never as an argument and never in the output
//   4. every gcloud flag exists in the installed gcloud (skipped without gcloud, except in CI)
// All values are synthetic. Run: pnpm infra:test
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { flagsOf } from './lib/gcloud-help.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const infra = join(root, 'infra');
const example = join(infra, 'env', 'stg.env.example');
const prodExample = join(infra, 'env', 'prod.env.example');
const SCRIPTS = [
  'gcp/10-apis.sh',
  'gcp/20-artifact-registry.sh',
  'gcp/30-service-accounts.sh',
  'gcp/40-wif.sh',
  'gcp/50-secrets.sh',
  'gcp/60-tasks.sh',
  'gcp/70-run.sh',
  'gcp/80-iam.sh',
  'gcp/85-scheduler.sh',
  'gcp/90-budget.sh',
  'gcp/95-observability.sh',
  'gcp/96-observability-check.sh',
  'neon/setup.sh',
  'r2/setup.sh',
  'cloudflare/worker.sh',
  'github/settings.sh',
  'rehearsal/rollback.sh',
  'rehearsal/restore-drill.sh',
  'rehearsal/migration-dry-run.sh',
  'rehearsal/neon-outage-drill.sh',
];
const isRehearsal = (s) => s.startsWith('rehearsal/'); // staging only (T-059)
const CLOUD_TOOLS = ['gcloud', 'aws', 'curl', 'psql', 'gh', 'pnpm', 'wrangler'];

const tmp = mkdtempSync(join(tmpdir(), 'tahub-infra-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function stubDir(name, scripts) {
  const dir = mkdtempSync(join(tmp, `${name}-`));
  for (const [tool, body] of Object.entries(scripts)) {
    writeFileSync(join(dir, tool), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, tool), 0o755);
  }
  return dir;
}

function runScript(script, { args = [], env = {}, path }) {
  const r = spawnSync('bash', [join(infra, script), ...args], {
    encoding: 'utf8',
    env: { HOME: tmp, TMPDIR: tmp, PATH: `${path}:${process.env.PATH}`, ...env },
    cwd: tmp,
  });
  return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
}

// Any cloud tool that a dry run calls leaves a mark and fails.
const touched = join(tmp, 'touched');
const tripwire = stubDir(
  'tripwire',
  Object.fromEntries(CLOUD_TOOLS.map((t) => [t, `echo "${t} $*" >>'${touched}'; exit 99`])),
);
const dry = (script, env = {}) =>
  runScript(script, { args: ['--dry-run', '--env-file', example], env, path: tripwire });
const fresh = Object.fromEntries(SCRIPTS.map((s) => [s, dry(s)]));
const again = Object.fromEntries(SCRIPTS.map((s) => [s, dry(s, { DRY_RUN_EXISTS: '1' })]));

const lines = (script, re, runs = fresh) =>
  runs[script].out.split('\n').filter((l) => l.startsWith('+ ') && re.test(l));
function line(script, re, runs = fresh) {
  const found = lines(script, re, runs);
  assert.equal(found.length, 1, `${script}: expected one command like ${re}, got ${found.length}`);
  return found[0];
}
function has(text, ...parts) {
  for (const p of parts) assert.ok(text.includes(p), `missing "${p}" in: ${text}`);
}

describe('static checks', () => {
  it('shellcheck is clean', (t) => {
    const probe = spawnSync('shellcheck', ['--version']);
    if (probe.error && !process.env.CI) return t.skip('shellcheck is not installed');
    const files = ['lib.sh', ...SCRIPTS].map((f) => join(infra, f));
    const r = spawnSync('shellcheck', ['-x', '-P', 'SCRIPTDIR', ...files], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  it('lists every script of infra/ and each is executable', () => {
    const onDisk = ['gcp', 'neon', 'r2', 'cloudflare', 'github', 'rehearsal'].flatMap((d) =>
      readdirSync(join(infra, d))
        .filter((f) => f.endsWith('.sh'))
        .map((f) => `${d}/${f}`),
    );
    assert.deepEqual(onDisk.sort(), [...SCRIPTS].sort());
    for (const s of SCRIPTS) assert.ok(statSync(join(infra, s)).mode & 0o100, `${s} +x`);
  });

  it('the example settings hold no value that names a real account or person', () => {
    const text = readFileSync(example, 'utf8');
    for (const key of [
      'PROJECT_ID',
      'BILLING_ACCOUNT',
      'DEPLOYER_MEMBER',
      'CTO_STAGING_MEMBER',
      'NOTIFY_EMAIL_01',
      'CF_ACCOUNT_ID',
      'CF_WORKERS_SUBDOMAIN',
      'NEON_ORG_ID',
    ])
      assert.match(text, new RegExp(`^${key}=$`, 'm'));
    assert.match(text, /^REGION=asia-southeast1$/m);
    assert.match(text, /^GITHUB_REPO=duclong02\/TA-Platform$/m);
    const ignored = spawnSync('git', ['check-ignore', '-q', 'infra/env/stg.env'], { cwd: root });
    assert.equal(ignored.status, 0, 'infra/env/stg.env must be gitignored');
  });

  it('R1-08: the restore runbook re-applies every migration that grants rights or sets role defaults', () => {
    const runbook = readFileSync(join(root, 'docs', 'runbooks', 'database-backup.md'), 'utf8');
    const listed = /^\s*for m in ([\w ]+); do$/m.exec(runbook)?.[1].split(' ');
    const migrations = join(root, 'apps', 'backend', 'prisma', 'migrations');
    const needed = readdirSync(migrations)
      .filter((name) => !name.endsWith('.toml'))
      .filter((name) =>
        /\b(GRANT|ALTER ROLE|ALTER DATABASE|ALTER DEFAULT PRIVILEGES)\b/.test(
          readFileSync(join(migrations, name, 'migration.sql'), 'utf8').replace(/^\s*--.*$/gm, ''),
        ),
      )
      .sort();
    assert.ok(needed.includes('0011_utc_sessions'));
    assert.deepEqual(listed, needed);
    for (const file of ['check-grants.sql', 'check-timezone.sql'])
      assert.ok(runbook.includes(`-f infra/neon/${file}`), `the restore runs ${file}`);
  });
});

describe('--dry-run', () => {
  it('every script succeeds on the example settings, new and re-run, and calls nothing', () => {
    for (const s of SCRIPTS) {
      assert.equal(fresh[s].code, 0, `${s}: ${fresh[s].all}`);
      assert.equal(again[s].code, 0, `${s} (re-run): ${again[s].all}`);
    }
    assert.equal(existsSync(touched), false, existsSync(touched) && readFileSync(touched, 'utf8'));
  });

  it('refuses an unknown setting and a secrets directory inside the repository', () => {
    const bad = join(tmp, 'bad.env');
    writeFileSync(bad, 'PROJCT_ID=x\n');
    const a = runScript('gcp/10-apis.sh', {
      args: ['--dry-run', '--env-file', bad],
      path: tripwire,
    });
    assert.notEqual(a.code, 0);
    has(a.err, 'unknown key PROJCT_ID');
    writeFileSync(bad, `SECRETS_DIR=${join(root, 'infra', 'secrets')}\n`);
    const b = runScript('gcp/10-apis.sh', {
      args: ['--dry-run', '--env-file', bad],
      path: tripwire,
    });
    has(b.err, 'outside the repository');
  });

  it('a real run stops on an empty setting before calling anything', () => {
    const r = runScript('gcp/10-apis.sh', { args: ['--env-file', example], path: tripwire });
    assert.notEqual(r.code, 0);
    has(r.err, 'PROJECT_ID is empty');
    assert.equal(existsSync(touched), false);
  });

  it('enables the APIs and keeps 3 images in a Singapore repository', () => {
    const apis = line('gcp/10-apis.sh', /services enable/);
    for (const api of [
      'run',
      'artifactregistry',
      'secretmanager',
      'cloudtasks',
      'cloudscheduler',
      'iamcredentials',
      'sts',
      'monitoring',
      'billingbudgets',
    ])
      has(apis, `${api}.googleapis.com`);
    has(
      line('gcp/20-artifact-registry.sh', /repositories create/),
      'create tahub',
      '--location asia-southeast1',
      '--repository-format docker',
    );
    has(line('gcp/20-artifact-registry.sh', /set-cleanup-policies/), '--no-dry-run');
    const policy = JSON.parse(
      readFileSync(join(infra, 'gcp', 'artifact-registry-cleanup-policy.json'), 'utf8'),
    );
    assert.equal(policy[0].mostRecentVersions.keepCount, 3);
  });

  it('creates four runtime accounts, two invoker accounts and the deploy account', () => {
    const names = lines('gcp/30-service-accounts.sh', /service-accounts create/).map(
      (l) => l.match(/create (\S+)/)[1],
    );
    assert.deepEqual(
      names,
      ['api', 'worker', 'ops', 'backup', 'scheduler', 'tasks', 'deploy'].map(
        (n) => `tahub-${n}-stg`,
      ),
    );
    assert.equal(lines('gcp/30-service-accounts.sh', /create/, again).length, 0);
  });

  it('binds Workload Identity Federation to the main branch of the repository only', () => {
    const provider = line('gcp/40-wif.sh', /providers create-oidc/);
    has(
      provider,
      'assertion.repository==',
      'duclong02/TA-Platform',
      'assertion.ref==',
      'refs/heads/main',
      '&&',
      'https://token.actions.githubusercontent.com',
    );
    line('gcp/40-wif.sh', /providers update-oidc/, again);
    has(
      line('gcp/40-wif.sh', /workloadIdentityUser/),
      'attribute.repository/duclong02/TA-Platform',
    );
  });

  it('lets GitHub push the first image before any service exists', () => {
    // main.yml pushes the image that 70-run.sh deploys; 80-iam.sh can only run after that.
    has(
      line('gcp/40-wif.sh', /artifacts repositories add-iam-policy-binding tahub /),
      'serviceAccount:tahub-deploy-stg@',
      'roles/artifactregistry.writer',
    );
    assert.equal(lines('gcp/80-iam.sh', /artifacts repositories/).length, 0);
  });

  it('makes one secret per runtime in Singapore, read by that runtime only, fed on stdin', () => {
    const s = 'gcp/50-secrets.sh';
    for (const name of ['api', 'worker', 'ops', 'backup']) {
      has(line(s, new RegExp(`secrets create tahub-${name}-stg`)), '--locations asia-southeast1');
      has(
        line(s, new RegExp(`add-iam-policy-binding tahub-${name}-stg`)),
        `serviceAccount:tahub-${name}-stg@`,
        'roles/secretmanager.secretAccessor',
      );
      has(line(s, new RegExp(`versions add tahub-${name}-stg`)), '--data-file=-');
    }
    has(line(s, /add-iam-policy-binding tahub-smoke-stg/), 'tahub-deploy-stg@');
    has(fresh[s].out, '# tahub-worker-stg keys: databaseUrl r2AccessKeyId r2SecretAccessKey\n');
  });

  it('creates the parse-cv queue with the ADR-0009 start values', () => {
    for (const runs of [fresh, again])
      has(
        line('gcp/60-tasks.sh', /tasks queues/, runs),
        'parse-cv',
        '--location asia-southeast1',
        '--max-attempts 3',
        '--min-backoff 5s',
        '--max-backoff 30s',
        '--max-concurrent-dispatches 3',
      );
  });

  it('deploys the api public and the worker private with the sizes of ADR-0011', () => {
    const api = line('gcp/70-run.sh', /run deploy tahub-api-stg/);
    has(
      api,
      '--region asia-southeast1',
      '--allow-unauthenticated',
      '--cpu 1 ',
      '--memory 2Gi',
      '--concurrency 40',
      '--min-instances 0',
      '--cpu-boost',
      '--service-account tahub-api-stg@',
      '--set-secrets /secrets/api.json=tahub-api-stg:latest',
      '--max-instances 3',
      '--execution-environment gen2',
    );
    assert.ok(!api.includes('--no-allow-unauthenticated'));
    has(
      line('gcp/70-run.sh', /run deploy tahub-worker-stg/),
      '--no-allow-unauthenticated',
      '--cpu 2 ',
      '--memory 2Gi',
      '--concurrency 1 ',
      '--min-instances 0',
      '--max-instances 3',
      '--timeout 180',
      '--cpu-boost',
      '--service-account tahub-worker-stg@',
      '--set-secrets /secrets/worker.json=tahub-worker-stg:latest',
      '--execution-environment gen2',
    );
    // Secrets are mounted files (a path on the left), never environment variables.
    for (const l of lines('gcp/70-run.sh', /--set-secrets/))
      assert.match(l, /--set-secrets \/secrets\/[a-z]+\.json=/);
  });

  it('runs every job on the second generation, the only one jobs have', () => {
    // The sandboxing of the parser (prlimit, unshare) needs gen2. Jobs "only use the second
    // generation execution environment, and this cannot be changed", so no flag is passed:
    // https://docs.cloud.google.com/run/docs/configuring/execution-environments
    const jobs = lines('gcp/70-run.sh', /run jobs deploy/);
    assert.equal(jobs.length, 8);
    for (const l of jobs) assert.ok(!l.includes('gen1'), l);
  });

  it('gives the two ops jobs their fixed mode, one account and one secret', () => {
    for (const [job, mode] of [
      ['tahub-ops-stg', 'hourly'],
      ['tahub-ops-refresh-stg', 'refresh'],
    ]) {
      const l = line('gcp/70-run.sh', new RegExp(`jobs deploy ${job} `));
      has(
        l,
        `--args=--mode=${mode}`,
        '--cpu 1 ',
        '--memory 512Mi',
        '--task-timeout 120s',
        'tahub-ops-stg@',
        '/secrets/ops.json=tahub-ops-stg:latest',
      );
    }
  });

  it('gives the ops jobs their settings from one file and no retries (T-070)', () => {
    for (const job of ['tahub-ops-stg', 'tahub-ops-refresh-stg'])
      has(
        line('gcp/70-run.sh', new RegExp(`jobs deploy ${job} `)),
        '--command node,dist/jobs/ops/main.js',
        // A retry would be a second database wake-up in the same hour (TC-140).
        '--max-retries 0',
        'ops.yaml',
      );
    const out = fresh['gcp/70-run.sh'].out;
    for (const setting of [
      'APP_ENV=staging',
      'SECRETS_FILE=/secrets/ops.json',
      'OPS_BUCKET=tahub-stg-ops',
    ])
      assert.ok(out.includes(`env tahub-ops-stg ${setting}`), `missing ${setting}`);
    for (const key of ['R2_ACCOUNT_ID', 'EMAIL_FROM', 'NEON_PROJECT_ID', 'GCP_PROJECT_ID'])
      assert.match(out, new RegExp(`env tahub-ops-stg ${key}=.`));
    assert.doesNotMatch(out, /env tahub-ops-stg (BACKUP_BUCKET|ENABLE_TEST_HOOKS|TEST_NOW)/);
  });

  it('gives the backup and restore-test jobs their entry, one account and no retries (T-053)', () => {
    for (const [job, entry, memory] of [
      ['tahub-backup-stg', 'dist/jobs/backup/main.js', '1Gi'],
      ['tahub-restore-test-stg', 'dist/jobs/restore-test/main.js', '2Gi'],
    ]) {
      const l = line('gcp/70-run.sh', new RegExp(`jobs deploy ${job} `));
      has(
        l,
        `--command node,${entry}`,
        `--memory ${memory}`,
        '--max-retries 0',
        'tahub-backup-stg@',
        '/secrets/backup.json=tahub-backup-stg:latest',
        'backup.yaml',
      );
    }
    const env = lines('gcp/70-run.sh', /./, fresh);
    assert.ok(!env.some((l) => /BACKUP_DATE_OVERRIDE|ENABLE_TEST_HOOKS/.test(l)));
    for (const setting of [
      'APP_ENV=staging',
      'SECRETS_FILE=/secrets/backup.json',
      'BACKUP_BUCKET=tahub-stg-backups',
      'OPS_BUCKET=tahub-stg-ops',
    ])
      assert.ok(
        fresh['gcp/70-run.sh'].out.includes(`env tahub-backup-stg ${setting}`),
        `missing ${setting}`,
      );
    assert.match(fresh['gcp/70-run.sh'].out, /env tahub-backup-stg EMAIL_FROM=/);
    assert.match(fresh['gcp/70-run.sh'].out, /env tahub-backup-stg R2_ACCOUNT_ID=/);
  });

  it('creates one probe job per runtime under that runtime, on staging only', () => {
    for (const r of ['api', 'worker', 'ops', 'backup'])
      has(
        line('gcp/70-run.sh', new RegExp(`jobs deploy tahub-probe-${r}-stg`)),
        `--service-account tahub-${r}-stg@`,
        `/secrets/${r}.json=tahub-${r}-stg:latest`,
        `--args=--probe=${r}`,
        '--max-retries 0',
      );
    for (const s of ['gcp/70-run.sh', 'gcp/80-iam.sh']) {
      const r = runScript(s, { args: ['--dry-run', '--env-file', prodExample], path: tripwire });
      assert.equal(r.code, 0, r.all);
      assert.ok(!/probe|serviceAccountTokenCreator/.test(r.out), `${s}: staging-only rights`);
    }
  });

  it('grants the invoker rights of ADR-0012 and nothing that allows overrides to a runtime', () => {
    const s = 'gcp/80-iam.sh';
    const invoker = lines(s, /roles\/run\.invoker/).map((l) => {
      const [, kind, target] = l.match(/run (services|jobs) add-iam-policy-binding (\S+)/);
      return `${l.match(/serviceAccount:(tahub-[a-z]+)-stg@/)[1]} ${kind}:${target}`;
    });
    assert.deepEqual(invoker.sort(), [
      'tahub-api jobs:tahub-ops-refresh-stg',
      'tahub-scheduler jobs:tahub-backup-stg',
      'tahub-scheduler jobs:tahub-ops-stg',
      'tahub-scheduler jobs:tahub-restore-test-stg',
      'tahub-scheduler services:tahub-worker-stg',
      'tahub-tasks services:tahub-worker-stg',
    ]);
    for (const l of lines(s, /roles\/run\.developer|jobsExecutorWithOverrides/))
      has(l, 'tahub-deploy-stg@');
    for (const l of lines(s, /billing/i)) assert.fail(`no billing right: ${l}`);
    const project = lines(s, /projects add-iam-policy-binding/).map(
      (l) => `${l.match(/serviceAccount:tahub-([a-z]+)-/)[1]} ${l.match(/--role (\S+)/)[1]}`,
    );
    assert.deepEqual(project.sort(), [
      'ops roles/monitoring.notificationChannelEditor',
      'ops roles/monitoring.viewer',
      'worker roles/logging.logWriter',
      'worker roles/monitoring.metricWriter',
    ]);
  });

  it('creates four Scheduler jobs in Asia/Ho_Chi_Minh, the unbuilt ones paused', () => {
    const s = 'gcp/85-scheduler.sh';
    const cron = {
      'maintenance-hourly-stg': "'0 * * * *'",
      'ops-hourly-stg': "'0 * * * *'",
      'backup-daily-stg': "'0 2 * * *'",
      'restore-test-monthly-stg': "'0 3 1 * *'",
    };
    assert.equal(lines(s, /jobs create http/).length, 4);
    for (const [name, schedule] of Object.entries(cron))
      has(
        line(s, new RegExp(`create http ${name} `)),
        `--schedule ${schedule}`,
        '--time-zone Asia/Ho_Chi_Minh',
        '--location asia-southeast1',
        'tahub-scheduler-stg@',
      );
    has(
      line(s, /create http maintenance/),
      '/internal/maintenance',
      '--oidc-service-account-email',
      '--oidc-token-audience',
    );
    has(line(s, /create http ops-hourly/), 'jobs/tahub-ops-stg:run', '--oauth-service-account');
    assert.deepEqual(
      lines(s, /jobs pause/).map((l) => l.match(/pause (\S+)/)[1]),
      ['ops-hourly-stg', 'backup-daily-stg', 'restore-test-monthly-stg'],
    );
    for (const l of lines(s, /update http/, again)) {
      has(l, '--update-headers');
      assert.ok(!l.includes(' --headers '), '`update http` has no --headers');
    }
    assert.equal(lines(s, /update http/, again).length, 4);
  });

  it('budgets US$5 on the billing account with slots 01-05 of ten channels', () => {
    const s = 'gcp/90-budget.sh';
    assert.equal(lines(s, /-X POST .*notificationChannels/).length, 10);
    const budget = line(s, /budgets create/);
    has(budget, '--budget-amount 5USD', '--threshold-rule percent=1.0');
    assert.equal((budget.match(/<tahub-admin-\d\d>/g) ?? []).length, 5);
    line(s, /budgets update/, again);
  });

  it('creates the Neon project in Singapore at a fixed 0.25 CU and never prints a password', () => {
    const s = 'neon/setup.sh';
    has(
      line(s, /-X POST .*api\/v2\/projects$/),
      '"region_id":"aws-ap-southeast-1"',
      '"autoscaling_limit_min_cu":0.25',
      '"autoscaling_limit_max_cu":0.25',
      '"name":"tahub-stg"',
    );
    assert.equal(lines(s, /-X POST/, again).length, 0, 'a re-run creates no second project');
    has(fresh[s].out, "ALTER ROLE tahub_app LOGIN PASSWORD '***'");
  });

  it('makes private R2 buckets with CORS and the two lifecycle files', () => {
    const s = 'r2/setup.sh';
    for (const b of ['tahub-stg-cv', 'tahub-stg-backups', 'tahub-stg-ops']) {
      has(line(s, new RegExp(`bucket create ${b} `)), '--location apac');
      line(s, new RegExp(`dev-url disable ${b} `));
    }
    has(line(s, /put-bucket-cors/), '--bucket tahub-stg-cv');
    has(fresh[s].out, '"AllowedMethods":["PUT","GET"]', '"AllowedHeaders":["content-type"]');
    has(line(s, /lifecycle-configuration .*cv-lifecycle/), '--bucket tahub-stg-cv');
    has(line(s, /lifecycle-configuration .*backups-lifecycle/), '--bucket tahub-stg-backups');
    const expiry = (file) =>
      JSON.parse(readFileSync(join(infra, 'r2', file), 'utf8'))
        .Rules.filter((r) => r.Expiration)
        .map((r) => [r.Filter.Prefix, r.Expiration.Days, r.Status]);
    assert.deepEqual(expiry('backups-lifecycle.json'), [['daily/', 45, 'Enabled']]);
    assert.deepEqual(expiry('cv-lifecycle.json'), [['incoming/', 2, 'Enabled']]);
  });

  it('deploys the Worker tahub-stg with the api address and the secret on stdin', () => {
    const s = 'cloudflare/worker.sh';
    has(line(s, /wrangler deploy/), '--name tahub-stg', 'API_ORIGIN:https://tahub-api-stg-');
    has(line(s, /secret put/), 'secret put PROXY_AUTH_SECRET --name tahub-stg');
  });
});

// T-059: the same scripts with infra/env/prod.env.example. Nothing is forked per environment.
describe('--dry-run for production (T-059)', () => {
  const prodDry = (script, env = {}) =>
    runScript(script, { args: ['--dry-run', '--env-file', prodExample], env, path: tripwire });
  const prod = Object.fromEntries(SCRIPTS.map((s) => [s, prodDry(s)]));
  const prodAgain = Object.fromEntries(
    SCRIPTS.map((s) => [s, prodDry(s, { DRY_RUN_EXISTS: '1' })]),
  );
  const setting = (key) => new RegExp(`^${key}=(.*)$`, 'm').exec(readFileSync(prodExample, 'utf8'));

  it('the example holds the production values of the plan and no real account or person', () => {
    const want = {
      ENV_NAME: 'prod',
      APP_ENV: 'production',
      REGION: 'asia-southeast1',
      WORKER_NAME: 'tahub', // plan section 7.1: tahub.<account>.workers.dev
      R2_BUCKET_CV: 'tahub-prod-cv',
      R2_BUCKET_BACKUPS: 'tahub-prod-backups',
      R2_BUCKET_OPS: 'tahub-prod-ops',
      NEON_PROJECT_NAME: 'tahub-prod',
      NEON_REGION_ID: 'aws-ap-southeast-1',
      ENABLED_SCHEDULES: 'maintenance-hourly ops-hourly backup-daily restore-test-monthly',
    };
    for (const [key, value] of Object.entries(want)) assert.equal(setting(key)?.[1], value, key);
    for (const key of [
      'PROJECT_ID',
      'BILLING_ACCOUNT',
      'DEPLOYER_MEMBER',
      'NOTIFY_EMAIL_01',
      'CF_ACCOUNT_ID',
      'CF_WORKERS_SUBDOMAIN',
      'NEON_ORG_ID',
      'NEON_PROJECT_ID',
      'EMAIL_FROM',
      'IMAGE_TAG',
    ])
      assert.equal(setting(key)?.[1], '', key);
    assert.equal(setting('CTO_STAGING_MEMBER'), null, 'a staging-only setting');
    const ignored = spawnSync('git', ['check-ignore', '-q', 'infra/env/prod.env'], { cwd: root });
    assert.equal(ignored.status, 0, 'infra/env/prod.env must be gitignored');
  });

  it('every script succeeds, new and re-run, calls nothing and names nothing of staging', () => {
    for (const s of SCRIPTS.filter((x) => !isRehearsal(x))) {
      assert.equal(prod[s].code, 0, `${s}: ${prod[s].all}`);
      assert.equal(prodAgain[s].code, 0, `${s} (re-run): ${prodAgain[s].all}`);
      for (const r of [prod[s], prodAgain[s]])
        assert.doesNotMatch(r.out, /-stg\b|tahub-probe|serviceAccountTokenCreator/, s);
    }
    assert.equal(existsSync(touched), false, existsSync(touched) && readFileSync(touched, 'utf8'));
  });

  it('the rehearsals refuse production, dry run included', () => {
    for (const s of SCRIPTS.filter(isRehearsal)) {
      assert.notEqual(prod[s].code, 0, s);
      has(prod[s].err, 'rehearsals run on staging only');
      assert.equal(prod[s].out, '', s);
    }
  });

  // CTO decision #58: only a job of the GitHub environment `production` may act as production.
  it('gives the production identity only to jobs of the environment production (#58)', () => {
    const condition =
      "assertion.repository=='duclong02/TA-Platform' && assertion.ref=='refs/heads/main'";
    const required = `${condition} && assertion.environment=='production'`;
    for (const [runs, verb] of [
      [prod, 'create-oidc'],
      [prodAgain, 'update-oidc'], // a re-run tightens a provider made without it
    ]) {
      const l = line('gcp/40-wif.sh', new RegExp(`providers ${verb}`), runs);
      assert.ok(l.replaceAll("'\\''", "'").includes(`--attribute-condition '${required}'`), l);
    }
    // Staging is unchanged: repository and main.
    const stg = line('gcp/40-wif.sh', /providers create-oidc/).replaceAll("'\\''", "'");
    assert.ok(stg.includes(`--attribute-condition '${condition}'`), stg);
    assert.doesNotMatch(stg, /assertion\.environment/);
  });

  it('has its own accounts, secrets, services and jobs under -prod names (#54, #55)', () => {
    const named = (script, re) => lines(script, re, prod).map((l) => re.exec(l)[1]);
    assert.deepEqual(
      named('gcp/30-service-accounts.sh', /service-accounts create (\S+)/),
      ['api', 'worker', 'ops', 'backup', 'scheduler', 'tasks', 'deploy'].map(
        (n) => `tahub-${n}-prod`,
      ),
    );
    assert.deepEqual(
      named('gcp/50-secrets.sh', /secrets create (\S+)/),
      ['api', 'worker', 'ops', 'backup', 'smoke'].map((n) => `tahub-${n}-prod`),
    );
    has(
      line('gcp/50-secrets.sh', /add-iam-policy-binding tahub-smoke-prod/, prod),
      'tahub-deploy-prod@',
    );
    assert.deepEqual(named('gcp/70-run.sh', / run deploy (\S+)/), [
      'tahub-worker-prod',
      'tahub-api-prod',
    ]);
    assert.deepEqual(named('gcp/70-run.sh', / run jobs deploy (\S+)/), [
      'tahub-ops-prod',
      'tahub-ops-refresh-prod',
      'tahub-backup-prod',
      'tahub-restore-test-prod',
    ]);
    const out = prod['gcp/70-run.sh'].out;
    assert.match(out, /env tahub-api-prod APP_ENV=production$/m);
    assert.match(out, /env tahub-api-prod FRONTEND_ORIGIN=https:\/\/tahub\./);
    // All four schedules run, so the api may start the refresh job.
    assert.match(out, /env tahub-api-prod OPS_REFRESH_JOB=.*\/jobs\/tahub-ops-refresh-prod$/m);
    has(line('gcp/80-iam.sh', /queues add-iam-policy-binding parse-cv/, prod), 'tahub-api-prod@');
  });

  it('creates the 4 Scheduler jobs ENABLED under tahub-scheduler-prod', () => {
    const s = 'gcp/85-scheduler.sh';
    const created = lines(s, /jobs create http/, prod);
    assert.deepEqual(
      created.map((l) => / create http (\S+)/.exec(l)[1]),
      ['maintenance-hourly', 'ops-hourly', 'backup-daily', 'restore-test-monthly'].map(
        (n) => `${n}-prod`,
      ),
    );
    for (const l of created) has(l, 'tahub-scheduler-prod@');
    for (const runs of [prod, prodAgain]) assert.equal(lines(s, /jobs pause/, runs).length, 0);
  });

  it('uses Neon at a fixed 0.25 CU, the 45-day backups backstop, US$5 and the slots', () => {
    has(
      line('neon/setup.sh', /-X POST .*api\/v2\/projects$/, prod),
      '"name":"tahub-prod"',
      '"autoscaling_limit_min_cu":0.25',
      '"autoscaling_limit_max_cu":0.25',
    );
    has(
      line('r2/setup.sh', /lifecycle-configuration .*backups-lifecycle\.json/, prod),
      '--bucket tahub-prod-backups',
    );
    has(line('gcp/90-budget.sh', /budgets create/, prod), '--budget-amount 5USD');
    assert.equal(lines('gcp/90-budget.sh', /-X POST .*notificationChannels/, prod).length, 10);
    assert.match(prod['gcp/95-observability.sh'].out, /policy tahub-prod-backup:/);
    has(line('cloudflare/worker.sh', /wrangler deploy/, prod), '--name tahub ', 'tahub-api-prod-');
    has(line('cloudflare/worker.sh', /secret put/, prod), '--name tahub');
  });

  it('github/settings writes PROD_ names into the production environment only', () => {
    const variables = lines('github/settings.sh', /gh variable set /, prod);
    assert.ok(variables.length >= 7);
    for (const l of variables) {
      assert.match(l, / set PROD_[A-Z_]+ /);
      has(l, '--env production');
    }
    assert.deepEqual(
      lines('github/settings.sh', /gh secret set /, prod).map((l) => l.slice(2)),
      ['PROD_MIGRATION_DATABASE_URL', 'PROD_CLOUDFLARE_API_TOKEN'].map(
        (n) => `gh secret set ${n} --repo duclong02/TA-Platform --env production`,
      ),
    );
    for (const l of lines('github/settings.sh', /gh (variable|secret) set /))
      assert.doesNotMatch(l, /PROD_|--env production/);
  });

  // A copy of the staging file with only a few values changed must not create or overwrite
  // anything in staging.
  const refused = (name, change, message, extra = {}) =>
    it(`refuses ${name}`, () => {
      const dir = mkdtempSync(join(tmp, 'guard-'));
      const file = join(dir, 'prod.env');
      writeFileSync(file, change(readFileSync(prodExample, 'utf8')));
      for (const [other, text] of Object.entries(extra)) writeFileSync(join(dir, other), text);
      const r = runScript('gcp/10-apis.sh', {
        args: ['--dry-run', '--env-file', file],
        path: tripwire,
      });
      assert.notEqual(r.code, 0, r.all);
      has(r.err, message);
    });
  refused(
    'APP_ENV=staging with ENV_NAME=prod',
    (t) => t.replace('APP_ENV=production', 'APP_ENV=staging'),
    'APP_ENV must be production',
  );
  for (const key of [
    'R2_BUCKET_CV',
    'R2_BUCKET_BACKUPS',
    'R2_BUCKET_OPS',
    'WORKER_NAME',
    'NEON_PROJECT_NAME',
  ])
    refused(
      `a staging name in ${key}`,
      (t) => t.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=tahub-stg`),
      `${key} names the other environment`,
    );
  refused(
    'the project of stg.env (the queue and the channel slots are not named per environment)',
    (t) => t.replace(/^PROJECT_ID=.*$/m, 'PROJECT_ID=tahub-synthetic'),
    'PROJECT_ID is the project of stg.env',
    { 'stg.env': 'PROJECT_ID=tahub-synthetic\n' },
  );
});

// main.yml deploys onto what the scripts create; the two must name the same things.
describe('main.yml against the scripts', () => {
  const workflow = readFileSync(join(root, '.github', 'workflows', 'main.yml'), 'utf8');

  const release = readFileSync(join(root, 'scripts', 'ci', 'release', 'cloud-run.sh'), 'utf8');

  it('deploys to the services and the Worker that the scripts create', () => {
    assert.match(workflow, /API_SERVICE: tahub-api-stg$/m);
    for (const [variable, name] of [
      ['API', 'tahub-api'],
      ['WORKER', 'tahub-worker'],
    ]) {
      has(release, `${variable}="${name}-$ENV_NAME"`);
      line('gcp/70-run.sh', new RegExp(`run deploy ${name}-stg `));
    }
    // wrangler.jsonc has no env section: `--env stg` would publish "tahub-local-stg" on localhost.
    const deploy = workflow.match(/wrangler deploy[^\n]*/g) ?? [];
    assert.equal(deploy.length, 1);
    has(deploy[0], '--name tahub-stg', '--var "API_ORIGIN:$api_url"');
    assert.ok(!deploy[0].includes('--env'));
  });

  // Decision #54: every job that runs the backend image moves with the services (probes aside).
  const imageJobs = () =>
    lines('gcp/70-run.sh', / run jobs deploy (?!tahub-probe-)/).map((l) => ({
      name: / jobs deploy (\S+)/.exec(l)[1],
      account: / --service-account (\S+)/.exec(l)[1],
    }));
  const names = () =>
    imageJobs()
      .map((j) => j.name)
      .sort();

  it('updates the four job images together with the services, after the smoke check', () => {
    assert.deepEqual(names(), [
      'tahub-backup-stg',
      'tahub-ops-refresh-stg',
      'tahub-ops-stg',
      'tahub-restore-test-stg',
    ]);
    const listed = /^JOBS=\(([^)]*)\)/m.exec(release)?.[1].match(/tahub-[a-z-]+(?=-\$ENV_NAME)/g);
    assert.deepEqual(listed?.map((j) => `${j}-stg`).sort(), names());
    assert.ok(workflow.indexOf('cloud-run.sh smoke') < workflow.indexOf('cloud-run.sh shift'));
  });

  it('gives the deploy account what updating exactly those jobs needs', () => {
    const granted = (re) => lines('gcp/80-iam.sh', re);
    const developer = granted(/run jobs add-iam-policy-binding .*tahub-deploy-stg@/).map((l) => {
      has(l, '--role roles/run.developer');
      return / add-iam-policy-binding (\S+)/.exec(l)[1];
    });
    assert.deepEqual(developer.sort(), names());
    // Updating a job also needs actAs on the account it runs as.
    // https://docs.cloud.google.com/run/docs/reference/iam/roles
    const actsAs = granted(
      /service-accounts add-iam-policy-binding .*tahub-deploy-stg@.*serviceAccountUser/,
    ).map((l) => / add-iam-policy-binding (\S+)/.exec(l)[1]);
    for (const job of imageJobs()) assert.ok(actsAs.includes(job.account), job.account);
  });

  it('reads only variables and secrets that github/settings.sh sets', () => {
    const used = (kind) =>
      [...workflow.matchAll(new RegExp(`${kind}\\.([A-Z0-9_]+)`, 'g'))].map((m) => m[1]);
    const set = (kind) =>
      lines('github/settings.sh', new RegExp(`gh ${kind} set `)).map(
        (l) => l.match(/ set (\S+)/)[1],
      );
    const byHand = ['STAGING_DEPLOY_ENABLED']; // the switch the runbook turns on last
    assert.deepEqual(
      [...new Set(used('vars'))].filter((v) => !set('variable').includes(v)),
      byHand,
    );
    assert.deepEqual(
      [...new Set(used('secrets'))].filter((v) => !set('secret').includes(v)),
      [],
    );
  });
});

// --- real runs against recording stubs ----------------------------------------------------------

// Made from the file name, so that a leaked value says where it came from (and none of them looks
// like a real credential to a secret scanner).
const canary = (name) => `canary-${name.replaceAll('_', '-')}-000000000000`;
const SECRET_VALUES = {
  ...Object.fromEntries(
    [
      'proxy_current',
      'resend_api_key',
      'r2_api_access_key_id',
      'r2_api_secret_access_key',
      'r2_worker_access_key_id',
      'r2_worker_secret_access_key',
      'r2_ops_access_key_id',
      'r2_ops_secret_access_key',
      'r2_backup_access_key_id',
      'r2_backup_secret_access_key',
      'r2_backup_opsro_access_key_id',
      'r2_backup_opsro_secret_access_key',
      'r2_admin_access_key_id',
      'r2_admin_secret_access_key',
      'neon_api_key',
      'cf_deploy_token',
    ].map((name) => [name, canary(name)]),
  ),
  db_app_url: 'postgresql://tahub_app:canary-app-pw@db.example.test/neondb',
  db_ops_url: 'postgresql://tahub_ops_ro:canary-ops-pw@db.example.test/neondb',
  db_backup_url: 'postgresql://tahub_backup:canary-backup-pw@db.example.test/neondb',
  db_migration_url: 'postgresql://neondb_owner:canary-owner-pw@ep-canary.example.test/neondb',
  admin_bootstrap_email: 'canary.admin@example.test',
};

/** A filled settings file and SECRETS_DIR with canary values (each file ends with a newline). */
function world() {
  const dir = mkdtempSync(join(tmp, 'world-'));
  const secrets = join(dir, 'secrets');
  execFileSync('mkdir', [secrets]);
  for (const [name, value] of Object.entries(SECRET_VALUES))
    writeFileSync(join(secrets, name), `${value}\n`);
  const values = {
    PROJECT_ID: 'tahub-stg-test',
    BILLING_ACCOUNT: '000000-000000-000000',
    DEPLOYER_MEMBER: 'user:deployer@example.test',
    CTO_STAGING_MEMBER: 'user:cto@example.test',
    NOTIFY_EMAIL_01: 'canary.alerts@example.test',
    CF_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
    CF_WORKERS_SUBDOMAIN: 'synthetic',
    NEON_ORG_ID: 'org-synthetic-000000',
    NEON_PROJECT_ID: 'synthetic-project-000000',
    EMAIL_FROM: 'TA Talent Hub <no-reply@example.test>',
    IMAGE_TAG: '0123456789abcdef0123456789abcdef01234567',
    SECRETS_DIR: secrets,
  };
  let text = readFileSync(example, 'utf8');
  for (const [k, v] of Object.entries(values))
    text = text.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`);
  const env = join(dir, 'stg.env');
  writeFileSync(env, text);
  return { dir, secrets, env };
}

/**
 * Stubs that record their arguments (argv), their stdin and every file named in an argument.
 * `behave` is bash run afterwards to fake an answer.
 */
function recorder(dir, behave) {
  const log = join(dir, 'argv.log');
  const stubs = {};
  for (const tool of CLOUD_TOOLS) {
    stubs[tool] = `
n=$(($(cat '${dir}/n' 2>/dev/null || echo 0) + 1)); echo $n >'${dir}/n'
printf '%s\\n' "${tool} $*" >>'${log}'
[[ -p /dev/stdin || -f /dev/stdin ]] && cat >'${dir}/stdin.'$n
for a in "$@"; do
  f=\${a#file://}; f=\${f#@}; f=\${f#--env-vars-file=}
  if [[ -f $f && $f == *tmp* ]]; then cp "$f" '${dir}/file.'$n'.'"$(basename "$f")"; fi
done
${behave[tool] ?? ''}`;
  }
  return {
    path: stubDir('recorder', stubs),
    argv: () => (existsSync(log) ? readFileSync(log, 'utf8') : ''),
    received: (kind) =>
      readdirSync(dir)
        .filter((f) => f.startsWith(`${kind}.`))
        .sort((a, b) => Number(a.split('.')[1]) - Number(b.split('.')[1]))
        .map((f) => readFileSync(join(dir, f), 'utf8')),
  };
}

/** No canary in any argument or in the output. */
function assertNoCanary(rec, result) {
  for (const [name, value] of Object.entries(SECRET_VALUES)) {
    const secretPart = value.match(/canary[-.a-z0-9]*/)[0];
    assert.ok(!rec.argv().includes(secretPart), `${name} reached a command line`);
    assert.ok(!result.all.includes(secretPart), `${name} was printed`);
  }
}

// gcloud: nothing exists yet; secrets remember their last version.
const gcloudSecrets = (dir) => `
case "$1 $2 $3" in
  "secrets versions add") cat '${dir}/stdin.'$n >'${dir}/latest-'"$4"; echo "projects/1/secrets/$4/versions/2" ;;
  "secrets versions access") cat '${dir}/latest-'"$6" 2>/dev/null || exit 1 ;;
  "secrets versions list") printf 'projects/1/secrets/s/versions/2\\nprojects/1/secrets/s/versions/1\\n' ;;
esac
[[ "$*" == *" describe "* ]] && exit 1
exit 0`;

describe('secret handling in real runs (recording stubs)', () => {
  it('50-secrets: one JSON file per runtime on stdin; unchanged values add no version', () => {
    const w = world();
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const rec = recorder(dir, { gcloud: gcloudSecrets(dir) });
    const run = () =>
      runScript('gcp/50-secrets.sh', { args: ['--env-file', w.env], path: rec.path });
    const first = run();
    assert.equal(first.code, 0, first.all);
    assertNoCanary(rec, first);
    const json = (name) => JSON.parse(readFileSync(join(dir, `latest-tahub-${name}-stg`), 'utf8'));
    // No pepper: session and sign-in tokens are 256-bit random values (CTO decision #37).
    assert.equal(existsSync(join(w.secrets, 'token_pepper')), false);
    assert.deepEqual(json('api'), {
      databaseUrl: SECRET_VALUES.db_app_url,
      proxyAuthKeys: [SECRET_VALUES.proxy_current],
      r2AccessKeyId: SECRET_VALUES.r2_api_access_key_id,
      r2SecretAccessKey: SECRET_VALUES.r2_api_secret_access_key,
      resendApiKey: SECRET_VALUES.resend_api_key,
    });
    assert.deepEqual(Object.keys(json('worker')), [
      'databaseUrl',
      'r2AccessKeyId',
      'r2SecretAccessKey',
    ]);
    assert.equal(json('worker').r2AccessKeyId, SECRET_VALUES.r2_worker_access_key_id);
    // The Neon key and the Cloudflare token arrive with T-068 / T-070.
    assert.deepEqual(Object.keys(json('ops')), [
      'databaseUrl',
      'r2AccessKeyId',
      'r2SecretAccessKey',
      'resendApiKey',
    ]);
    assert.deepEqual(Object.keys(json('backup')), [
      'databaseUrl',
      'opsR2AccessKeyId',
      'opsR2SecretAccessKey',
      'r2AccessKeyId',
      'r2SecretAccessKey',
      'resendApiKey',
    ]);
    assert.equal(
      readFileSync(join(dir, 'latest-tahub-smoke-stg'), 'utf8'),
      SECRET_VALUES.proxy_current,
    );
    const count = (re) =>
      rec
        .argv()
        .split('\n')
        .filter((l) => re.test(l)).length;
    assert.equal(count(/secrets versions add/), 5);
    // Every older version is destroyed (ADR-0012), the newest kept.
    assert.equal(count(/secrets versions destroy 1 /), 5);
    assert.equal(count(/secrets versions destroy 2 /), 0);

    writeFileSync(join(w.secrets, 'neon_project_api_key'), 'napi_canary0000000000\n');
    const second = run();
    assert.equal(second.code, 0, second.all);
    assert.equal(count(/secrets versions add/), 6, 'only the ops secret changed');
    assert.equal(json('ops').neonApiKey, 'napi_canary0000000000');
    assert.ok(!rec.argv().includes('napi_canary') && !second.all.includes('napi_canary'));
  });

  it('50-secrets stops when a required value is missing', () => {
    const w = world();
    rmSync(join(w.secrets, 'r2_worker_secret_access_key'));
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const rec = recorder(dir, { gcloud: gcloudSecrets(dir) });
    const r = runScript('gcp/50-secrets.sh', { args: ['--env-file', w.env], path: rec.path });
    assert.notEqual(r.code, 0);
    has(r.err, 'r2_worker_secret_access_key');
    assert.equal(existsSync(join(dir, 'latest-tahub-worker-stg')), false);
  });

  it("70-run: the first Admin's email goes into the api's env file only", () => {
    const w = world();
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const rec = recorder(dir, {
      gcloud: `
[[ "$*" == *"value(status.url)"* ]] && echo "https://svc-synthetic.a.run.app"
exit 0`,
    });
    const r = runScript('gcp/70-run.sh', { args: ['--env-file', w.env], path: rec.path });
    assert.equal(r.code, 0, r.all);
    assertNoCanary(rec, r);
    const yaml = readdirSync(dir).filter((f) => f.endsWith('.api.yaml'));
    assert.equal(yaml.length, 1);
    const env = JSON.parse(readFileSync(join(dir, yaml[0]), 'utf8'));
    assert.equal(env.ADMIN_BOOTSTRAP_EMAIL, SECRET_VALUES.admin_bootstrap_email);
    assert.equal(env.PARSE_JOB_URL, 'https://svc-synthetic.a.run.app/internal/parse-jobs');
    assert.equal(env.OPS_REFRESH_JOB, undefined, 'not before the ops job exists (T-070)');
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.worker.yaml')))
      assert.ok(!readFileSync(join(dir, f), 'utf8').includes('canary'));
  });

  it('70-run without IMAGE_TAG keeps the deployed image', () => {
    const w = world();
    writeFileSync(w.env, readFileSync(w.env, 'utf8').replace(/^IMAGE_TAG=.*$/m, 'IMAGE_TAG='));
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const rec = recorder(dir, {
      gcloud: `
[[ "$*" == *".image)"* ]] && echo "registry.example.test/p/tahub/backend:abc123"
[[ "$*" == *"value(status.url)"* ]] && echo "https://svc-synthetic.a.run.app"
exit 0`,
    });
    const r = runScript('gcp/70-run.sh', { args: ['--env-file', w.env], path: rec.path });
    assert.equal(r.code, 0, r.all);
    has(
      rec.argv(),
      'run deploy tahub-api-stg --image registry.example.test/p/tahub/backend:abc123',
    );
  });

  it('90-budget: token and addresses stay off command lines; existing slots are not touched', () => {
    const w = world();
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const existing = JSON.stringify({
      notificationChannels: [{ displayName: 'tahub-admin-02', name: 'projects/p/channels/two' }],
    });
    const rec = recorder(dir, {
      gcloud: `[[ "$*" == *print-access-token* ]] && echo canary-access-token; exit 0`,
      curl: `
if [[ "$*" == *"-X POST"* ]]; then echo '{"name":"projects/p/channels/new'$n'"}'; else echo '${existing}'; fi`,
    });
    const r = runScript('gcp/90-budget.sh', { args: ['--env-file', w.env], path: rec.path });
    assert.equal(r.code, 0, r.all);
    assert.ok(!rec.argv().includes('canary-access-token') && !r.all.includes('canary'));
    assert.ok(!rec.argv().includes('canary.alerts@'));
    const bodies = rec
      .received('file')
      .filter((t) => t.includes('"email"'))
      .map((t) => JSON.parse(t));
    assert.equal(bodies.length, 9, 'slot 02 exists already');
    assert.deepEqual(
      bodies.filter((b) => b.enabled).map((b) => [b.displayName, b.labels.email_address]),
      [['tahub-admin-01', 'canary.alerts@example.test']],
    );
    assert.ok(rec.received('stdin').some((t) => t.includes('Bearer canary-access-token')));
    const budget = rec
      .argv()
      .split('\n')
      .find((l) => l.includes('budgets create'));
    has(budget, 'projects/p/channels/two', '--budget-amount 5USD');
  });

  // One budget serves both environments: a staging re-run must not take the alerts away from the
  // production Admins (T-059).
  it('90-budget: a staging re-run keeps channels that belong to another project', () => {
    for (const [current, sent] of [
      ['projects/tahub-prod-test/notificationChannels/9', false],
      ['projects/tahub-stg-test/notificationChannels/1', true],
    ]) {
      const w = world();
      const dir = mkdtempSync(join(tmp, 'rec-'));
      const rec = recorder(dir, {
        gcloud: `
case "$*" in
  *print-access-token*) echo canary-access-token ;;
  *"budgets list"*) echo 'billingAccounts/000000-000000-000000/budgets/b1' ;;
  *"budgets describe"*) echo '${current}' ;;
esac
exit 0`,
        curl: `
if [[ "$*" == *"-X POST"* ]]; then echo '{"name":"projects/tahub-stg-test/notificationChannels/n'$n'"}'; else echo '{}'; fi`,
      });
      const r = runScript('gcp/90-budget.sh', { args: ['--env-file', w.env], path: rec.path });
      assert.equal(r.code, 0, r.all);
      const update = rec
        .argv()
        .split('\n')
        .find((l) => l.includes('budgets update'));
      has(update, '--budget-amount 5USD');
      assert.equal(update.includes('notification-channels'), sent, update);
    }
  });

  it('50-secrets: production does not go out without the Cloudflare analytics token', () => {
    const w = world();
    const prodEnv = readFileSync(w.env, 'utf8')
      .replace('ENV_NAME=stg', 'ENV_NAME=prod')
      .replace('APP_ENV=staging', 'APP_ENV=production')
      .replaceAll('tahub-stg', 'tahub-prod');
    rmSync(w.env); // the two environments may not share a project
    w.env = join(w.dir, 'prod.env');
    writeFileSync(w.env, prodEnv);
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const rec = recorder(dir, { gcloud: gcloudSecrets(dir) });
    const run = () =>
      runScript('gcp/50-secrets.sh', { args: ['--env-file', w.env], path: rec.path });
    const missing = run();
    assert.notEqual(missing.code, 0, missing.all);
    has(missing.err, 'cf_analytics_token');
    writeFileSync(join(w.secrets, 'cf_analytics_token'), 'canary-cf-analytics-000000000000\n');
    const ok = run();
    assert.equal(ok.code, 0, ok.all);
    assert.ok(!rec.argv().includes('canary-cf-analytics') && !ok.all.includes('canary-cf'));
  });

  // The production workflow deploys by digest (T-059); a later re-run of 70-run.sh must not take
  // the digest for a git SHA.
  it('70-run without IMAGE_TAG keeps a digest-pinned image and its GIT_SHA', () => {
    const w = world();
    writeFileSync(w.env, readFileSync(w.env, 'utf8').replace(/^IMAGE_TAG=.*$/m, 'IMAGE_TAG='));
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const image = `registry.example.test/p/tahub/backend@sha256:${'a'.repeat(64)}`;
    const rec = recorder(dir, {
      gcloud: `
[[ "$*" == *".image)"* ]] && echo "${image}"
[[ "$*" == *"value(status.url)"* ]] && echo "https://svc-synthetic.a.run.app"
[[ "$*" == *"services describe tahub-api-stg"*"--format json"* ]] &&
  echo '{"spec":{"template":{"spec":{"containers":[{"env":[{"name":"GIT_SHA","value":"0a1b2c3d"}]}]}}}}'
exit 0`,
    });
    const r = runScript('gcp/70-run.sh', { args: ['--env-file', w.env], path: rec.path });
    assert.equal(r.code, 0, r.all);
    has(rec.argv(), `run deploy tahub-api-stg --image ${image} `);
    assert.match(r.out, /^# env tahub-api-stg GIT_SHA=0a1b2c3d$/m);
  });

  it('neon/setup: the key goes to curl on stdin, the passwords to psql on stdin', () => {
    const w = world();
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const uri = SECRET_VALUES.db_migration_url.replace(
      'ep-canary.example.test',
      'ep-synthetic-1.ap.example.test',
    );
    const rec = recorder(dir, {
      curl: `
case "$*" in
  *"/projects?org_id"*) echo '{"projects":[{"name":"tahub-stg","id":"synthetic-project-000000"}]}' ;;
  *connection_uri*) echo '{"uri":"${uri}?sslmode=require"}' ;;
  *"-X PATCH"*) echo '{}' ;;
  *endpoints*) echo '{"endpoints":[{"type":"read_write","id":"ep-synthetic-1"}]}' ;;
  *) exit 1 ;;
esac`,
      psql: `printf '%s' "$PGHOST|$PGUSER|$PGDATABASE" >'${dir}/pg-target'`,
    });
    const r = runScript('neon/setup.sh', { args: ['--env-file', w.env], path: rec.path });
    assert.equal(r.code, 0, r.all);
    const password = (role) => readFileSync(join(w.secrets, `db_${role}_password`), 'utf8');
    for (const role of ['app', 'ops', 'backup']) {
      assert.match(password(role), /^[0-9a-f]{64}-Aa$/);
      assert.ok(!rec.argv().includes(password(role)) && !r.all.includes(password(role)));
    }
    for (const secret of ['canary-neon-org-key', 'canary-owner-pw'])
      assert.ok(!rec.argv().includes(secret) && !r.all.includes(secret), secret);
    assert.ok(rec.received('stdin').some((t) => t.includes(password('app'))));
    assert.ok(!rec.argv().includes('-X POST'), 'the project exists: none is created');
    assert.equal(
      readFileSync(join(dir, 'pg-target'), 'utf8'),
      'ep-synthetic-1.ap.example.test|neondb_owner|neondb',
    );
    const url = (name) => readFileSync(join(w.secrets, name), 'utf8');
    assert.equal(
      url('db_app_url'),
      `postgresql://tahub_app:${password('app')}@ep-synthetic-1-pooler.ap.example.test:5432/neondb?sslmode=verify-full`,
    );
    assert.equal(
      url('db_ops_url'),
      `postgresql://tahub_ops_ro:${password('ops')}@ep-synthetic-1.ap.example.test:5432/neondb?sslmode=verify-full`,
    );
    has(url('db_backup_url'), 'postgresql://tahub_backup:', '@ep-synthetic-1.ap.');
    assert.equal(statSync(join(w.secrets, 'db_app_url')).mode & 0o077, 0);
  });

  it('r2/setup: the admin token is in the environment only, and a wrong lifecycle fails', () => {
    const w = world();
    const lifecycle = readFileSync(join(infra, 'r2', 'backups-lifecycle.json'), 'utf8');
    for (const [answer, ok] of [
      [lifecycle, true],
      [lifecycle.replace('"Days": 45', '"Days": 10'), false],
    ]) {
      const dir = mkdtempSync(join(tmp, 'rec-'));
      writeFileSync(join(dir, 'answer.json'), answer);
      const rec = recorder(dir, {
        aws: `
[[ "$*" == *head-bucket* ]] && exit 1
[[ "$*" == *get-bucket-lifecycle* ]] && cat '${dir}/answer.json'
printf '%s' "$AWS_ACCESS_KEY_ID" >'${dir}/aws-env'
exit 0`,
      });
      const r = runScript('r2/setup.sh', { args: ['--env-file', w.env], path: rec.path });
      assert.equal(r.code === 0, ok, r.all);
      assertNoCanary(rec, r);
      assert.equal(
        readFileSync(join(dir, 'aws-env'), 'utf8'),
        SECRET_VALUES.r2_admin_access_key_id,
      );
    }
  });

  it('cloudflare/worker and github/settings pass secrets on stdin', () => {
    const w = world();
    for (const script of ['cloudflare/worker.sh', 'github/settings.sh']) {
      const dir = mkdtempSync(join(tmp, 'rec-'));
      const rec = recorder(dir, {
        gcloud: `echo "https://tahub-api-stg-synthetic.a.run.app"`,
      });
      const r = runScript(script, { args: ['--env-file', w.env], path: rec.path });
      assert.equal(r.code, 0, r.all);
      assertNoCanary(rec, r);
      const stdin = rec.received('stdin').join('\n');
      if (script.startsWith('cloudflare')) has(stdin, SECRET_VALUES.proxy_current);
      else has(stdin, SECRET_VALUES.db_migration_url, SECRET_VALUES.cf_deploy_token);
    }
  });

  it('github/settings leaves the Worker token out until it exists (it needs the Worker)', () => {
    const w = world();
    rmSync(join(w.secrets, 'cf_deploy_token'));
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const rec = recorder(dir, { gcloud: `echo 123456789012` });
    const r = runScript('github/settings.sh', { args: ['--env-file', w.env], path: rec.path });
    assert.equal(r.code, 0, r.all);
    has(rec.argv(), 'gh secret set MIGRATION_DATABASE_URL', 'gh variable set GCP_WIF_PROVIDER');
    assert.ok(!rec.argv().includes('CLOUDFLARE_API_TOKEN'));
    has(r.out, 'CLOUDFLARE_API_TOKEN not set yet');
  });
});

// --- gcloud flags -------------------------------------------------------------------------------

const GCLOUD_COMMANDS = [
  'services enable',
  'artifacts repositories create',
  'artifacts repositories set-cleanup-policies',
  'artifacts repositories add-iam-policy-binding',
  'iam service-accounts create',
  'iam service-accounts add-iam-policy-binding',
  'iam workload-identity-pools create',
  'iam workload-identity-pools providers create-oidc',
  'iam workload-identity-pools providers update-oidc',
  'secrets create',
  'secrets add-iam-policy-binding',
  'secrets versions add',
  'secrets versions destroy',
  'tasks queues create',
  'tasks queues update',
  'tasks queues add-iam-policy-binding',
  'run deploy',
  'run services update-traffic',
  'run services add-iam-policy-binding',
  'run jobs deploy',
  'run jobs add-iam-policy-binding',
  'run jobs execute',
  'projects add-iam-policy-binding',
  'scheduler jobs create http',
  'scheduler jobs update http',
  'scheduler jobs pause',
  'billing budgets create',
  'billing budgets update',
  'logging metrics create',
  'logging metrics update',
  'monitoring policies create',
  'monitoring policies update',
  'monitoring dashboards create',
  'monitoring dashboards update',
];

describe('T-054 metrics, alert policies and dashboard', () => {
  const monitoring = join(infra, 'gcp', 'monitoring');
  const definitions = (file) => JSON.parse(readFileSync(join(monitoring, file), 'utf8'));
  const metricNames = definitions('metrics.json').map((m) => m.name);
  const OUTAGE = ['db_quota_suspended', 'db_unavailable'];
  const slots = Array.from(
    { length: 10 },
    (_, i) => `tahub-admin-${String(i + 1).padStart(2, '0')}`,
  );
  const channels = JSON.stringify({
    notificationChannels: slots.map((s, i) => ({
      displayName: s,
      name: `projects/p/notificationChannels/${s}`,
      enabled: i < 2,
      labels: { email_address: i < 2 ? `admin${i + 1}@example.test` : 'unused@example.invalid' },
    })),
  });

  // gcloud: no metric exists; the listings are what `policies` and `dashboards` say.
  function observe(script, { policies = '[]', dashboards = '[]', create = 'exit 0' } = {}) {
    const w = world();
    const dir = mkdtempSync(join(tmp, 'rec-'));
    writeFileSync(join(dir, 'policies.listing'), policies);
    writeFileSync(join(dir, 'dashboards.listing'), dashboards);
    writeFileSync(join(dir, 'channels.listing'), channels);
    const rec = recorder(dir, {
      gcloud: `
case "$*" in
  *print-access-token*) echo canary-access-token ;;
  *" describe "*) exit 1 ;;
  "monitoring policies list"*) cat '${dir}/policies.listing' ;;
  "monitoring dashboards list"*) cat '${dir}/dashboards.listing' ;;
  "monitoring policies create"*) ${create} ;;
esac
exit 0`,
      curl: `cat '${dir}/channels.listing'`,
    });
    const r = runScript(script, {
      args: ['--env-file', w.env],
      env: { RETRY_SECONDS: '0' },
      path: rec.path,
    });
    const files = (prefix) =>
      readdirSync(dir)
        .filter((f) => f.startsWith('file.') && f.split('.').slice(2).join('.').startsWith(prefix))
        .sort((a, b) => Number(a.split('.')[1]) - Number(b.split('.')[1]))
        .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
    return { r, rec, files };
  }
  const calls = (rec, re) =>
    rec
      .argv()
      .split('\n')
      .filter((l) => re.test(l));

  it('makes every log-based metric, or updates it on a re-run', () => {
    for (const name of metricNames) {
      has(line('gcp/95-observability.sh', new RegExp(`logging metrics create ${name} `)), name);
      has(
        line('gcp/95-observability.sh', new RegExp(`logging metrics update ${name} `), again),
        name,
      );
    }
  });

  it('the outage metrics count the lines of the two services and of the jobs', () => {
    for (const name of OUTAGE)
      has(
        fresh['gcp/95-observability.sh'].out,
        `# metric ${name}: ((resource.type="cloud_run_revision" AND ` +
          `resource.labels.service_name=~"^tahub-(api|worker)-stg$") OR (resource.type="cloud_run_job" AND ` +
          `resource.labels.job_name=~"^tahub-(ops|ops-refresh|backup|restore-test)-stg$")) AND jsonPayload.msg="${name}"\n`,
      );
  });

  it('TC-136 no alert definition uses an outage metric', () => {
    const text = readFileSync(join(monitoring, 'alert-policies.json'), 'utf8');
    for (const name of OUTAGE) assert.ok(!text.includes(name), name);
  });

  it('TC-136 the offline check names a policy that joins an Admin channel to an outage metric', () => {
    const policy = (displayName, filter, notificationChannels) => ({
      displayName,
      notificationChannels,
      conditions: [{ conditionThreshold: { filter } }],
    });
    const bad = 'metric.type="logging.googleapis.com/user/db_unavailable"';
    const input = JSON.stringify([
      policy('joins-both', bad, ['projects/p/notificationChannels/tahub-admin-03']),
      policy('other-channel', bad, ['projects/p/notificationChannels/someone-else']),
      policy('other-metric', 'metric.type="x"', ['projects/p/notificationChannels/tahub-admin-03']),
    ]);
    const out = execFileSync(
      'jq',
      [
        '-r',
        '--argjson',
        'admin',
        '["projects/p/notificationChannels/tahub-admin-03"]',
        '-f',
        join(monitoring, 'outage-check.jq'),
      ],
      { input, encoding: 'utf8' },
    );
    assert.equal(out, 'joins-both\n');
  });

  const POLICIES = [
    'parse-p95',
    'parse-failed-rate',
    'backup',
    'http-5xx',
    'ops-failed',
    'ops-silent',
    'neon-usage-stale',
    'storage-drift',
  ];

  it('creates the alert policies with the plan thresholds and all ten Admin slots', () => {
    const { r, rec, files } = observe('gcp/95-observability.sh');
    assert.equal(r.code, 0, r.all);
    assert.ok(!rec.argv().includes('canary-access-token') && !r.all.includes('canary'));
    const policies = files('policy');
    assert.deepEqual(
      policies.map((p) => p.displayName),
      POLICIES.map((n) => `tahub-stg-${n}`),
    );
    for (const p of policies) {
      assert.deepEqual(
        p.notificationChannels,
        slots.map((s) => `projects/p/notificationChannels/${s}`),
      );
      assert.equal(p.enabled, true);
      assert.equal(p.combiner, 'OR');
      assert.ok(!JSON.stringify(p).includes('__ENV__'));
    }
    const [p95, failed, backup, errors] = policies.map((p) =>
      p.conditions.map((c) => c.conditionThreshold),
    );
    const [opsFailed, opsSilent, usageStale, drift] = policies.slice(4).map((p) => p.conditions);
    // R1-01: a failed tahub-ops or tahub-ops-refresh execution, and no success for 3 hours.
    has(
      opsFailed[0].conditionThreshold.filter,
      'run.googleapis.com/job/completed_execution_count',
      'metric.labels.result="failed"',
      'full_match("tahub-(ops|ops-refresh)-stg")',
    );
    const [absent, zero] = opsSilent;
    assert.equal(absent.conditionAbsent.duration, '10800s');
    for (const filter of [absent.conditionAbsent.filter, zero.conditionThreshold.filter])
      has(filter, 'metric.labels.result="succeeded"', 'resource.labels.job_name="tahub-ops-stg"');
    assert.equal(zero.conditionThreshold.comparison, 'COMPARISON_LT');
    assert.equal(zero.conditionThreshold.aggregations[0].alignmentPeriod, '10800s');
    has(usageStale[0].conditionThreshold.filter, 'logging.googleapis.com/user/neon_usage_stale');
    // R1-05: the line itself is only written from the second day of a drift.
    has(drift[0].conditionThreshold.filter, 'logging.googleapis.com/user/storage_drift');
    assert.equal(p95[0].thresholdValue, 60000);
    assert.equal(p95[0].aggregations[0].alignmentPeriod, '3600s');
    assert.equal(p95[0].aggregations[0].crossSeriesReducer, 'REDUCE_PERCENTILE_95');
    assert.equal(failed[0].thresholdValue, 0.2);
    assert.equal(failed[0].aggregations[0].alignmentPeriod, '86400s');
    has(failed[0].filter, 'parse_outcome', 'metric.labels.outcome="failed"');
    has(failed[0].denominatorFilter, 'one_of("parsed","failed")');
    assert.equal(backup.length, 3, 'problem line, failed restore test, crashed job');
    has(
      backup[2].filter,
      'run.googleapis.com/job/completed_execution_count',
      'backup|restore-test)-stg',
    );
    assert.equal(errors[0].thresholdValue, 0.01);
    // 503 is the database outage (and BUSY): tahub-ops mails that once, no policy does (TC-136).
    has(
      errors[0].filter,
      'metric.labels.status=monitoring.regex.full_match("5(0[0-24-9]|[1-9][0-9])")',
    );

    assert.equal(calls(rec, /logging metrics create /).length, metricNames.length);
    const [duration] = files('metric-parse_duration_ms');
    assert.equal(duration.metricDescriptor.valueType, 'DISTRIBUTION');
    assert.equal(duration.valueExtractor, 'EXTRACT(jsonPayload.sinceUploadMs)');
    assert.ok(duration.bucketOptions.explicitBuckets.bounds.includes(60000));
    const [outcome] = files('metric-parse_outcome');
    assert.deepEqual(outcome.labelExtractors, {
      outcome: 'EXTRACT(jsonPayload.outcome)',
      reason: 'EXTRACT(jsonPayload.reason)',
    });
    const [mail] = files('metric-email_send_failed');
    has(mail.filter, 'resource.type="cloud_run_revision"', 'resource.type="cloud_run_job"');
    assert.equal(calls(rec, /monitoring dashboards create /).length, 1);
    assert.equal(files('dashboard')[0].displayName, 'tahub-stg');
  });

  it('a re-run updates the policies and the dashboard it finds', () => {
    const names = POLICIES;
    const { r, rec, files } = observe('gcp/95-observability.sh', {
      policies: JSON.stringify(
        names.map((n) => ({
          displayName: `tahub-stg-${n}`,
          name: `projects/p/alertPolicies/${n}`,
        })),
      ),
      dashboards: JSON.stringify([
        { displayName: 'tahub-stg', name: 'projects/1/dashboards/d', etag: 'synthetic-etag' },
      ]),
    });
    assert.equal(r.code, 0, r.all);
    assert.equal(calls(rec, /monitoring (policies|dashboards) create /).length, 0);
    for (const n of names)
      assert.equal(
        calls(rec, new RegExp(`policies update projects/p/alertPolicies/${n} `)).length,
        1,
      );
    assert.equal(calls(rec, /dashboards update projects\/1\/dashboards\/d /).length, 1);
    assert.equal(files('dashboard')[0].etag, 'synthetic-etag');
  });

  it('waits for a new metric to become visible to Monitoring, and only for that', () => {
    const once = (message) => `
      [[ -e ${join(tmp, 'seen')} ]] && exit 0
      : >${join(tmp, 'seen')}; echo '${message}' >&2; exit 1`;
    rmSync(join(tmp, 'seen'), { force: true });
    const late = observe('gcp/95-observability.sh', {
      create: once('NOT_FOUND: Cannot find metric(s) that match type'),
    });
    assert.equal(late.r.code, 0, late.r.all);
    assert.equal(calls(late.rec, /policies create /).length, POLICIES.length + 1);
    rmSync(join(tmp, 'seen'), { force: true });
    const denied = observe('gcp/95-observability.sh', { create: once('PERMISSION_DENIED') });
    assert.notEqual(denied.r.code, 0);
    assert.equal(calls(denied.rec, /policies create /).length, 1);
    rmSync(join(tmp, 'seen'), { force: true });
  });

  it('stops before the policies when the channel slots are missing', () => {
    const w = world();
    const dir = mkdtempSync(join(tmp, 'rec-'));
    const rec = recorder(dir, {
      gcloud: `[[ "$*" == *" describe "* ]] && exit 1; exit 0`,
      curl: `echo '{}'`,
    });
    const r = runScript('gcp/95-observability.sh', { args: ['--env-file', w.env], path: rec.path });
    assert.notEqual(r.code, 0);
    has(r.err, '90-budget.sh');
    assert.equal(calls(rec, /monitoring policies (create|update) /).length, 0);
  });

  it('96-observability-check: the enabled Admin addresses, and TC-136 on the live policies', () => {
    const ok = observe('gcp/96-observability-check.sh', {
      policies: JSON.stringify([{ displayName: 'tahub-stg-backup', notificationChannels: [] }]),
    });
    assert.equal(ok.r.code, 0, ok.r.all);
    has(ok.r.out, 'admin1@example.test\nadmin2@example.test\n', 'tahub-stg-backup');
    assert.ok(!ok.r.out.includes('unused@example.invalid'));
    assert.equal(calls(ok.rec, / (create|update) /).length, 0, 'the check changes nothing');

    const bad = observe('gcp/96-observability-check.sh', {
      policies: JSON.stringify([
        {
          displayName: 'made-by-hand',
          notificationChannels: ['projects/p/notificationChannels/tahub-admin-01'],
          conditions: [{ conditionMatchedLog: { filter: 'jsonPayload.msg="db_quota_suspended"' } }],
        },
      ]),
    });
    assert.notEqual(bad.r.code, 0);
    has(bad.r.err, 'TC-136', 'made-by-hand');
  });
});

describe('gcloud commands', () => {
  const printed = SCRIPTS.flatMap((s) => [
    ...lines(s, /^\+ gcloud /),
    ...lines(s, /^\+ gcloud /, again),
  ]);
  const commandOf = (l) =>
    GCLOUD_COMMANDS.filter((c) => `${l} `.startsWith(`+ gcloud ${c} `)).sort(
      (a, b) => b.length - a.length,
    )[0];

  it('are all known', () => {
    assert.deepEqual(
      printed.filter((l) => !commandOf(l)),
      [],
    );
  });

  it('use only flags that the installed gcloud knows', (t) => {
    const probe = spawnSync('gcloud', ['--version']);
    if (probe.error && !process.env.CI) return t.skip('gcloud is not installed');
    // A negated boolean that `--help` lists only in its positive form; gcloud's parser accepts it.
    // https://cloud.google.com/artifact-registry/docs/repositories/cleanup-policy
    const negated = new Set(['artifacts repositories set-cleanup-policies --no-dry-run']);
    const unknown = new Set();
    for (const l of printed) {
      const command = commandOf(l);
      const bare = l.replace(/'[^']*'/g, "''");
      for (const [flag] of bare.matchAll(/(?<= )--[a-z0-9-]+/g))
        if (!flagsOf(command).has(flag) && !negated.has(`${command} ${flag}`))
          unknown.add(`${command} ${flag}`);
    }
    assert.deepEqual([...unknown], []);
  });
});
