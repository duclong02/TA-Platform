// T-010, TC-148: `pnpm iam:check` offline. The "project" is built from what the provisioning scripts
// say they would do (--dry-run), answered in gcloud's JSON shapes, so a clean check also proves that
// the scripts grant exactly the table of ADR-0012. Each fault of TC-148 (d) is then injected alone.
// Synthetic data only. Run: pnpm infra:test
/* global structuredClone */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { after, describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { main } from './iam-check.mjs';
import { evaluate } from './lib/iam-check.mjs';
import { flagsOf } from './lib/gcloud-help.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'tahub-iam-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const PROJECT = 'tahub-stg-test';
const DEPLOYER = 'user:deployer@example.test';
const CTO = 'user:cto@example.test';
const sa = (name, env = 'stg', project = PROJECT) =>
  `tahub-${name}-${env}@${project}.iam.gserviceaccount.com`;
const member = (name) => `serviceAccount:${sa(name)}`;

function writeSettings(example, file, values) {
  let text = readFileSync(join(root, 'infra', 'env', example), 'utf8');
  for (const [k, v] of Object.entries(values))
    text = text.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`);
  writeFileSync(file, text);
}
const VALUES = {
  BILLING_ACCOUNT: '000000-000000-000000',
  DEPLOYER_MEMBER: DEPLOYER,
  CF_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  CF_WORKERS_SUBDOMAIN: 'synthetic',
  NEON_PROJECT_ID: 'synthetic-project-000000',
  EMAIL_FROM: 'sender',
  IMAGE_TAG: 'abc123',
  SECRETS_DIR: join(tmp, 'secrets'),
};
const envFile = join(tmp, 'stg.env');
writeSettings('stg.env.example', envFile, {
  ...VALUES,
  PROJECT_ID: PROJECT,
  CTO_STAGING_MEMBER: CTO,
});
// Production has its own project (T-059) and no staging identity.
const PROD_PROJECT = 'tahub-prod-test';
const prodEnvFile = join(tmp, 'prod.env');
writeSettings('prod.env.example', prodEnvFile, { ...VALUES, PROJECT_ID: PROD_PROJECT });

// --- the project that the scripts describe -------------------------------------------------------

function dryRun(script, file) {
  const r = spawnSync('bash', [join(root, 'infra', script), '--dry-run', '--env-file', file], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout
    .split('\n')
    .filter((l) => l.startsWith('+ gcloud '))
    .map((l) =>
      // shell words as quote_arg writes them: '...', \' and bare text
      (l.slice(9).match(/(?:'[^']*'|\\.|[^\s'\\])+/g) ?? []).map((word) =>
        word.replace(/'([^']*)'|\\(.)/g, (_, quoted, escaped) => quoted ?? escaped),
      ),
    );
}

function describedProject(env = 'stg', file = envFile) {
  const state = {
    project: [],
    billing: [],
    accounts: {},
    secrets: {},
    services: {},
    jobs: {},
    queues: {},
    repositories: {},
    schedulers: {},
    providers: [],
    keys: {},
    projectId: env === 'prod' ? PROD_PROJECT : PROJECT,
  };
  const flag = (words, name) => {
    const joined = words.find((w) => w.startsWith(`${name}=`));
    if (joined) return joined.slice(name.length + 1);
    const i = words.indexOf(name);
    return i < 0 ? undefined : words[i + 1];
  };
  const bind = (list, words) => {
    let who = flag(words, '--member');
    const role = flag(words, '--role');
    // The dry run masks the people; the role says which of the two it is.
    if (who === 'user:***') who = role.endsWith('TokenCreator') ? CTO : DEPLOYER;
    list.push([who, role]);
  };
  const workload = (name, words) => {
    const [path, secret] = flag(words, '--set-secrets').split('=');
    return {
      name,
      serviceAccount: flag(words, '--service-account'),
      secret: secret.replace(':latest', ''),
      path,
      args: flag(words, '--args') ? [flag(words, '--args')] : [],
      env: [{ name: 'APP_ENV', value: 'staging' }],
      bindings: [],
    };
  };
  const scripts = ['30-service-accounts', '40-wif', '50-secrets', '60-tasks', '70-run', '80-iam'];
  for (const script of [...scripts, '85-scheduler']) {
    for (const w of dryRun(`gcp/${script}.sh`, file)) {
      const c = w.join(' ');
      if (c.startsWith('iam service-accounts create')) {
        state.accounts[w[3]] = [];
      } else if (c.startsWith('secrets create')) state.secrets[w[2]] = { bindings: [] };
      else if (c.startsWith('secrets add-iam')) bind(state.secrets[w[2]].bindings, w);
      else if (c.startsWith('tasks queues create')) state.queues[w[3]] = [];
      else if (c.startsWith('run deploy')) {
        state.services[w[2]] = workload(w[2], w);
        if (w.includes('--allow-unauthenticated'))
          state.services[w[2]].bindings.push(['allUsers', 'roles/run.invoker']);
      } else if (c.startsWith('run jobs deploy')) state.jobs[w[3]] = workload(w[3], w);
      else if (c.startsWith('projects add-iam')) bind(state.project, w);
      else if (c.startsWith('run services add-iam')) bind(state.services[w[3]].bindings, w);
      else if (c.startsWith('run jobs add-iam')) bind(state.jobs[w[3]].bindings, w);
      else if (c.startsWith('iam service-accounts add-iam'))
        bind(state.accounts[w[3].split('@')[0]], w);
      else if (c.startsWith('tasks queues add-iam')) bind(state.queues[w[3]], w);
      else if (c.startsWith('artifacts repositories add-iam'))
        bind((state.repositories[w[3]] ??= []), w);
      else if (c.startsWith('iam workload-identity-pools providers create-oidc'))
        state.providers.push({
          name: `projects/1/providers/${w[4]}`,
          attributeCondition: flag(w, '--attribute-condition'),
          oidc: { issuerUri: flag(w, '--issuer-uri') },
        });
      else if (c.startsWith('scheduler jobs create http'))
        state.schedulers[w[4]] = {
          uri: flag(w, '--uri'),
          identity:
            flag(w, '--oidc-service-account-email') ?? flag(w, '--oauth-service-account-email'),
          body: flag(w, '--message-body'),
        };
    }
  }
  const url = (user) => `postgresql://${user}:canary-db-password@db.example.test/neondb`;
  const r2 = (who) => ({
    r2AccessKeyId: `id-${who}`,
    r2SecretAccessKey: `canary-r2-secret-${who}`,
  });
  const values = {
    api: {
      databaseUrl: url('tahub_app'),
      proxyAuthKeys: ['canary-proxy'],
      resendApiKey: 'canary-resend',
      ...r2('api'),
    },
    worker: { databaseUrl: url('tahub_app'), ...r2('worker') },
    ops: { databaseUrl: url('tahub_ops_ro'), resendApiKey: 'canary-resend', ...r2('ops') },
    backup: {
      databaseUrl: url('tahub_backup'),
      resendApiKey: 'canary-resend',
      ...r2('backup'),
      opsR2AccessKeyId: 'id-opsro',
      opsR2SecretAccessKey: 'canary-r2-secret-opsro',
    },
  };
  for (const [runtime, value] of Object.entries(values))
    state.secrets[`tahub-${runtime}-${env}`].value = value;
  state.secrets[`tahub-smoke-${env}`].value = 'canary-proxy';
  for (const s of Object.values(state.secrets)) s.versions = ['ENABLED'];
  state.r2 = {
    'id-api': { [`tahub-${env}-cv`]: 'rw' },
    'id-worker': { [`tahub-${env}-cv`]: 'rw' },
    'id-ops': { [`tahub-${env}-ops`]: 'rw' },
    'id-backup': { [`tahub-${env}-backups`]: 'rw' },
    'id-opsro': { [`tahub-${env}-ops`]: 'r' },
  };
  return state;
}

const project = describedProject();

// --- gcloud and R2, answering from a state --------------------------------------------------------

const policy = (pairs) => ({
  bindings: (pairs ?? []).map(([who, role]) => ({ role, members: [who] })),
});

function resource(w, isJob) {
  const [dir, file] = [
    w.path.slice(0, w.path.lastIndexOf('/')),
    w.path.slice(w.path.lastIndexOf('/') + 1),
  ];
  const spec = {
    serviceAccountName: w.serviceAccount,
    volumes: [{ name: 'v', secret: { secretName: w.secret, items: [{ path: file }] } }],
    containers: [{ args: w.args, env: w.env, volumeMounts: [{ name: 'v', mountPath: dir }] }],
  };
  return {
    metadata: { name: w.name },
    spec: { template: { spec: isJob ? { template: { spec } } : spec } },
  };
}

function fakeGcloud(state) {
  return async (args) => {
    const c = args.join(' ');
    const json = (x) => JSON.stringify(x);
    const named = (names) => json(names.map((n) => ({ name: `projects/1/x/${n}` })));
    const at = (i) => args[i];
    if (c.startsWith('secrets versions access')) {
      const value = state.secrets[args[args.indexOf('--secret') + 1]].value;
      return typeof value === 'string' ? value : json(value);
    }
    if (c.startsWith('projects get-iam-policy')) return json(policy(state.project));
    if (c.startsWith('billing accounts get-iam-policy')) return json(policy(state.billing));
    if (c.startsWith('iam service-accounts list'))
      return json(
        Object.keys(state.accounts).map((n) => ({
          email: `${n}@${state.projectId}.iam.gserviceaccount.com`,
        })),
      );
    if (c.startsWith('iam service-accounts get-iam-policy'))
      return json(policy(state.accounts[at(3).split('@')[0]]));
    if (c.startsWith('iam service-accounts keys list'))
      return json(state.keys[args[args.indexOf('--iam-account') + 1].split('@')[0]] ?? []);
    if (c.startsWith('secrets list')) return named(Object.keys(state.secrets));
    if (c.startsWith('secrets get-iam-policy')) return json(policy(state.secrets[at(2)].bindings));
    if (c.startsWith('secrets versions list'))
      return json(state.secrets[at(3)].versions.map((s) => ({ state: s })));
    if (c.startsWith('run services list'))
      return json(Object.values(state.services).map((w) => resource(w, false)));
    if (c.startsWith('run jobs list'))
      return json(Object.values(state.jobs).map((w) => resource(w, true)));
    if (c.startsWith('run services get-iam-policy'))
      return json(policy(state.services[at(3)].bindings));
    if (c.startsWith('run jobs get-iam-policy')) return json(policy(state.jobs[at(3)].bindings));
    if (c.startsWith('tasks queues list')) return named(Object.keys(state.queues));
    if (c.startsWith('tasks queues get-iam-policy')) return json(policy(state.queues[at(3)]));
    if (c.startsWith('artifacts repositories list')) return named(Object.keys(state.repositories));
    if (c.startsWith('artifacts repositories get-iam-policy'))
      return json(policy(state.repositories[at(3)]));
    if (c.startsWith('iam workload-identity-pools providers list')) return json(state.providers);
    if (c.startsWith('scheduler jobs list'))
      return json(
        Object.entries(state.schedulers).map(([name, s]) => ({
          name: `projects/1/jobs/${name}`,
          httpTarget: {
            uri: s.uri,
            oauthToken: { serviceAccountEmail: s.identity },
            body: Buffer.from(s.body).toString('base64'),
          },
        })),
      );
    throw new Error(`unexpected gcloud ${c}`);
  };
}

function fakeR2(state) {
  return async (url, { method, headers }) => {
    const id = /Credential=([^/]+)\//.exec(headers.authorization)[1];
    const level = state.r2[id]?.[url.pathname.split('/')[1]] ?? '';
    const lifecycle = url.searchParams.has('lifecycle');
    const allowed = lifecycle
      ? level === 'admin'
      : method === 'DELETE'
        ? level === 'rw' || level === 'admin'
        : level !== '';
    const status = !allowed ? 403 : lifecycle ? 404 : method === 'DELETE' ? 204 : 200;
    const body = lifecycle && allowed ? '<Code>NoSuchLifecycleConfiguration</Code>' : '';
    return { status, ok: status < 300, text: async () => body };
  };
}

async function check(state, extra = [], env = 'stg', file = envFile) {
  const text = [];
  const out = { log: (l) => text.push(l), error: (l) => text.push(l) };
  const code = await main(['--env', env, '--env-file', file, ...extra], {
    run: fakeGcloud(state),
    fetchImpl: fakeR2(state),
    out,
  });
  return { code, text: text.join('\n') };
}

const PERSONAL = /canary|deployer@|cto@|stranger@|example\.test/;

describe('iam:check', () => {
  it('passes on the project the scripts describe and prints the table of ADR-0012', async () => {
    const r = await check(project);
    assert.equal(r.code, 0, r.text);
    for (const identity of [
      'tahub-api',
      'tahub-worker',
      'tahub-ops',
      'tahub-backup',
      'tahub-scheduler',
      'tahub-tasks',
      'deployer',
      'R2 token of backup (ops reader)',
    ])
      assert.ok(r.text.includes(identity), identity);
    assert.ok(!/MISSING|WRONG|FAIL/.test(r.text), r.text);
    assert.match(r.text, /pending key neonApiKey of tahub-ops-stg/);
    assert.ok(!PERSONAL.test(r.text), 'no value and no address is printed');
  });

  it('records no secret value and no address, and checks the recording the same way', async () => {
    const file = join(tmp, 'recording.json');
    assert.equal((await check(project, ['--record', file])).code, 0);
    const recording = readFileSync(file, 'utf8');
    assert.ok(!PERSONAL.test(recording), recording.match(PERSONAL)?.[0]);
    const args = ['--env', 'stg', '--env-file', envFile, '--from-file', file];
    const cli = () =>
      spawnSync(process.execPath, [join(root, 'scripts', 'iam-check.mjs'), '--', ...args], {
        encoding: 'utf8',
      });
    assert.equal(cli().status, 0, cli().stderr);
    const bad = JSON.parse(recording);
    bad.secretContents['tahub-worker-stg'].keys.push('neonApiKey');
    writeFileSync(file, JSON.stringify(bad));
    const r = cli();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /secret tahub-worker-stg: EXTRA key neonApiKey/);
  });

  // TC-148 (f), CTO decision #35: who may start a job with overrides.
  it('names the deploy account on the four image jobs as the only exception for overrides', async () => {
    const table = JSON.parse(
      readFileSync(join(root, 'infra', 'gcp', 'expected-rights.json'), 'utf8'),
    );
    assert.deepEqual(
      table.overrides.exceptions.map(({ member, role, on }) => ({ member, role, on })),
      [
        {
          member: 'serviceAccount:tahub-deploy-{env}',
          role: 'roles/run.developer',
          on: [
            'job:tahub-ops-{env}',
            'job:tahub-ops-refresh-{env}',
            'job:tahub-backup-{env}',
            'job:tahub-restore-test-{env}',
          ],
        },
      ],
    );
    const r = await check(project);
    assert.equal(r.code, 0, r.text);
    assert.equal(r.text.match(/exception +tahub-deploy-stg may override job:/g)?.length, 4);
  });

  // Decision #55: the smoke secret, read by the deploy account, in staging and in production.
  for (const env of ['stg', 'prod'])
    it(`expects the smoke secret and its one reader in ${env}`, async () => {
      const file = env === 'prod' ? prodEnvFile : envFile;
      const state = describedProject(env, file);
      const ok = await check(state, [], env, file);
      assert.equal(ok.code, 0, ok.text);
      const secret = `secret:tahub-smoke-${env}`;
      assert.match(ok.text, new RegExp(`ok +roles/secretmanager\\.secretAccessor on ${secret}`));
      delete state.secrets[`tahub-smoke-${env}`];
      const gone = await check(state, [], env, file);
      assert.equal(gone.code, 1, gone.text);
      assert.match(gone.text, new RegExp(`MISSING secret: tahub-smoke-${env}`));
      assert.match(gone.text, new RegExp(`MISSING right: tahub-deploy.* on ${secret}`));
    });

  // CTO decision #58: production also requires the GitHub environment; staging must not.
  const MAIN = "assertion.repository=='duclong02/TA-Platform' && assertion.ref=='refs/heads/main'";
  const PRODUCTION = `${MAIN} && assertion.environment=='production'`;
  for (const [name, env, condition] of [
    ['production without the environment condition', 'prod', MAIN],
    [
      'production open to another environment',
      'prod',
      `${MAIN} && assertion.environment=='staging'`,
    ],
    [
      'production with the environment as an alternative',
      'prod',
      PRODUCTION.replace(/&& (?=assertion\.env)/, '|| '),
    ],
    [
      'production from any branch',
      'prod',
      PRODUCTION.replace("assertion.ref=='refs/heads/main' && ", ''),
    ],
    ['staging tied to an environment', 'stg', `${MAIN} && assertion.environment=='staging'`],
  ])
    it(`fails on ${name} (#58)`, async () => {
      const file = env === 'prod' ? prodEnvFile : envFile;
      const state = describedProject(env, file);
      assert.equal(state.providers[0].attributeCondition, env === 'prod' ? PRODUCTION : MAIN);
      state.providers[0].attributeCondition = condition;
      const r = await check(state, [], env, file);
      assert.equal(r.code, 1, r.text);
      assert.match(r.text, /the condition is not/);
    });

  // T-059: `pnpm iam:check -- --env prod` without a cloud account, on a recording.
  it('checks a recording of production from a file, through the command line (--env prod)', async () => {
    const state = describedProject('prod', prodEnvFile);
    const file = join(tmp, 'recording-prod.json');
    const live = await check(state, ['--record', file], 'prod', prodEnvFile);
    assert.equal(live.code, 0, live.text);
    const recording = readFileSync(file, 'utf8');
    assert.ok(!PERSONAL.test(recording), recording.match(PERSONAL)?.[0]);
    assert.doesNotMatch(recording, /-stg\b|probe|TokenCreator/, 'nothing of staging');
    const cli = () =>
      spawnSync(
        process.execPath,
        [
          join(root, 'scripts', 'iam-check.mjs'),
          '--',
          '--env',
          'prod',
          '--env-file',
          prodEnvFile,
        ].concat(['--from-file', file]),
        { encoding: 'utf8' },
      );
    const ok = cli();
    assert.equal(ok.status, 0, ok.stderr);
    for (const line of [
      'tahub-scheduler',
      'roles/run.invoker on job:tahub-restore-test-prod',
      'roles/secretmanager.secretAccessor on secret:tahub-smoke-prod',
      'iam:check prod: OK',
    ])
      assert.ok(ok.stdout.includes(line), line);
    assert.equal(ok.stdout.match(/exception +tahub-deploy-prod may override job:/g)?.length, 4);
    assert.doesNotMatch(ok.stdout, /CTO staging identity/);

    // A staging identity that may act as a runtime account in production is a finding.
    const bad = JSON.parse(recording);
    bad.accountPolicies['tahub-api-prod'].push({
      role: 'roles/iam.serviceAccountTokenCreator',
      members: ['user:***'],
    });
    writeFileSync(file, JSON.stringify(bad));
    const r = cli();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /EXTRA right: user:\*\*\* has roles\/iam\.serviceAccountTokenCreator/);

    // A recording of a provider that any workflow on main could use (#58).
    const open = JSON.parse(recording);
    open.wifProviders[0].condition = open.wifProviders[0].condition.replace(
      " && assertion.environment=='production'",
      '',
    );
    writeFileSync(file, JSON.stringify(open));
    const o = cli();
    assert.equal(o.status, 1);
    assert.match(o.stderr, /the condition is not .*assertion\.environment=='production'/);
  });

  it('refuses overrides to anyone else even when the rights table is edited to grant them', async () => {
    const file = join(tmp, 'overrides.json');
    const state = structuredClone(project);
    state.jobs['tahub-ops-stg'].bindings.push([member('scheduler'), 'roles/run.developer']);
    await check(state, ['--record', file]);
    const table = JSON.parse(
      readFileSync(join(root, 'infra', 'gcp', 'expected-rights.json'), 'utf8'),
    );
    table.identities['tahub-scheduler'].grants.push(['job:tahub-ops-{env}', 'roles/run.developer']);
    const settings = Object.fromEntries(
      [...readFileSync(envFile, 'utf8').matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((m) => [
        m[1],
        m[2],
      ]),
    );
    const { findings } = evaluate(table, JSON.parse(readFileSync(file, 'utf8')), settings);
    assert.deepEqual(findings, [
      'OVERRIDES: tahub-scheduler-stg may start job:tahub-ops-stg with overrides (roles/run.developer)',
    ]);
  });

  const grant = (list, who, role) => list.push([who, role]);
  const revoke = (list, who, role) => {
    const i = list.findIndex(([w, r]) => w === who && r === role);
    assert.ok(i >= 0, 'the fixture has the right to remove');
    list.splice(i, 1);
  };
  const faults = [
    [
      'an extra role on the worker',
      (s) => grant(s.project, member('worker'), 'roles/run.admin'),
      /EXTRA right: tahub-worker-stg has roles\/run\.admin on project/,
    ],
    [
      'an extra reader on the ops secret',
      (s) =>
        grant(
          s.secrets['tahub-ops-stg'].bindings,
          member('api'),
          'roles/secretmanager.secretAccessor',
        ),
      /EXTRA right: tahub-api-stg has roles\/secretmanager\.secretAccessor on secret:tahub-ops-stg/,
    ],
    [
      'a Neon key name in the worker secret',
      (s) => (s.secrets['tahub-worker-stg'].value.neonApiKey = 'canary-neon'),
      /secret tahub-worker-stg: EXTRA key neonApiKey/,
    ],
    [
      'a billing role on the ops account',
      (s) => grant(s.billing, member('ops'), 'roles/billing.viewer'),
      /tahub-ops-stg has roles\/billing\.viewer on billing/,
    ],
    [
      'a missing right',
      (s) => revoke(s.services['tahub-worker-stg'].bindings, member('tasks'), 'roles/run.invoker'),
      /MISSING right: tahub-tasks lacks roles\/run\.invoker on service:tahub-worker-stg/,
    ],
    [
      'a second secret version',
      (s) => s.secrets['tahub-api-stg'].versions.push('DISABLED'),
      /secret tahub-api-stg: 2 versions/,
    ],
    [
      'a wider R2 token',
      (s) => (s.r2['id-worker']['tahub-stg-ops'] = 'r'),
      /R2 token of worker: read on the ops bucket, want none/,
    ],
    [
      'an R2 token that can change bucket settings',
      (s) => (s.r2['id-backup']['tahub-stg-backups'] = 'admin'),
      /R2 token of backup: admin\+read\+write on the backups bucket/,
    ],
    [
      'one R2 token for two runtimes',
      (s) => Object.assign(s.secrets['tahub-worker-stg'].value, { r2AccessKeyId: 'id-api' }),
      /R2 token shared by tahub-api-stg and tahub-worker-stg/,
    ],
    [
      'an overrides role on the Scheduler account',
      (s) => grant(s.jobs['tahub-ops-stg'].bindings, member('scheduler'), 'roles/run.developer'),
      /EXTRA right: tahub-scheduler-stg has roles\/run\.developer on job:tahub-ops-stg/,
    ],
    [
      'the deploy account able to override a job outside its exception',
      (s) =>
        grant(s.jobs['tahub-probe-backup-stg'].bindings, member('deploy'), 'roles/run.developer'),
      /OVERRIDES: tahub-deploy-stg may start job:tahub-probe-backup-stg with overrides/,
    ],
    [
      'another account able to override the backup job',
      (s) => grant(s.jobs['tahub-backup-stg'].bindings, member('api'), 'roles/run.developer'),
      /OVERRIDES: tahub-api-stg may start job:tahub-backup-stg with overrides/,
    ],
    [
      'the deploy account without its right to update the restore test',
      (s) =>
        revoke(s.jobs['tahub-restore-test-stg'].bindings, member('deploy'), 'roles/run.developer'),
      /MISSING right: .*lacks roles\/run\.developer on job:tahub-restore-test-stg/,
    ],
    [
      'a project-wide right to override for the tasks account',
      (s) => grant(s.project, member('tasks'), 'roles/run.jobsExecutorWithOverrides'),
      /OVERRIDES: tahub-tasks-stg may start project with overrides/,
    ],
    [
      'run.invoker for the API on the hourly ops job',
      (s) => grant(s.jobs['tahub-ops-stg'].bindings, member('api'), 'roles/run.invoker'),
      /EXTRA right: tahub-api-stg has roles\/run\.invoker on job:tahub-ops-stg/,
    ],
    [
      'an extra target for the Scheduler account',
      (s) =>
        grant(s.jobs['tahub-ops-refresh-stg'].bindings, member('scheduler'), 'roles/run.invoker'),
      /EXTRA right: tahub-scheduler-stg has roles\/run\.invoker on job:tahub-ops-refresh-stg/,
    ],
    [
      'a public worker',
      (s) => grant(s.services['tahub-worker-stg'].bindings, 'allUsers', 'roles/run.invoker'),
      /EXTRA right: allUsers has roles\/run\.invoker on service:tahub-worker-stg/,
    ],
    [
      'a person with access to a secret',
      (s) =>
        grant(
          s.secrets['tahub-api-stg'].bindings,
          'user:stranger@example.test',
          'roles/secretmanager.secretAccessor',
        ),
      /EXTRA right: user:\*\*\* has roles\/secretmanager\.secretAccessor on secret:tahub-api-stg/,
    ],
    [
      'the deployer without its right on an invoker account',
      (s) => revoke(s.accounts['tahub-tasks-stg'], DEPLOYER, 'roles/iam.serviceAccountUser'),
      /MISSING right: deployer lacks roles\/iam\.serviceAccountUser on account:tahub-tasks-stg/,
    ],
    [
      'a secret as an environment variable',
      (s) =>
        s.services['tahub-api-stg'].env.push({
          name: 'DATABASE_URL',
          valueFrom: { secretKeyRef: { name: 'x' } },
        }),
      /service tahub-api-stg: secret in environment variable DATABASE_URL/,
    ],
    [
      "another runtime's secret mounted",
      (s) => (s.services['tahub-worker-stg'].secret = 'tahub-api-stg'),
      /service tahub-worker-stg: must mount exactly its own secret/,
    ],
    [
      'the wrong mode on a job',
      (s) => (s.jobs['tahub-ops-refresh-stg'].args = ['--mode=hourly']),
      /job tahub-ops-refresh-stg: arguments must be --mode=refresh/,
    ],
    [
      'the owner URL in the worker secret',
      (s) =>
        (s.secrets['tahub-worker-stg'].value.databaseUrl =
          'postgresql://neondb_owner:canary-owner@db.example.test/neondb'),
      /secret tahub-worker-stg: databaseUrl must use the role tahub_app/,
    ],
    [
      'federation open to every branch',
      (s) => (s.providers[0].attributeCondition = "assertion.repository=='duclong02/TA-Platform'"),
      /the condition is not/,
    ],
    [
      'a downloaded JSON key',
      (s) => (s.keys['tahub-deploy-stg'] = [{ name: 'k' }]),
      /tahub-deploy-stg: 1 downloaded JSON key/,
    ],
    [
      'a Scheduler job that overrides arguments',
      (s) => (s.schedulers['ops-hourly-stg'].body = '{"overrides":{}}'),
      /Scheduler job ops-hourly-stg: request body sets overrides/,
    ],
  ];

  for (const [name, inject, expected] of faults)
    it(`fails on ${name}`, async () => {
      const state = structuredClone(project);
      inject(state);
      const r = await check(state);
      assert.equal(r.code, 1, r.text);
      assert.match(r.text, expected);
      assert.ok(!PERSONAL.test(r.text), 'no value and no address is printed');
    });

  it('exits 2, not 0, when it cannot check', async () => {
    const denied = async () => {
      throw new Error('gcloud projects get-iam-policy failed: PERMISSION_DENIED');
    };
    const text = [];
    const out = { log: (l) => text.push(l), error: (l) => text.push(l) };
    assert.equal(await main(['--env', 'stg', '--env-file', envFile], { run: denied, out }), 2);
    assert.match(text.join(), /could not run/);
    assert.equal(await main(['--env', 'prod', '--env-file', envFile], { out }), 2);
    assert.equal(await main([], { out }), 2);
  });

  it('asks gcloud only for commands and flags that the installed gcloud knows', async (t) => {
    const probe = spawnSync('gcloud', ['--version']);
    if (probe.error && !process.env.CI) return t.skip('gcloud is not installed');
    const calls = [];
    const answer = fakeGcloud(project);
    await main(['--env', 'stg', '--env-file', envFile], {
      run: (args) => (calls.push(args), answer(args)),
      fetchImpl: fakeR2(project),
      out: { log: () => {}, error: () => {} },
    });
    const commands = [
      ['projects get-iam-policy'],
      ['billing accounts get-iam-policy'],
      ['iam service-accounts list'],
      ['iam service-accounts get-iam-policy'],
      ['iam service-accounts keys list'],
      ['secrets list'],
      ['secrets get-iam-policy'],
      ['secrets versions list'],
      ['secrets versions access'],
      ['run services list'],
      ['run services get-iam-policy'],
      ['run jobs list'],
      ['run jobs get-iam-policy'],
      ['tasks queues list'],
      ['tasks queues get-iam-policy'],
      ['artifacts repositories list'],
      ['artifacts repositories get-iam-policy'],
      ['iam workload-identity-pools providers list'],
      ['scheduler jobs list'],
    ].map(([c]) => c);
    for (const args of calls) {
      const command = commands.find((c) => `${args.join(' ')} `.startsWith(`${c} `));
      assert.ok(command, `unlisted command: ${args.join(' ')}`);
      for (const flag of args.filter((a) => a.startsWith('--')))
        assert.ok(flagsOf(command).has(flag), `${command} has no ${flag}`);
    }
    assert.equal(
      new Set(calls.map((a) => commands.find((c) => a.join(' ').startsWith(c)))).size,
      19,
    );
  });
});
