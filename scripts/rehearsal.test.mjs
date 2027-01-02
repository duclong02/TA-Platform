// T-059: the staging rehearsals of infra/rehearsal/ against recording stubs, without any cloud
// account or database. What is proven: which release they move to and back, that everything is put
// back or removed after a failure, and that no secret reaches a command line or the output.
// All values are synthetic. Run: pnpm infra:test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const example = join(root, 'infra', 'env', 'stg.env.example');
const tmp = mkdtempSync(join(tmpdir(), 'tahub-rehearsal-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const OWNER_PW = 'canary-owner-pw';
const R2_SECRET = 'canary-r2-secret';

/** A staging settings file, SECRETS_DIR with canaries, and the stubs' state directory. */
function world(secrets = {}) {
  const dir = mkdtempSync(join(tmp, 'w-'));
  const secretsDir = join(dir, 'secrets');
  const bin = join(dir, 'bin');
  mkdirSync(secretsDir);
  mkdirSync(bin);
  const files = {
    db_migration_url: `postgresql://neondb_owner:${OWNER_PW}@ep-stg.example.test/neondb?sslmode=require`,
    r2_restore_access_key_id: 'canary-r2-id',
    r2_restore_secret_access_key: R2_SECRET,
    ...secrets,
  };
  for (const [name, value] of Object.entries(files))
    writeFileSync(join(secretsDir, name), `${value}\n`);
  const values = {
    PROJECT_ID: 'tahub-stg-test',
    CF_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
    CF_WORKERS_SUBDOMAIN: 'synthetic',
    SECRETS_DIR: secretsDir,
  };
  let text = readFileSync(example, 'utf8');
  for (const [k, v] of Object.entries(values))
    text = text.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`);
  const env = join(dir, 'stg.env');
  writeFileSync(env, text);
  const log = join(dir, 'argv.log');
  const stub = (tool, body) => {
    writeFileSync(
      join(bin, tool),
      `#!/usr/bin/env bash\nprintf '%s\\n' "${tool} $*" >>'${log}'\nD='${dir}'\n${body}\n`,
    );
    chmodSync(join(bin, tool), 0o755);
  };
  return {
    dir,
    env,
    stub,
    argv: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []),
  };
}

function run(w, script, env = {}) {
  const r = spawnSync('bash', [join(root, 'infra', 'rehearsal', script), '--env-file', w.env], {
    encoding: 'utf8',
    cwd: w.dir,
    env: { HOME: w.dir, TMPDIR: w.dir, PATH: `${w.dir}/bin:${process.env.PATH}`, ...env },
  });
  const all = r.stdout + r.stderr;
  for (const secret of [OWNER_PW, R2_SECRET]) {
    assert.ok(!all.includes(secret), 'a secret was printed');
    assert.ok(!w.argv().join('\n').includes(secret), 'a secret reached a command line');
  }
  return { code: r.status, out: r.stdout, err: r.stderr, all };
}

const NEW = 'b'.repeat(40);
const OLD = 'a'.repeat(40);

