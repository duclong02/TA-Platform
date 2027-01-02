// T-059: the release steps of main.yml, deploy-production.yml and the rollback rehearsal
// (scripts/ci/release/), run against recording stubs: no cloud account, synthetic values only.
// Run: pnpm infra:test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { after, describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const release = join(root, 'scripts', 'ci', 'release');
const tmp = mkdtempSync(join(tmpdir(), 'tahub-release-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const SHA = '0123456789abcdef0123456789abcdef01234567';
const OLD_SHA = '89abcdef0123456789abcdef0123456789abcdef';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const IMAGE = `registry.example.test/tahub-prod-test/tahub/backend@${DIGEST}`;
const KEY = 'canary-proxy-key-000000000000';

/** Stubs that log their arguments and stdin; `answers` is bash that fakes the reply. */
function stubs(answers) {
  const dir = mkdtempSync(join(tmp, 'stub-'));
  const log = join(dir, 'argv.log');
  for (const tool of ['gcloud', 'curl', 'gh', 'crane', 'pnpm', 'sleep']) {
    writeFileSync(
      join(dir, tool),
      `#!/usr/bin/env bash
printf '%s\\n' "${tool} $*" >>'${log}'
[[ -p /dev/stdin || -f /dev/stdin ]] && cat >>'${dir}/stdin.${tool}'
${answers[tool] ?? ''}
exit 0
`,
    );
    chmodSync(join(dir, tool), 0o755);
  }
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
  return {
    dir,
    calls: (re = /./) =>
      read('argv.log')
        .split('\n')
        .filter((l) => l && re.test(l)),
    stdin: (tool) => read(`stdin.${tool}`),
  };
}

function run(script, args, env, stub) {
  const output = join(mkdtempSync(join(tmp, 'out-')), 'github_output');
  const summary = `${output}.summary`;
  writeFileSync(output, '');
  writeFileSync(summary, '');
  const r = spawnSync('bash', [join(release, script), ...args], {
    encoding: 'utf8',
    cwd: tmp,
    env: {
      HOME: tmp,
      TMPDIR: tmp,
      PATH: `${stub.dir}:${process.env.PATH}`,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      ...env,
    },
  });
  return {
    code: r.status,
    all: r.stdout + r.stderr,
    output: readFileSync(output, 'utf8'),
    summary: readFileSync(summary, 'utf8'),
  };
}

const PROD = {
  ENV_NAME: 'prod',
  PROJECT_ID: 'tahub-prod-test',
  REGION: 'asia-southeast1',
  SHA,
  IMAGE,
  BASE_URL: 'https://tahub.synthetic.workers.dev',
};

const describeService = (service) =>
  JSON.stringify({
    spec: {
      template: {
        spec: {
          containers: [
            { env: [{ name: 'FRONTEND_ORIGIN', value: 'https://tahub.synthetic.workers.dev' }] },
          ],
        },
      },
    },
    status: {
      url: `https://${service}.run.app`,
      traffic: [
        { revisionName: `${service}-00003-abc`, percent: 100 },
        {
          revisionName: `${service}-00004-def`,
          tag: `sha-${SHA.slice(0, 12)}`,
          url: 'https://tag.run.app',
        },
      ],
    },
  });

const gcloud = `
case "$*" in
  "run services describe tahub-api-prod"*) echo '${describeService('tahub-api-prod')}' ;;
  "run services describe tahub-worker-prod"*) echo '${describeService('tahub-worker-prod')}' ;;
  "secrets versions access"*) printf '%s' '${KEY}' ;;
  "artifacts docker images describe"*) echo '${DIGEST}' ;;
esac`;

// curl: -w '%{http_code}' calls are the sign-in link request and the page check.
const curlOk = (version = SHA) => `
case "$*" in
  *sign-in-links*) printf '202' ;;
  */health) [[ "$*" == *http_code* ]] && printf '200' || echo '{"status":"ok","version":"${version}"}' ;;
  *api/v1/health*) echo '{"status":"ok","version":"${version}"}' ;;
esac`;

describe('cloud-run.sh: the release path of staging and production', () => {
  const cloudRun = (command, env = {}, answers = { gcloud, curl: curlOk() }) => {
    const stub = stubs(answers);
    return { ...run('cloud-run.sh', [command], { ...PROD, ...env }, stub), stub };
  };

  it('resolves the tag that was tested to its digest', () => {
    const r = cloudRun('resolve', {
      IMAGE: `registry.example.test/p/tahub/backend:${SHA}`,
    });
    assert.equal(r.code, 0, r.all);
    assert.equal(r.output, `image=registry.example.test/p/tahub/backend@${DIGEST}\n`);
  });

  it('deploys both services by digest without traffic', () => {
    const r = cloudRun('deploy');
    assert.equal(r.code, 0, r.all);
    assert.deepEqual(
      r.stub.calls(/run deploy/),
      ['api', 'worker'].map(
        (s) =>
          `gcloud run deploy tahub-${s}-prod --image ${IMAGE} --no-traffic --tag sha-${SHA.slice(0, 12)} ` +
          `--update-env-vars GIT_SHA=${SHA} --project tahub-prod-test --region asia-southeast1 --quiet`,
      ),
    );
    assert.equal(r.stub.calls(/update-traffic/).length, 0);
  });

  it('refuses a tag instead of a digest, a short SHA and an unknown environment', () => {
    for (const env of [
      { IMAGE: 'registry.example.test/p/tahub/backend:latest' },
      { SHA: '0123abc' },
      { ENV_NAME: 'dev' },
    ]) {
      const r = cloudRun('deploy', env);
      assert.notEqual(r.code, 0, JSON.stringify(env));
      assert.equal(r.stub.calls(/^gcloud/).length, 0);
    }
  });

  it('smokes the new revision with tahub-smoke-<env>, the key off every command line', () => {
    const r = cloudRun('smoke');
    assert.equal(r.code, 0, r.all);
    assert.equal(
      r.stub.calls(/secrets versions access latest --secret tahub-smoke-prod /).length,
      1,
    );
    const requests = r.stub.calls(/^curl/);
    assert.equal(requests.length, 2);
    for (const l of requests) assert.ok(l.includes('https://tag.run.app/'), l);
    // getHealth makes no database call, so a sign-in request for nobody proves the database.
    assert.ok(requests[1].includes('Origin: https://tahub.synthetic.workers.dev'));
    assert.ok(requests[1].includes('{"email":"smoke@example.invalid"}'));
    assert.ok(!r.stub.calls().join('\n').includes(KEY), 'the key reached a command line');
    assert.ok(!r.all.replace(/^::add-mask::.*$/m, '').includes(KEY), 'the key was printed');
    assert.ok(r.stub.stdin('curl').includes(`X-Proxy-Auth: ${KEY}`));
  });

  it('fails the smoke when another commit answers or the database does not', () => {
    const other = cloudRun('smoke', {}, { gcloud, curl: curlOk(OLD_SHA) });
    assert.notEqual(other.code, 0, other.all);
    const down = cloudRun(
      'smoke',
      {},
      {
        gcloud,
        curl: curlOk().replace("printf '202'", "printf '503'"),
      },
    );
    assert.notEqual(down.code, 0, down.all);
    assert.match(down.all, /sign-in link request answered 503/);
  });

  it('shifts traffic, then moves the four jobs, and says how to roll back', () => {
    const r = cloudRun('shift', {}, { gcloud, curl: curlOk(OLD_SHA) });
    assert.equal(r.code, 0, r.all);
    const changes = r.stub.calls(/update-traffic|jobs update/);
    assert.deepEqual(
      changes.map((l) => l.split(' ').slice(1, 5).join(' ')),
      [
        'run services update-traffic tahub-api-prod',
        'run services update-traffic tahub-worker-prod',
        'run jobs update tahub-ops-prod',
        'run jobs update tahub-ops-refresh-prod',
        'run jobs update tahub-backup-prod',
        'run jobs update tahub-restore-test-prod',
      ],
    );
    for (const l of changes.slice(0, 2))
      assert.ok(l.includes(`--to-tags sha-${SHA.slice(0, 12)}=100`));
    for (const l of changes.slice(2)) assert.ok(l.includes(`--image ${IMAGE}`));
    // The state before the shift, in the words of the rollback inputs.
    for (const line of [
      `sha: ${OLD_SHA}`,
      'api_revision: tahub-api-prod-00003-abc',
      'worker_revision: tahub-worker-prod-00003-abc',
    ])
      assert.ok(r.summary.includes(line), `${line}\n${r.summary}`);
  });

  it('smokes the public address after the Worker: version, database and the app shell', () => {
    const r = cloudRun('public-smoke');
    assert.equal(r.code, 0, r.all);
    const requests = r.stub.calls(/^curl/);
    for (const path of ['/api/v1/health', '/api/v1/auth/sign-in-links', '/health'])
      assert.ok(
        requests.some((l) => l.includes(`${PROD.BASE_URL}${path}`)),
        path,
      );
    assert.equal(r.stub.calls(/secrets/).length, 0);
  });

  const ROLLBACK = {
    SHA: OLD_SHA,
    IMAGE: '',
    AR_REPOSITORY: 'tahub',
    API_REVISION: 'tahub-api-prod-00003-abc',
    WORKER_REVISION: 'tahub-worker-prod-00003-abc',
  };

  it('rolls back both services to the named revisions and the jobs to that commit', () => {
    const r = cloudRun('rollback', ROLLBACK);
    assert.equal(r.code, 0, r.all);
    const changes = r.stub.calls(/update-traffic|jobs update/);
    assert.equal(changes.length, 6);
    assert.ok(changes[0].includes('--to-revisions tahub-api-prod-00003-abc=100'));
    assert.ok(changes[1].includes('--to-revisions tahub-worker-prod-00003-abc=100'));
    for (const l of changes.slice(2)) assert.ok(l.includes(`backend@${DIGEST}`), l);
    assert.equal(
      r.stub.calls(/images describe/)[0].split(' ')[5],
      `asia-southeast1-docker.${['pkg', 'dev'].join('.')}/tahub-prod-test/tahub/backend:${OLD_SHA}`,
    );
  });

  it('refuses revisions of another service or environment', () => {
    for (const env of [
      { API_REVISION: 'tahub-api-stg-00003-abc' },
      { API_REVISION: 'tahub-worker-prod-00003-abc' },
      { WORKER_REVISION: '' },
      { WORKER_REVISION: 'tahub-worker-prod-1 --to-latest' },
    ]) {
      const r = cloudRun('rollback', { ...ROLLBACK, ...env });
      assert.notEqual(r.code, 0, JSON.stringify(env));
      assert.equal(r.stub.calls(/update-traffic|jobs update/).length, 0);
    }
  });
});

// main.yml and the plan's section 6: staging and production take the same path.
describe('the workflows use the release script', () => {
  const workflow = (name) => readFileSync(join(root, '.github', 'workflows', name), 'utf8');

  it('main.yml: resolve, migrate, deploy, smoke, shift, in that order', () => {
    const main = workflow('main.yml');
    const order = [
      'cloud-run.sh resolve',
      'prisma migrate deploy\n',
      'cloud-run.sh deploy',
      'cloud-run.sh smoke',
      'cloud-run.sh shift',
      'wrangler deploy',
      'e2e -- --grep @smoke',
      'name: staging-passed-',
    ].map((step) => {
      const at = main.indexOf(step, main.indexOf('  deploy-staging:'));
      assert.ok(at > 0, step);
      return at;
    });
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
    assert.match(main, /^ +ENV_NAME: stg$/m);
  });

  it('every script of scripts/ci/release is shellcheck clean', (t) => {
    const probe = spawnSync('shellcheck', ['--version']);
    if (probe.error && !process.env.CI) return t.skip('shellcheck is not installed');
    const files = readdirSync(release)
      .filter((f) => f.endsWith('.sh'))
      .map((f) => join(release, f));
    const r = spawnSync('shellcheck', files, { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});
