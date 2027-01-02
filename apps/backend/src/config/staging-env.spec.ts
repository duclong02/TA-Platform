// T-010, T-059: what infra/ gives the staging and production runtimes is accepted by this code. The
// environment is read
// from `infra/gcp/70-run.sh --dry-run`, the key names of each secret from `50-secrets.sh --dry-run`
// (both run nothing in the cloud), then fed to the same loaders the processes start with. A renamed
// or forgotten setting fails here instead of at the first deploy. Synthetic values only.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProbeCli } from '../probes/cli.js';
import { loadConfig, type Env } from './config.js';
import {
  checkJobSecrets,
  checkOpsSecrets,
  loadJobConfig,
  loadOpsConfig,
} from '../jobs/job-config.js';
import { checkSecretsFor, checkStorageSecrets, parseSecrets } from './secrets.js';

const infra = join(process.cwd(), '..', '..', 'infra');

let tmp: string;
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function dryRun(
  script: string,
  settings: Record<string, string>,
  name: 'stg' | 'prod' = 'stg',
): string[] {
  const file = join(tmp, `${name}.env`);
  let text = readFileSync(join(infra, 'env', `${name}.env.example`), 'utf8');
  for (const [key, value] of Object.entries(settings))
    text = text.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${value}`);
  writeFileSync(file, text);
  return execFileSync('bash', [join(infra, 'gcp', script), '--dry-run', '--env-file', file], {
    encoding: 'utf8',
  }).split('\n');
}

const SETTINGS = {
  PROJECT_ID: 'tahub-stg-synthetic',
  BILLING_ACCOUNT: '000000-000000-000000',
  CF_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  CF_WORKERS_SUBDOMAIN: 'synthetic',
  NEON_PROJECT_ID: 'synthetic-project-000000',
  EMAIL_FROM: 'TA Talent Hub <no-reply@example.test>',
  IMAGE_TAG: '0123456789abcdef0123456789abcdef01234567',
};

/** `# env <service> KEY=value` lines; the Admin's address comes from a secret file at apply time. */
function serviceEnv(lines: string[], service: string): Env {
  const env: Env = {};
  for (const line of lines) {
    const m = /^# env (\S+) ([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && m[1] === service) env[m[2] as string] = m[3];
  }
  if (env.ADMIN_BOOTSTRAP_EMAIL?.startsWith('<from '))
    env.ADMIN_BOOTSTRAP_EMAIL = 'admin@example.test';
  // Cloud Run sets PORT; the URL of the worker exists only after its deploy.
  if (env.PARSE_JOB_URL) env.PARSE_JOB_URL = env.PARSE_JOB_URL.replace('<hash>', 'synthetic');
  return env;
}

const SECRET_VALUES: Record<string, unknown> = {
  databaseUrl: 'postgresql://tahub_app:synthetic@db.example.test:5432/neondb?sslmode=verify-full',
  proxyAuthKeys: ['0123456789abcdef0123456789abcdef0123456789abcdef'],
  resendApiKey: 're_synthetic_0000000000',
  r2AccessKeyId: '00000000000000000000000000000000',
  r2SecretAccessKey: 'f'.repeat(64),
  neonApiKey: 'napi_synthetic0000000000',
  cloudflareApiToken: 'synthetic-analytics-token-0000000000',
  opsR2AccessKeyId: '11111111111111111111111111111111',
  opsR2SecretAccessKey: 'e'.repeat(64),
};

function secretFor(lines: string[], runtime: string, name = 'stg'): string {
  const line = lines.find((l) => l.startsWith(`# tahub-${runtime}-${name} keys: `)) ?? '';
  const keys = line.split('keys: ')[1]?.split(' ') ?? [];
  expect(keys.length).toBeGreaterThan(0);
  return JSON.stringify(Object.fromEntries(keys.map((k) => [k, SECRET_VALUES[k]])));
}

describe('the staging environment that infra/ describes (T-010)', () => {
  let run: string[];
  let secrets: string[];
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'tahub-staging-env-'));
    run = dryRun('70-run.sh', SETTINGS);
    secrets = dryRun('50-secrets.sh', SETTINGS);
  });

  it.each(['api', 'worker'] as const)('starts the %s with its variables and its secret', (role) => {
    const config = loadConfig(serviceEnv(run, `tahub-${role}-stg`));
    expect(config).toMatchObject({
      appEnv: 'staging',
      role,
      gitSha: SETTINGS.IMAGE_TAG,
      secretsFile: `/secrets/${role}.json`,
      storageAdapter: 'r2',
      storageBucket: 'tahub-stg-cv',
      frontendOrigin: 'https://tahub-stg.synthetic.workers.dev',
      enableTestHooks: false,
    });
    const parsed = parseSecrets(secretFor(secrets, role));
    checkSecretsFor(config, parsed);
    checkStorageSecrets(config, parsed);
    expect(parsed.databaseUrl).toBeDefined();
    // Only the api accepts the edge Worker and sends mail (ADR-0008, TC-149).
    expect(parsed.proxyAuthKeys.length).toBe(role === 'api' ? 1 : 0);
    expect(parsed.resendApiKey !== undefined).toBe(role === 'api');
  });

  it('points the api at the queue, the tasks account and the first Admin', () => {
    const config = loadConfig(serviceEnv(run, 'tahub-api-stg'));
    expect(config).toMatchObject({
      queueAdapter: 'cloud-tasks',
      cloudTasksQueue: `projects/${SETTINGS.PROJECT_ID}/locations/asia-southeast1/queues/parse-cv`,
      cloudTasksServiceAccount: `tahub-tasks-stg@${SETTINGS.PROJECT_ID}.iam.gserviceaccount.com`,
      parseJobUrl: 'https://tahub-worker-stg-synthetic.a.run.app/internal/parse-jobs',
      adminBootstrapEmail: 'admin@example.test',
      opsRefreshJob: undefined,
    });
  });

  it('names the refresh job once the ops schedule is on (T-070)', () => {
    const lines = dryRun('70-run.sh', {
      ...SETTINGS,
      ENABLED_SCHEDULES: 'maintenance-hourly ops-hourly',
    });
    expect(loadConfig(serviceEnv(lines, 'tahub-api-stg')).opsRefreshJob).toBe(
      `projects/${SETTINGS.PROJECT_ID}/locations/asia-southeast1/jobs/tahub-ops-refresh-stg`,
    );
  });

  it('gives the worker probe job every setting it requires (TC-149)', async () => {
    const line = run.find((l) => l.includes('jobs deploy tahub-probe-worker-stg ')) ?? '';
    const list = /--set-env-vars (?:'([^']*)'|(\S+))/.exec(line);
    const env = Object.fromEntries(
      (list?.[1] ?? list?.[2] ?? '').split(',').map((p) => p.split('=') as [string, string]),
    );
    const printed: string[] = [];
    let ran = false;
    await runProbeCli(['--probe=worker'], env, {
      print: (l) => printed.push(l),
      run: async () => {
        ran = true;
        return [];
      },
    });
    expect({ ran, printed: printed[0] }).toMatchObject({ ran: true });
  });
});