describe('rollback.sh', () => {
  // Cloud Run and the Worker as files: which revision each service serves, which Worker version.
  function cloud({ breakOldRelease = false } = {}) {
    const w = world();
    writeFileSync(join(w.dir, 'tahub-api-stg'), 'tahub-api-stg-00003');
    writeFileSync(join(w.dir, 'tahub-worker-stg'), 'tahub-worker-stg-00003');
    writeFileSync(join(w.dir, 'version'), 'v3');
    w.stub(
      'gcloud',
      `
sha() { case $1 in *-00003) echo ${NEW} ;; *-00002) echo ${NEW} ;; *) echo ${OLD} ;; esac; }
case "$*" in
  "run revisions list --service "*) printf '%s\\n' "$5-00003" "$5-00002" "$5-00001" ;;
  "run revisions describe "*)
    printf '{"spec":{"containers":[{"env":[{"name":"GIT_SHA","value":"%s"}]}]}}' "$(sha "$4")" ;;
  "run services describe "*)
    printf '{"status":{"traffic":[{"percent":100,"revisionName":"%s"}]}}' "$(cat "$D/$4")" ;;
  "run services update-traffic "*"--to-revisions "*) r=\${6%=100}; [[ $5 == --to-revisions ]] && echo "$r" >"$D/$4" ;;
  "artifacts docker images describe "*) printf 'sha256:%064d' 1 ;;
esac
exit 0`,
    );
    w.stub(
      'pnpm',
      `
case "$*" in
  *"deployments list"*)
    printf '[{"versions":[{"version_id":"v1","percentage":100}]},{"versions":[{"version_id":"v%s","percentage":100}]}]' "$(cat "$D/version" | tr -d v)" ;;
  *" rollback v"*) sed -n 's/.* rollback \\(v[0-9]*\\) .*/\\1/p' <<<"$*" >"$D/version" ;;
esac`,
    );
    w.stub(
      'curl',
      `
[[ "$*" == *"-K -"* ]] && cat >/dev/null
api=$(cat "$D/tahub-api-stg")
sha=${NEW}; [[ $api == *-00001 ]] && sha=${breakOldRelease ? 'c'.repeat(40) : OLD}
case "$*" in
  */api/v1/health*) printf '{"status":"ok","version":"%s"}' "$sha" ;;
  *sign-in-links*) printf 202 ;;
  */health*) printf 200 ;;
esac`,
    );
    w.stub('sleep', 'exit 0');
    return w;
  }
  const moves = (w) =>
    w
      .argv()
      .filter((l) => /update-traffic| rollback /.test(l))
      .map((l) => (/(--to-revisions \S+|rollback v\d)/.exec(l) ?? [])[1]);
  const state = (w) =>
    ['tahub-api-stg', 'tahub-worker-stg', 'version'].map((f) =>
      readFileSync(join(w.dir, f), 'utf8').trim(),
    );

  it('goes back to the release before this commit and forward again', () => {
    const w = cloud();
    const r = run(w, 'rollback.sh');
    assert.equal(r.code, 0, r.all);
    // 00002 runs the same commit as 00003 (a second deploy): not a release to go back to.
    assert.deepEqual(moves(w), [
      '--to-revisions tahub-api-stg-00001=100',
      '--to-revisions tahub-worker-stg-00001=100',
      'rollback v1',
      '--to-revisions tahub-api-stg-00003=100',
      '--to-revisions tahub-worker-stg-00003=100',
      'rollback v3',
    ]);
    assert.deepEqual(state(w), ['tahub-api-stg-00003', 'tahub-worker-stg-00003', 'v3']);
    assert.match(r.out, /rollback rehearsal passed/);
  });

  it('rolls forward by itself when the previous release does not answer', () => {
    const w = cloud({ breakOldRelease: true });
    const r = run(w, 'rollback.sh');
    assert.notEqual(r.code, 0, r.all);
    assert.match(r.all, /stopped half-way: rolling forward/);
    assert.deepEqual(state(w), ['tahub-api-stg-00003', 'tahub-worker-stg-00003', 'v3']);
    assert.doesNotMatch(r.out, /rollback rehearsal passed/);
  });
});

describe('restore-drill.sh', () => {
  function restoreWorld({ restored = '{"talents":2,"users":1}', file = 'dump\n' } = {}) {
    const w = world();
    w.stub(
      'aws',
      `
case "$*" in
  *list-objects-v2*) printf 'daily/2027-01-01.dump\\tdaily/2027-01-02.dump\\tdaily/2026-12-31.dump\\n' ;;
  *get-object*) echo dump >"\${@: -1}"; echo "\${@: -1}" >"$D/dumpfile"; echo '{}' ;;
esac`,
    );
    w.stub(
      'psql',
      `
echo "$PGDATABASE" >>"$D/databases"
case "$*" in
  *row-counts.sql*) echo '${restored}' ;;
  *" -f -"*)
    sql=$(cat); echo "$sql" >>"$D/sql"
    [[ $sql == *"FROM backup_runs"* ]] &&
      echo '{"sha256": "${createHash('sha256').update(file).digest('hex')}", "rows": {"users": 1, "talents": 2}}' ;;
esac
exit 0`,
    );
    w.stub('pg_restore', 'exit 0');
    return w;
  }
  const drops = (w) => w.argv().filter((l) => /DROP DATABASE IF EXISTS tahub_rehearsal/.test(l));
  const dump = (w) => readFileSync(join(w.dir, 'dumpfile'), 'utf8').trim();

  it('restores the newest daily dump beside the app database, compares counts and removes both', () => {
    const w = restoreWorld();
    const r = run(w, 'restore-drill.sh');
    assert.equal(r.code, 0, r.all);
    assert.ok(
      w.argv().some((l) => l.includes('--key daily/2027-01-02.dump')),
      r.all,
    );
    assert.ok(
      w.argv().some((l) => l.startsWith('pg_restore') && l.includes('--dbname=tahub_rehearsal')),
    );
    assert.equal(drops(w).length, 2, 'before creating it, and at the end');
    assert.equal(existsSync(dump(w)), false, 'the downloaded dump is removed');
    const sql = readFileSync(join(w.dir, 'sql'), 'utf8');
    assert.match(sql, /tahub_app/); // the rights of the migrations were applied again
    assert.match(
      r.out,
      /restore drill passed: daily\/2027-01-02\.dump restored and checked in \d+ s/,
    );
    // The app database is only read: backup_runs. Everything else runs in the throw-away one.
    for (const file of ['check-grants.sql', 'check-timezone.sql'])
      assert.ok(
        w.argv().some((l) => l.startsWith('psql') && l.endsWith(file)),
        file,
      );
    assert.deepEqual(
      [...new Set(readFileSync(join(w.dir, 'databases'), 'utf8').trim().split('\n'))].sort(),
      ['neondb', 'tahub_rehearsal'],
    );
  });

  it('fails on different counts and still drops the database and the dump', () => {
    const w = restoreWorld({ restored: '{"talents":1,"users":1}' });
    const r = run(w, 'restore-drill.sh');
    assert.notEqual(r.code, 0);
    assert.match(r.err, /restored counts differ/);
    assert.equal(drops(w).length, 2);
    assert.equal(existsSync(dump(w)), false);
  });

  it('does not restore a file that is not the one recorded', () => {
    const w = restoreWorld({ file: 'another file' });
    const r = run(w, 'restore-drill.sh');
    assert.notEqual(r.code, 0);
    assert.match(r.err, /checksum mismatch/);
    assert.deepEqual(
      w.argv().filter((l) => l.startsWith('pg_restore')),
      [],
    );
    assert.equal(existsSync(dump(w)), false);
  });

  it('lists the same migrations as the restore runbook', () => {
    const script = readFileSync(join(root, 'infra', 'rehearsal', 'restore-drill.sh'), 'utf8');
    const runbook = readFileSync(join(root, 'docs', 'runbooks', 'database-backup.md'), 'utf8');
    assert.equal(
      /^GRANTS=\((.*)\)$/m.exec(script)?.[1],
      /^\s*for m in ([\w ]+); do$/m.exec(runbook)?.[1],
    );
  });
});

