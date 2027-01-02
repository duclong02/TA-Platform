// T-010, TC-148: compares what the cloud grants with infra/gcp/expected-rights.json (ADR-0012).
//   collect()   reads the live project with gcloud and probes the R2 tokens; returns a snapshot
//               that holds no secret value and no personal address
//   evaluate()  compares a snapshot (live, or recorded with --record) with the expected table
/* global fetch, AbortSignal */
import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { URL } from 'node:url';
import { EMPTY_SHA256, signRequest } from '../../apps/backend/src/storage/sigv4.ts';

const PUBLIC_MEMBERS = ['allUsers', 'allAuthenticatedUsers'];
const SECRET_READER_ROLES = ['roles/secretmanager.secretAccessor', 'roles/secretmanager.admin'];

const short = (name) => name.split('/').pop();

/**
 * One spelling per principal. The two humans become "deployer" and "cto-staging" (one person may be
 * both), every other person "user:***", our accounts "serviceAccount:tahub-x-env".
 */
export function normaliseMember(member, settings) {
  if (member === settings.DEPLOYER_MEMBER || member === 'deployer') return 'deployer';
  if (member === settings.CTO_STAGING_MEMBER || member === 'cto-staging') return 'cto-staging';
  if (/^(user|group):/.test(member)) return `${member.split(':')[0]}:***`;
  if (member.startsWith('principalSet://')) {
    const repo = `/attribute.repository/${settings.GITHUB_REPO}`;
    const pool = '/workloadIdentityPools/github';
    return member.endsWith(`${pool}${repo}`) ? 'principalSet:github-repository' : member;
  }
  return member.replace(`@${settings.PROJECT_ID}.iam.gserviceaccount.com`, '');
}

// --- collect -------------------------------------------------------------------------------------

/** Name, account, mounted secret files, arguments and variable NAMES of a service or job. */
function workload(resource) {
  const outer = resource.spec.template.spec;
  const spec = outer.template?.spec ?? outer; // a job nests one level deeper
  const container = spec.containers[0];
  const volumes = new Map((spec.volumes ?? []).map((v) => [v.name, v]));
  const files = [];
  for (const mount of container.volumeMounts ?? []) {
    const secret = volumes.get(mount.name)?.secret;
    for (const item of secret?.items ?? [])
      files.push({ secret: short(secret.secretName), path: `${mount.mountPath}/${item.path}` });
  }
  return {
    name: resource.metadata.name,
    serviceAccount: spec.serviceAccountName ?? '',
    files,
    args: container.args ?? [],
    env: (container.env ?? []).map((e) => e.name),
    secretEnv: (container.env ?? []).filter((e) => e.valueFrom?.secretKeyRef).map((e) => e.name),
  };
}

/** Key names, database user and which R2 token: never a value. */
function describeSecret(value) {
  let json;
  try {
    json = JSON.parse(value);
  } catch {
    return { plain: true };
  }
  if (typeof json !== 'object' || json === null) return { plain: true };
  let dbUser;
  try {
    if (json.databaseUrl) dbUser = new URL(json.databaseUrl).username;
  } catch {
    dbUser = '(not a URL)';
  }
  const fingerprint = (id) => createHash('sha256').update(id).digest('hex').slice(0, 12);
  return {
    keys: Object.keys(json).sort(),
    dbUser,
    r2Tokens: ['r2AccessKeyId', 'opsR2AccessKeyId']
      .filter((k) => json[k])
      .map((k) => fingerprint(json[k])),
  };
}

/** What one R2 token may do on one bucket. Nothing is written: the deleted key never existed. */
async function probeBucket(credentials, accountId, bucket, fetchImpl) {
  const base = `https://${accountId}.r2.cloudflarestorage.com/${bucket}`;
  const call = async (method, suffix) => {
    const url = new URL(`${base}${suffix}`);
    const headers = signRequest({
      method,
      url,
      credentials,
      now: new Date(),
      payloadHash: EMPTY_SHA256,
      region: 'auto',
      service: 's3',
    });
    delete headers.host;
    const res = await fetchImpl(url, { method, headers, signal: AbortSignal.timeout(20_000) });
    const body = await res.text();
    const allowed = res.ok || (res.status === 404 && body.includes('NoSuchLifecycle'));
    if (!allowed && res.status !== 401 && res.status !== 403)
      throw new Error(`R2 ${method} on ${bucket} answered ${res.status}`);
    return allowed;
  };
  return {
    read: await call('GET', '?list-type=2&max-keys=1'),
    write: await call('DELETE', `/iam-check-absent-${randomUUID()}`),
    admin: await call('GET', '?lifecycle'), // bucket settings: no runtime token may see them
  };
}

