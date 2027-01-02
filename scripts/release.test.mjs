// T-059: the release steps of main.yml, deploy-production.yml and the rollback rehearsal
// (scripts/ci/release/), run against recording stubs: no cloud account, synthetic values only.
// Run: pnpm infra:test
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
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
import { setTimeout } from 'node:timers';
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

  it('waits a moment for the new commit to answer after a traffic move', () => {
    // The old revision answers twice before the move has reached the address asked.
    const slow = `
if [[ "$*" == *api/v1/health* ]]; then
  asked="$(dirname "$0")/asked"
  echo x >>"$asked"
  if (($(wc -l <"$asked") < 3)); then echo '{"status":"ok","version":"${OLD_SHA}"}'; exit 0; fi
fi
${curlOk()}`;
    const r = cloudRun('public-smoke', {}, { gcloud, curl: slow });
    assert.equal(r.code, 0, r.all);
    assert.equal(r.stub.calls(/^curl .*api\/v1\/health/).length, 3);
    assert.equal(r.stub.calls(/^sleep/).length, 2);
  });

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

// --- production only --------------------------------------------------------------------------

describe('check-approval.sh: no production job without a required reviewer', () => {
  const ENV = { GITHUB_REPOSITORY: 'owner/repo' };
  const check = (gh) => {
    const stub = stubs({ gh });
    return { ...run('check-approval.sh', [], ENV, stub), stub };
  };

  it('passes when the production environment has one', () => {
    const r = check(`echo 1`);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stub.calls(/^gh/)[0], /^gh api repos\/owner\/repo\/environments\/production /);
  });

  it('fails closed: no reviewer, no environment, or no answer', () => {
    for (const gh of [`echo 0`, `echo`, `echo 'HTTP 404' >&2; exit 1`]) {
      const r = check(gh);
      assert.notEqual(r.code, 0, gh);
      assert.match(r.all, /required reviewer/);
    }
  });
});

describe('verify-staging-passed.sh: only what main.yml released to staging', () => {
  const RUN = {
    path: '.github/workflows/main.yml',
    head_branch: 'main',
    event: 'workflow_run',
    conclusion: 'success',
    head_repository: { full_name: 'owner/repo' },
  };
  function verify(runs, passed = { sha: SHA, digest: DIGEST }) {
    const dir = mkdtempSync(join(tmp, 'gh-'));
    for (const [id, run_] of Object.entries(runs))
      writeFileSync(join(dir, `run-${id}.json`), JSON.stringify(run_));
    writeFileSync(join(dir, 'passed.json'), JSON.stringify(passed));
    const stub = stubs({
      gh: `
case "$*" in
  "api repos/owner/repo/actions/artifacts?name=staging-passed-"*) printf '%s\\n' ${Object.keys(runs).join(' ')} ;;
  "api repos/owner/repo/actions/runs/"*) cat '${dir}/run-'"\${2##*/}"'.json' ;;
  "run download"*)
    while (($#)); do case $1 in --dir) out=$2 ;; --name) name=$2 ;; esac; shift; done
    mkdir -p "$out"
    if [[ $name == staging-passed-* ]]; then cp '${dir}/passed.json' "$out/staging-passed.json"
    else echo '<html></html>' >"$out/index.html"; fi ;;
esac`,
    });
    const out = join(dir, 'release');
    const r = run(
      'verify-staging-passed.sh',
      [out],
      { GITHUB_REPOSITORY: 'owner/repo', SHA },
      stub,
    );
    return { ...r, stub, out };
  }

  it('gives the digest and the frontend build of the staging run', () => {
    const r = verify({ 11: RUN });
    assert.equal(r.code, 0, r.all);
    assert.equal(r.output, `digest=${DIGEST}\n`);
    assert.ok(existsSync(join(r.out, 'frontend', 'index.html')));
    assert.deepEqual(
      r.stub
        .calls(/run download/)
        .map((l) => / run download (\d+) .*--name (\S+)/.exec(l).slice(1)),
      [
        ['11', `staging-passed-${SHA}`],
        ['11', `frontend-out-${SHA}`],
      ],
    );
  });

  it('refuses an artifact of another workflow, branch, fork, event or a failed run', () => {
    for (const change of [
      { path: '.github/workflows/ci.yml' },
      { head_branch: 'feat/x' },
      { head_repository: { full_name: 'someone/repo' } },
      { event: 'pull_request' },
      { conclusion: 'failure' },
    ]) {
      const r = verify({ 11: { ...RUN, ...change } });
      assert.notEqual(r.code, 0, JSON.stringify(change));
      assert.equal(r.stub.calls(/run download/).length, 0);
      assert.match(r.all, /has not passed staging/);
    }
  });

  it('skips a foreign run and takes the good one; refuses a file for another commit', () => {
    const r = verify({ 12: { ...RUN, head_branch: 'feat/x' }, 11: RUN });
    assert.equal(r.code, 0, r.all);
    assert.match(r.stub.calls(/run download/)[0], /download 11 /);
    for (const passed of [
      { sha: OLD_SHA, digest: DIGEST },
      { sha: SHA, digest: 'latest' },
    ]) {
      const bad = verify({ 11: RUN }, passed);
      assert.notEqual(bad.code, 0, JSON.stringify(passed));
      assert.equal(bad.output, '');
    }
  });
});