describe.each([
  { name: 'stg' as const, appEnv: 'staging', origin: 'https://tahub-stg.synthetic.workers.dev' },
  { name: 'prod' as const, appEnv: 'production', origin: 'https://tahub.synthetic.workers.dev' },
])('every runtime of $name starts with what infra/ gives it (T-059)', (target) => {
  const { name, appEnv } = target;
  let run: string[];
  let secrets: string[];
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'tahub-env-'));
    const settings = { ...SETTINGS, PROJECT_ID: `tahub-${name}-synthetic` };
    run = dryRun('70-run.sh', settings, name);
    secrets = dryRun('50-secrets.sh', settings, name);
  });

  it.each(['api', 'worker'] as const)('the %s service', (role) => {
    const config = loadConfig(serviceEnv(run, `tahub-${role}-${name}`));
    expect(config).toMatchObject({
      appEnv,
      role,
      storageAdapter: 'r2',
      storageBucket: `tahub-${name}-cv`,
      frontendOrigin: target.origin,
      enableTestHooks: false,
    });
    const parsed = parseSecrets(secretFor(secrets, role, name));
    checkSecretsFor(config, parsed);
    checkStorageSecrets(config, parsed);
  });

  it('the ops job, hourly', () => {
    const config = loadOpsConfig(serviceEnv(run, `tahub-ops-${name}`));
    expect(config).toMatchObject({
      appEnv,
      opsBucket: `tahub-${name}-ops`,
      gcpProjectId: `tahub-${name}-synthetic`,
      enableTestHooks: false,
    });
    checkOpsSecrets(config, parseSecrets(secretFor(secrets, 'ops', name)), 'hourly');
  });

  it('the backup and restore-test jobs', () => {
    const config = loadJobConfig(serviceEnv(run, `tahub-backup-${name}`));
    expect(config).toMatchObject({
      appEnv,
      backupBucket: `tahub-${name}-backups`,
      opsBucket: `tahub-${name}-ops`,
      dateOverride: undefined,
    });
    checkJobSecrets(config, parseSecrets(secretFor(secrets, 'backup', name)));
  });

  if (name === 'prod')
    it('has no test hook and refuses a backup date override', () => {
      const env = serviceEnv(run, 'tahub-backup-prod');
      expect(() => loadJobConfig({ ...env, BACKUP_DATE_OVERRIDE: '2020-01-01' })).toThrow(
        /BACKUP_DATE_OVERRIDE/,
      );
    });
});