/**
 * @param settings the values of infra/env/<env>.env
 * @param run      (args) => Promise<string>, `gcloud <args>`; rejects on failure
 * @param fetchImpl fetch, for the R2 probes
 */
export async function collect({ settings, run, fetchImpl = fetch }) {
  const { PROJECT_ID, REGION, BILLING_ACCOUNT } = settings;
  const gc = async (...args) =>
    JSON.parse((await run([...args, '--project', PROJECT_ID, '--format', 'json'])) || 'null');
  const policy = async (...args) =>
    ((await gc(...args)).bindings ?? []).map((b) => ({
      role: b.role,
      members: b.members.map((m) => normaliseMember(m, settings)),
    }));
  const each = async (names, read) => {
    const out = {};
    for (const n of names) out[n] = await read(n);
    return out;
  };
  const region = ['--region', REGION];
  const location = ['--location', REGION];

  const snapshot = {
    projectPolicy: await policy('projects', 'get-iam-policy', PROJECT_ID),
    billingPolicy: await policy('billing', 'accounts', 'get-iam-policy', BILLING_ACCOUNT),
  };

  const accounts = (await gc('iam', 'service-accounts', 'list'))
    .map((a) => a.email)
    .filter((e) => e.startsWith('tahub-'));
  snapshot.accountPolicies = await each(
    accounts.map((e) => e.split('@')[0]),
    (name) =>
      policy(
        'iam',
        'service-accounts',
        'get-iam-policy',
        accounts.find((e) => e.startsWith(`${name}@`)),
      ),
  );
  snapshot.userKeys = await each(Object.keys(snapshot.accountPolicies), async (name) => {
    const email = accounts.find((e) => e.startsWith(`${name}@`));
    return (
      await gc(
        'iam',
        'service-accounts',
        'keys',
        'list',
        '--iam-account',
        email,
        '--managed-by',
        'user',
      )
    ).length;
  });

  const secrets = (await gc('secrets', 'list')).map((s) => short(s.name));
  snapshot.secretPolicies = await each(secrets, (s) => policy('secrets', 'get-iam-policy', s));
  snapshot.secretVersions = await each(secrets, async (s) =>
    (await gc('secrets', 'versions', 'list', s))
      .filter((v) => v.state !== 'DESTROYED')
      .map((v) => v.state),
  );

  const services = await gc('run', 'services', 'list', ...region);
  const jobs = await gc('run', 'jobs', 'list', ...region);
  snapshot.services = services.map(workload);
  snapshot.jobs = jobs.map(workload);
  snapshot.servicePolicies = await each(
    snapshot.services.map((s) => s.name),
    (s) => policy('run', 'services', 'get-iam-policy', s, ...region),
  );
  snapshot.jobPolicies = await each(
    snapshot.jobs.map((j) => j.name),
    (j) => policy('run', 'jobs', 'get-iam-policy', j, ...region),
  );

  const queues = (await gc('tasks', 'queues', 'list', ...location)).map((q) => short(q.name));
  snapshot.queuePolicies = await each(queues, (q) =>
    policy('tasks', 'queues', 'get-iam-policy', q, ...location),
  );
  const repositories = (await gc('artifacts', 'repositories', 'list', ...location)).map((r) =>
    short(r.name),
  );
  snapshot.repositoryPolicies = await each(repositories, (r) =>
    policy('artifacts', 'repositories', 'get-iam-policy', r, ...location),
  );

  snapshot.wifProviders = (
    await gc(
      'iam',
      'workload-identity-pools',
      'providers',
      'list',
      '--workload-identity-pool',
      'github',
      '--location',
      'global',
    )
  ).map((p) => ({
    name: short(p.name),
    condition: p.attributeCondition ?? '',
    issuer: p.oidc?.issuerUri ?? '',
    disabled: p.disabled === true,
  }));

  snapshot.schedulerJobs = (await gc('scheduler', 'jobs', 'list', ...location)).map((j) => {
    const t = j.httpTarget ?? {};
    const token = t.oauthToken ?? t.oidcToken ?? {};
    return {
      name: short(j.name),
      uri: t.uri ?? '',
      identity: normaliseMember(`serviceAccount:${token.serviceAccountEmail ?? ''}`, settings),
      overrides: Buffer.from(t.body ?? '', 'base64')
        .toString('utf8')
        .includes('overrides'),
    };
  });

  // Secret contents are read for their key names, and their R2 tokens are tried; values stay here.
  snapshot.secretContents = {};
  snapshot.r2 = {};
  for (const runtime of ['api', 'worker', 'ops', 'backup', 'smoke']) {
    const name = `tahub-${runtime}-${settings.ENV_NAME}`;
    if (!secrets.includes(name)) continue;
    const value = await run([
      'secrets',
      'versions',
      'access',
      'latest',
      '--secret',
      name,
      '--project',
      PROJECT_ID,
    ]);
    snapshot.secretContents[name] = describeSecret(value);
    if (snapshot.secretContents[name].plain) continue;
    const json = JSON.parse(value);
    const tokens = [[runtime, json.r2AccessKeyId, json.r2SecretAccessKey]];
    if (runtime === 'backup')
      tokens.push(['backup (ops reader)', json.opsR2AccessKeyId, json.opsR2SecretAccessKey]);
    for (const [token, accessKeyId, secretAccessKey] of tokens) {
      if (!accessKeyId || !secretAccessKey) continue;
      snapshot.r2[token] = {};
      for (const [alias, bucket] of Object.entries(buckets(settings)))
        snapshot.r2[token][alias] = await probeBucket(
          { accessKeyId, secretAccessKey },
          settings.CF_ACCOUNT_ID,
          bucket,
          fetchImpl,
        );
    }
  }
  return snapshot;
}