// The real tool against a real registry (crane's own, in memory): the digest must not change.
describe('promote-image.sh: the same digest in the production registry, no rebuild', () => {
  const wrapper = join(release, 'crane.mjs');
  const crane = (args, env = {}) =>
    spawnSync(process.execPath, [wrapper, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });

  it('copies by digest, tags the commit, is safe to repeat and needs no staging copy then', async (t) => {
    const probe = crane(['version']);
    if (probe.status !== 0 && !process.env.CI) return t.skip('crane cannot be downloaded here');
    assert.equal(probe.status, 0, probe.stderr);

    const home = mkdtempSync(join(tmp, 'crane-home-'));
    const port = 20000 + Math.floor(Math.random() * 20000);
    const registry = spawn(
      process.execPath,
      [wrapper, 'registry', 'serve', '--address', `127.0.0.1:${port}`],
      {
        stdio: 'ignore',
        detached: true,
      },
    );
    after(() => process.kill(-registry.pid));
    const host = `localhost:${port}`;
    const layer = join(home, 'layer.tar');
    writeFileSync(join(home, 'file'), 'synthetic');
    assert.equal(spawnSync('tar', ['-cf', layer, '-C', home, 'file']).status, 0);
    for (let i = 0; i < 100 && crane(['catalog', host], { HOME: home }).status !== 0; i++)
      await new Promise((r) => setTimeout(r, 100));
    const source = `${host}/tahub-stg/tahub/backend`;
    const target = `${host}/tahub-prod/tahub/backend`;
    const pushed = crane(['append', '-f', layer, '-t', `${source}:${SHA}`], { HOME: home });
    assert.equal(pushed.status, 0, pushed.stderr);
    const digest = crane(['digest', `${source}:${SHA}`], { HOME: home }).stdout.trim();
    assert.match(digest, /^sha256:[0-9a-f]{64}$/);

    const stub = stubs({ gcloud: `echo canary-access-token` });
    const promote = (command, dir, from = `${source}@${digest}`) =>
      run(
        'promote-image.sh',
        [command, dir],
        { HOME: home, SOURCE: from, TARGET: target, SHA },
        stub,
      );
    const first = join(mkdtempSync(join(tmp, 'layout-')), 'oci');
    for (const command of ['pull', 'push']) {
      const r = promote(command, first);
      assert.equal(r.code, 0, `${command}: ${r.all}`);
    }
    assert.equal(crane(['digest', `${target}:${SHA}`], { HOME: home }).stdout.trim(), digest);
    assert.ok(!stub.calls().join('\n').includes('canary-access-token'));

    // Again, when the staging registry no longer has the image (it keeps 3).
    const empty = join(mkdtempSync(join(tmp, 'layout-')), 'oci');
    const gone = `${host}/tahub-stg/other@${digest}`;
    for (const command of ['pull', 'push']) {
      const r = promote(command, empty, gone);
      assert.equal(r.code, 0, `${command}: ${r.all}`);
    }

    // And never a silent success when neither has it.
    const nowhere = `sha256:${'f'.repeat(64)}`;
    const missing = join(mkdtempSync(join(tmp, 'layout-')), 'oci');
    assert.equal(promote('pull', missing, `${source}@${nowhere}`).code, 0);
    const r = promote('push', missing, `${source}@${nowhere}`);
    assert.notEqual(r.code, 0, r.all);
    assert.match(r.all, /neither registry/);
  });
});