describe('migration-dry-run.sh', () => {
  const column = (def, table = 'talents') => `column\t${table}\t${def}`;
  const BASE = [column('id uuid NOT NULL'), column('name text')];

  function dryRunWorld(expanded, { url = 'postgresql://o:pw@ep-branch.example.test/neondb' } = {}) {
    const w = world({ rehearsal_db_url: url });
    const shapes = [BASE, expanded, BASE];
    shapes.forEach((s, i) => writeFileSync(join(w.dir, `shape${i}`), `${s.join('\n')}\n`));
    w.stub(
      'psql',
      `
echo "$PGHOST" >>"$D/hosts"
case "$*" in
  *schema-shape.sql*) n=$(cat "$D/n" 2>/dev/null || echo 0); cat "$D/shape$n"; echo $((n + 1)) >"$D/n" ;;
  *row-counts.sql*) echo '{"talents":2}' ;;
esac`,
    );
    w.stub('pnpm', 'echo "$DATABASE_URL_UNPOOLED" >"$D/migrated"');
    return w;
  }

  it('passes an additive expand step and reports what the contract step takes away', () => {
    const w = dryRunWorld([
      ...BASE,
      column('note text'),
      column('score integer NOT NULL DEFAULT 0'),
    ]);
    const r = run(w, 'migration-dry-run.sh');
    assert.equal(r.code, 0, r.all);
    assert.match(r.out, /previous release can run on the expanded schema/);
    assert.match(r.out, /gone or changed: column\ttalents\tnote text/);
    assert.match(readFileSync(join(w.dir, 'migrated'), 'utf8'), /@ep-branch\./);
    assert.deepEqual(
      [...new Set(readFileSync(join(w.dir, 'hosts'), 'utf8').trim().split('\n'))],
      ['ep-branch.example.test'],
    );
  });

  for (const [what, expanded] of [
    ['a removed column', [BASE[0]]],
    ['a changed type', [BASE[0], column('name character varying(20)')]],
    ['a new required column', [...BASE, column('note text NOT NULL')]],
    ['a new constraint', [...BASE, 'constraint\ttalents\tc CHECK ((name IS NOT NULL))']],
    ['a new unique index', [...BASE, 'unique\ttalents\tCREATE UNIQUE INDEX u ON talents (name)']],
  ]) {
    it(`fails an expand step with ${what}`, () => {
      const r = run(dryRunWorld(expanded), 'migration-dry-run.sh');
      assert.notEqual(r.code, 0, r.all);
      assert.match(r.err, /expand step breaks the previous release/);
    });
  }

  it('allows a new table with its own constraints', () => {
    const r = run(
      dryRunWorld([
        ...BASE,
        column('id uuid NOT NULL', 'notes'),
        'constraint\tnotes\tnotes_pkey PRIMARY KEY (id)',
      ]),
      'migration-dry-run.sh',
    );
    assert.equal(r.code, 0, r.all);
  });

  it('refuses the staging database itself, before anything runs', () => {
    const w = dryRunWorld(BASE, { url: 'postgresql://other:pw@ep-stg.example.test/neondb' });
    const r = run(w, 'migration-dry-run.sh');
    assert.notEqual(r.code, 0);
    assert.match(r.err, /staging database itself/);
    assert.deepEqual(w.argv(), []);
  });
});