const buckets = (s) => ({ cv: s.R2_BUCKET_CV, backups: s.R2_BUCKET_BACKUPS, ops: s.R2_BUCKET_OPS });

// --- evaluate ------------------------------------------------------------------------------------

/** Every binding that matters, as "member|resource|role". */
function actualGrants(snapshot, settings) {
  const env = settings.ENV_NAME;
  const ours = (member) =>
    /^serviceAccount:tahub-[a-z]+-/.test(member) ||
    PUBLIC_MEMBERS.includes(member) ||
    member.startsWith('principal');
  const grants = new Set();
  const add = (resource, bindings, keep = () => true) => {
    for (const { role, members } of bindings ?? [])
      for (const m of members)
        if (keep(m, role)) grants.add(`${normaliseMember(m, settings)}|${resource}|${role}`);
  };
  // Project and billing bindings of Google's own agents and of people who run the project are not
  // ours to judge, except a project-wide right to read secrets.
  add('project', snapshot.projectPolicy, (m, role) => {
    if (ours(m)) return true;
    return SECRET_READER_ROLES.includes(role) && !['deployer', 'cto-staging'].includes(m);
  });
  add('billing', snapshot.billingPolicy, ours);
  // On our own resources every principal counts.
  const each = (prefix, policies, mine = () => true) => {
    for (const [name, bindings] of Object.entries(policies ?? {}))
      add(`${prefix}:${name}`, bindings, mine(name) ? undefined : ours);
  };
  const forThisEnv = (name) => name.startsWith('tahub-') && name.endsWith(`-${env}`);
  each('secret', snapshot.secretPolicies, forThisEnv);
  each('service', snapshot.servicePolicies, forThisEnv);
  each('job', snapshot.jobPolicies, forThisEnv);
  each('account', snapshot.accountPolicies, forThisEnv);
  each('queue', snapshot.queuePolicies, (name) => name === 'parse-cv');
  each('repository', snapshot.repositoryPolicies, (name) => name === 'tahub');
  return grants;
}