describe('deploy-production.yml', () => {
  const workflow = () =>
    readFileSync(join(root, '.github', 'workflows', 'deploy-production.yml'), 'utf8');
  /** The text of one job. */
  const job = (name) => {
    const text = workflow();
    const start = text.indexOf(`\n  ${name}:\n`);
    assert.ok(start > 0, `job ${name}`);
    const next = text.slice(start + 1).search(/\n {2}[a-z-]+:\n/);
    return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next);
  };
  const inOrder = (text, steps) => {
    let last = -1;
    for (const step of steps) {
      const at = text.indexOf(step);
      assert.ok(at > last, `missing or out of order: ${step}`);
      last = at;
    }
  };

  it('is started by hand only, on main, one at a time', () => {
    const text = workflow();
    assert.match(text, /^on:\n {2}workflow_dispatch:\n/m);
    assert.doesNotMatch(text, /^ {2}(push|pull_request|schedule|workflow_run):/m);
    assert.match(text, /group: production\n {2}cancel-in-progress: false/);
    assert.match(job('gate'), /if: github.ref == 'refs\/heads\/main'/);
  });

  it('checks the approval rule first, and every job that changes production needs it', () => {
    assert.match(job('gate'), /check-approval\.sh/);
    assert.doesNotMatch(job('gate'), /environment:|id-token/);
    for (const name of ['deploy', 'rollback']) {
      assert.match(job(name), /\n {4}needs: gate\n/);
      assert.match(job(name), /\n {4}environment: production\n/);
    }
  });

  it('never builds: it promotes the digest that passed staging', () => {
    assert.doesNotMatch(workflow(), /docker build|buildx|build-push-action|frontend build/);
    inOrder(job('deploy'), [
      'verify-staging-passed.sh',
      'workload_identity_provider: ${{ vars.GCP_WIF_PROVIDER }}',
      'promote-image.sh pull',
      'workload_identity_provider: ${{ vars.PROD_GCP_WIF_PROVIDER }}',
      'promote-image.sh push',
      'prisma migrate deploy',
      'cloud-run.sh deploy',
      'cloud-run.sh smoke',
      'cloud-run.sh shift',
      'wrangler deploy --name tahub ',
      'cloud-run.sh public-smoke',
    ]);
  });

  it('migrates like staging, with the migration URL in that one step', () => {
    const main = readFileSync(join(root, '.github', 'workflows', 'main.yml'), 'utf8');
    for (const text of [main, job('deploy')]) {
      assert.match(text, /working-directory: apps\/backend\n/);
      assert.match(text, /pnpm exec prisma migrate deploy\n/);
    }
    assert.equal(workflow().match(/PROD_MIGRATION_DATABASE_URL \}\}/g).length, 1);
    assert.equal(workflow().match(/DATABASE_URL_UNPOOLED:/g).length, 1);
  });

  it('reads production values under PROD_ names that github/settings.sh sets', () => {
    const r = spawnSync(
      'bash',
      [
        join(root, 'infra', 'github', 'settings.sh'),
        '--dry-run',
        '--env-file',
        join(root, 'infra', 'env', 'prod.env.example'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    const set = (kind) =>
      [...r.stdout.matchAll(new RegExp(`gh ${kind} set (\\S+)`, 'g'))].map((m) => m[1]);
    const used = (kind) => [
      ...new Set(
        [...workflow().matchAll(new RegExp(`${kind}\\.(PROD_[A-Z0-9_]+)`, 'g'))].map((m) => m[1]),
      ),
    ];
    assert.deepEqual(
      used('vars').filter((v) => !set('variable').includes(v)),
      ['PROD_DEPLOY_ENABLED'], // the switch the runbook turns on
    );
    assert.deepEqual(used('secrets').sort(), set('secret').sort());
    // The only staging values it reads: where the tested image lies.
    const staging = [...workflow().matchAll(/vars\.(?!PROD_)([A-Z0-9_]+)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(staging)].sort(), [
      'GCP_AR_REPOSITORY',
      'GCP_DEPLOY_SERVICE_ACCOUNT',
      'GCP_PROJECT_ID',
      'GCP_WIF_PROVIDER',
    ]);
    assert.doesNotMatch(workflow(), /secrets\.(?!PROD_)/);
  });

  // CTO decision #58: Google gives production's identity only to a job of that environment.
  it('signs in to production only from jobs of the environment production', () => {
    const signsIn = /workload_identity_provider: \$\{\{ vars\.PROD_GCP_WIF_PROVIDER \}\}/;
    const workflows = join(root, '.github', 'workflows');
    const using = readdirSync(workflows).filter((f) =>
      readFileSync(join(workflows, f), 'utf8').includes('PROD_GCP_WIF_PROVIDER'),
    );
    assert.deepEqual(using, ['deploy-production.yml']);
    for (const name of ['deploy', 'rollback']) {
      assert.match(job(name), signsIn);
      assert.match(job(name), /^ {4}environment: production$/m, name);
    }
    assert.doesNotMatch(job('gate'), signsIn);
  });

  it('never puts an input into a script text', () => {
    const blocks = [...workflow().matchAll(/\n( +)run: \|?\n?((?:\1 +.*\n|\s*\n)+|.*)/g)];
    assert.ok(blocks.length > 5);
    for (const [, , script] of blocks) assert.ok(!script.includes('${{'), script);
  });

  it('pins every action to a commit', () => {
    for (const [, ref] of workflow().matchAll(/uses: (\S+)/g))
      assert.match(ref, /^(\.\/|[^@]+@[0-9a-f]{40}$)/);
  });

  it('rolls back revisions, jobs and the Worker, then checks the public address', () => {
    inOrder(job('rollback'), [
      'cloud-run.sh rollback',
      'wrangler rollback',
      'cloud-run.sh public-smoke',
    ]);
    assert.doesNotMatch(job('rollback'), /prisma|MIGRATION/);
  });
});

describe('docs/runbooks/release.md', () => {
  const runbook = () => readFileSync(join(root, 'docs', 'runbooks', 'release.md'), 'utf8');

  it('names only scripts that exist', () => {
    const text = runbook();
    const named = [...text.matchAll(/(?:infra|scripts)\/[a-z0-9/-]+\.(?:sh|sql|example|mjs)\b/g)];
    const loop = /^for s in ([\w -]+); do infra\/gcp\/\$s\.sh/m.exec(text)[1].split(' ');
    const paths = [...named.map(([p]) => p), ...loop.map((s) => `infra/gcp/${s}.sh`)];
    assert.ok(paths.length > 15, `${paths.length} paths`);
    for (const path of paths) assert.ok(existsSync(join(root, path)), path);
  });

  it('starts the production workflow only with inputs that it has', () => {
    const workflow = readFileSync(
      join(root, '.github', 'workflows', 'deploy-production.yml'),
      'utf8',
    );
    const inputs = [...workflow.matchAll(/^ {6}([a-z_]+):\n {8}description:/gm)].map((m) => m[1]);
    const used = [...runbook().matchAll(/ -f ([a-z_]+)=/g)].map((m) => m[1]);
    assert.ok(used.includes('sha') && used.includes('worker_version'), used.join());
    for (const name of used) assert.ok(inputs.includes(name), `${name} is not in ${inputs}`);
  });
});