describe('neon-outage-drill.sh', () => {
  // The api answers 503 while the role's limit is 0.
  function outageWorld({ during = '503 DATABASE_UNAVAILABLE' } = {}) {
    const w = world();
    const [status, reason] = during.split(' ');
    writeFileSync(join(w.dir, 'limit'), '-1');
    w.stub(
      'psql',
      `
case "$*" in
  *"SELECT rolconnlimit"*) cat "$D/limit" ;;
  *" -f -"*)
    sql=$(cat); echo "$sql" >>"$D/sql"
    [[ $sql =~ "CONNECTION LIMIT "(-?[0-9]+) ]] && echo "\${BASH_REMATCH[1]}" >"$D/limit" ;;
esac
exit 0`,
    );
    w.stub(
      'curl',
      `
[[ "$*" == *"-K -"* ]] && cat >/dev/null
out=""; prev=""; for a in "$@"; do [[ $prev == -o ]] && out=$a; prev=$a; done
case "$*" in
  *sign-in-links*)
    if [[ $(cat "$D/limit") == 0 ]]; then echo '{"details":{"reason":"${reason}"}}' >"$out"; printf ${status}
    else echo '{}' >"$out"; printf 202; fi ;;
  */api/v1/health*) printf 200 ;;
esac`,
    );
    w.stub(
      'gcloud',
      `
case "$*" in
  *"auth print-identity-token"*) echo canary-identity-token ;;
  *"services describe"*) echo https://worker.example.test ;;
esac`,
    );
    w.stub('sleep', 'exit 0');
    // Every call is a minute later.
    w.stub(
      'date',
      `n=$(($(cat "$D/clock" 2>/dev/null || echo 0) + 1)); echo $n >"$D/clock"
[[ $* == *+%H%M ]] && printf '%04d\\n' $n || echo 2027-01-02T00:00:00Z`,
    );
    return w;
  }

  it('blocks the app role, sees 503 on three minutes, restores, then runs the recovery', () => {
    const w = outageWorld();
    const r = run(w, 'neon-outage-drill.sh', { DRILL_INTERVAL_SECONDS: '0' });
    assert.equal(r.code, 0, r.all);
    assert.equal(readFileSync(join(w.dir, 'limit'), 'utf8').trim(), '-1');
    const sql = readFileSync(join(w.dir, 'sql'), 'utf8');
    assert.match(
      sql,
      /CONNECTION LIMIT 0;[\s\S]*GRANT tahub_app TO CURRENT_USER WITH INHERIT TRUE;/,
    );
    assert.match(sql, /pg_terminate_backend[\s\S]*REVOKE tahub_app FROM CURRENT_USER;/);
    assert.equal(r.out.match(/sign-in link request: 503 DATABASE_UNAVAILABLE/g).length, 3);
    assert.deepEqual(
      w.argv().flatMap((l) => /run jobs execute (\S+)/.exec(l)?.[1] ?? []),
      ['tahub-ops-stg', 'tahub-ops-refresh-stg', 'tahub-backup-stg'],
    );
    assert.ok(w.argv().some((l) => l.includes('/internal/maintenance')));
    assert.ok(!w.argv().join('\n').includes('canary-identity-token'));
    assert.ok(!r.all.includes('canary-identity-token'));
  });

  it('puts the role back when the api does not answer as expected', () => {
    const w = outageWorld({ during: '500 INTERNAL' });
    const r = run(w, 'neon-outage-drill.sh', { DRILL_INTERVAL_SECONDS: '0', DRILL_ATTEMPTS: '2' });
    assert.notEqual(r.code, 0);
    assert.match(r.err, /no 503 DATABASE_UNAVAILABLE/);
    assert.equal(readFileSync(join(w.dir, 'limit'), 'utf8').trim(), '-1');
    assert.deepEqual(
      w.argv().filter((l) => l.includes('jobs execute')),
      [],
    );
  });
});