const sameList = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** @returns {{ findings: string[], table: string[] }} no findings = the project matches the ADR */
export function evaluate(expectedFile, snapshot, settings) {
  const env = settings.ENV_NAME;
  const expected = JSON.parse(JSON.stringify(expectedFile).replaceAll('{env}', env));
  const inEnv = (entry) => !entry.only || entry.only === env;
  const findings = [];
  const table = [];
  const account = (runtime) =>
    `tahub-${runtime}-${env}@${settings.PROJECT_ID}.iam.gserviceaccount.com`;

  // 1. Rights: exactly the expected ones.
  const actual = actualGrants(snapshot, settings);
  const wanted = new Set();
  for (const [label, identity] of Object.entries(expected.identities)) {
    if (!inEnv(identity)) continue;
    const member = normaliseMember(identity.member, {
      ...settings,
      // one person may be both
      CTO_STAGING_MEMBER: settings.CTO_STAGING_MEMBER || 'cto-staging',
    });
    const as =
      member === 'cto-staging' && settings.CTO_STAGING_MEMBER === settings.DEPLOYER_MEMBER
        ? 'deployer'
        : member;
    table.push(label);
    for (const [resource, role] of identity.grants) {
      const key = `${as}|${resource}|${role}`;
      wanted.add(key);
      table.push(`  ${actual.has(key) ? 'ok     ' : 'MISSING'} ${role} on ${resource}`);
      if (!actual.has(key)) findings.push(`MISSING right: ${label} lacks ${role} on ${resource}`);
    }
  }
  for (const key of actual) {
    if (wanted.has(key)) continue;
    const [member, resource, role] = key.split('|');
    findings.push(
      `EXTRA right: ${member.replace('serviceAccount:', '')} has ${role} on ${resource}`,
    );
  }

  // TC-148 (f): judged on its own, so that widening the table above cannot grant it unnoticed.
  const { roles, exceptions } = expected.overrides;
  const excepted = new Set(
    exceptions.flatMap((e) => e.on.map((resource) => `${e.member}|${resource}|${e.role}`)),
  );
  for (const key of actual) {
    const [member, resource, role] = key.split('|');
    if (!(resource === 'project' || resource.startsWith('job:')) || !roles.includes(role)) continue;
    if (member === 'cto-staging' || member === 'deployer') continue; // people, not accounts
    const who = member.replace('serviceAccount:', '');
    if (excepted.has(key)) table.push(`  exception  ${who} may override ${resource} (${role})`);
    else findings.push(`OVERRIDES: ${who} may start ${resource} with overrides (${role})`);
  }

  // 2. One secret per runtime: one version, exact key names, the runtime's database role.
  for (const [name, want] of Object.entries(expected.secrets)) {
    const versions = snapshot.secretVersions?.[name];
    const have = snapshot.secretContents?.[name];
    if (!versions || !have) {
      findings.push(`MISSING secret: ${name}`);
      continue;
    }
    if (versions.length !== 1 || versions[0] !== 'ENABLED')
      findings.push(`secret ${name}: ${versions.length} versions not destroyed (want 1, enabled)`);
    if (want.plain) {
      if (!have.plain) findings.push(`secret ${name}: expected one plain value`);
      continue;
    }
    const keys = have.keys ?? [];
    for (const k of want.keys)
      if (!keys.includes(k)) findings.push(`secret ${name}: MISSING key ${k}`);
    for (const k of keys)
      if (!want.keys.includes(k) && !(want.later ?? []).includes(k))
        findings.push(`secret ${name}: EXTRA key ${k}`);
    for (const k of want.later ?? [])
      if (!keys.includes(k)) table.push(`  pending key ${k} of ${name} (T-068 / T-070)`);
    if (have.dbUser !== want.dbUser)
      findings.push(`secret ${name}: databaseUrl must use the role ${want.dbUser}`);
  }
  const owners = new Map();
  for (const [name, content] of Object.entries(snapshot.secretContents ?? {}))
    for (const token of content.r2Tokens ?? []) {
      if (owners.has(token))
        findings.push(`R2 token shared by ${owners.get(token)} and ${name}: one token per runtime`);
      owners.set(token, name);
    }

  // 3. Workloads run as their runtime account with their own secret, mounted as a file.
  const workloads = (kind, wantedKind, haveList) => {
    const have = new Map((haveList ?? []).map((w) => [w.name, w]));
    for (const [name, want] of Object.entries(wantedKind)) {
      if (!inEnv(want)) continue;
      const w = have.get(name);
      if (!w) {
        findings.push(`MISSING ${kind}: ${name}`);
        continue;
      }
      if (w.serviceAccount !== account(want.runtime))
        findings.push(`${kind} ${name}: runs as another account than tahub-${want.runtime}-${env}`);
      const files = w.files.map((f) => `${f.secret} ${f.path}`);
      if (!sameList(files, [`tahub-${want.runtime}-${env} /secrets/${want.runtime}.json`]))
        findings.push(`${kind} ${name}: must mount exactly its own secret as a file`);
      for (const variable of w.secretEnv)
        findings.push(`${kind} ${name}: secret in environment variable ${variable}`);
      if (want.args && !sameList(w.args, want.args))
        findings.push(`${kind} ${name}: arguments must be ${want.args.join(' ')}`);
    }
    for (const name of have.keys())
      if (name.startsWith('tahub-') && name.endsWith(`-${env}`) && !(name in wantedKind))
        findings.push(`EXTRA ${kind}: ${name}`);
  };
  workloads('service', expected.services, snapshot.services);
  workloads('job', expected.jobs, snapshot.jobs);

  // 4. Scheduler: four jobs, one identity, fixed targets, no overrides.
  const schedules = new Map((snapshot.schedulerJobs ?? []).map((j) => [j.name, j]));
  for (const [name, target] of Object.entries(expected.scheduler)) {
    const job = schedules.get(name);
    if (!job) findings.push(`MISSING Scheduler job: ${name}`);
    else {
      if (job.identity !== `serviceAccount:tahub-scheduler-${env}`)
        findings.push(`Scheduler job ${name}: must use tahub-scheduler-${env}`);
      if (!job.uri.endsWith(target)) findings.push(`Scheduler job ${name}: wrong target`);
      if (job.overrides) findings.push(`Scheduler job ${name}: request body sets overrides`);
    }
  }
  for (const name of schedules.keys())
    if (name.endsWith(`-${env}`) && !(name in expected.scheduler))
      findings.push(`EXTRA Scheduler job: ${name}`);

  // 5. Federation (ADR-0017, CTO #58): exactly this repository and the environment's required
  // claims, and no JSON keys anywhere.
  const condition = Object.entries({
    repository: settings.GITHUB_REPO,
    ...expected.federation[env],
  })
    .map(([claim, value]) => `assertion.${claim}=='${value}'`)
    .join(' && ');
  const providers = snapshot.wifProviders ?? [];
  if (providers.length !== 1)
    findings.push(`workload identity pool: ${providers.length} providers (want 1)`);
  for (const p of providers) {
    if (p.condition !== condition)
      findings.push(`provider ${p.name}: the condition is not "${condition}"`);
    if (p.issuer !== 'https://token.actions.githubusercontent.com')
      findings.push(`provider ${p.name}: unexpected issuer`);
  }
  for (const [name, count] of Object.entries(snapshot.userKeys ?? {}))
    if (count > 0) findings.push(`${name}: ${count} downloaded JSON key(s) exist`);

  // 6. R2 tokens, as tried against every bucket.
  for (const [token, per] of Object.entries(expected.r2)) {
    const have = snapshot.r2?.[token];
    if (!have) {
      findings.push(`R2 token of ${token}: not probed (missing from its secret)`);
      continue;
    }
    table.push(`R2 token of ${token}`);
    for (const [alias, level] of Object.entries(per)) {
      const p = have[alias] ?? {};
      const got =
        (p.admin ? 'admin+' : '') +
        (p.read && p.write ? 'read+write' : p.read ? 'read' : p.write ? 'write' : 'none');
      table.push(`  ${got === level ? 'ok     ' : 'WRONG  '} ${got} on ${alias} (want ${level})`);
      if (got !== level)
        findings.push(`R2 token of ${token}: ${got} on the ${alias} bucket, want ${level}`);
    }
  }
  return { findings, table };
}
