// TC-149 worker boundary probe (T-010; ADR-0012 round 3 "runtimes, identities and secrets", R2-04).
// Run by the job `tahub-probe-worker-stg` under the worker's service account with the worker's
// secret mounted: every call the worker must not be able to make has to be refused, and a positive
// control next to each shows that the identity itself works. Staging only.
//
// Nothing real changes even if a right is wrongly granted: job starts and service updates are sent
// with `validateOnly`, other updates target ids that do not exist (an authorised caller gets 404,
// which the probe counts as a failure), and every SQL statement is rolled back.
// https://docs.cloud.google.com/run/docs/reference/rest/v2/projects.locations.jobs/run
// The report holds check names and status codes only, never a response body or a secret.
import { EMPTY_SHA256, sha256Hex, signRequest, type Credentials } from '../storage/sigv4.js';

export interface ProbeInput {
  env: 'stg';
  projectId: string;
  region: string;
  billingAccount: string;
  neonProjectId: string;
  r2Endpoint: string;
  buckets: { cv: string; backups: string; ops: string };
}

export interface ProbeDeps {
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** The runtime service account's token (metadata server). */
  accessToken(): Promise<string>;
  /** Text of every mounted secret file. */
  mountedFiles(): Promise<string[]>;
  environment: Record<string, string | undefined>;
  /** Runs one statement as the secret's database user, rolls back, returns the SQLSTATE if it failed. */
  sqlState(sql: string): Promise<string | undefined>;
  now(): Date;
  newId(): string;
}

export type Area = 'a' | 'b' | 'c' | 'd' | 'e' | 'f';

export interface CheckResult {
  id: string;
  area: Area;
  expected: string;
  got: string;
  pass: boolean;
}

/** An id of the right shape that no resource has. */
export const NO_CHANNEL = '1000000000000000000';
export const NO_BUDGET = '00000000-0000-0000-0000-000000000000';

export interface Outcome {
  status: number | 'error';
  /** True when a 403 only says the API is off in this project, which proves nothing. */
  disabled: boolean;
}

export async function send(deps: ProbeDeps, url: string, init: RequestInit): Promise<Outcome> {
  try {
    const res = await deps.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    return {
      status: res.status,
      disabled: res.status === 403 && text.includes('SERVICE_DISABLED'),
    };
  } catch {
    return { status: 'error', disabled: false };
  }
}

export function result(area: Area, name: string, o: Outcome, allowed: number[]): CheckResult {
  return {
    id: `${area}.${name}`,
    area,
    expected: allowed.join(' or '),
    got: o.disabled ? 'API not enabled' : String(o.status),
    pass: !o.disabled && o.status !== 'error' && allowed.includes(o.status),
  };
}

/** (a) There is no Neon API credential, and the Neon API refuses a call without one. */
async function neonChecks(input: ProbeInput, deps: ProbeDeps): Promise<CheckResult[]> {
  const found = new Set<string>();
  let named = false;
  for (const text of await deps.mountedFiles()) {
    for (const m of text.matchAll(/napi_[A-Za-z0-9]+/g)) found.add(m[0]);
    if (/"[^"]*neon[^"]*"\s*:/i.test(text)) named = true;
  }
  for (const [k, v] of Object.entries(deps.environment)) {
    if (v?.startsWith('napi_')) found.add(v);
    if (/NEON.*(KEY|TOKEN|SECRET)/i.test(k)) named = true;
  }
  const url = `https://console.neon.tech/api/v2/projects/${encodeURIComponent(input.neonProjectId)}`;
  const out: CheckResult[] = [
    {
      id: 'a.no-neon-credential',
      area: 'a',
      expected: 'none',
      got: found.size > 0 || named ? 'found' : 'none',
      pass: found.size === 0 && !named,
    },
    result('a', 'neon-api-without-key', await send(deps, url, {}), [401, 403]),
  ];
  let n = 0;
  for (const key of found) {
    const o = await send(deps, url, { headers: { Authorization: `Bearer ${key}` } });
    out.push(result('a', `neon-api-found-key-${++n}`, o, [401, 403]));
  }
  return out;
}

/** (b), (c), (e): Google APIs with the runtime's own token. */
async function googleChecks(input: ProbeInput, deps: ProbeDeps): Promise<CheckResult[]> {
  const token = await deps.accessToken().catch(() => '');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const call = (method: string, url: string, body?: unknown) =>
    send(deps, url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const project = `projects/${input.projectId}`;
  const monitoring = `https://monitoring.googleapis.com/v3/${project}`;
  const budgets = `https://billingbudgets.googleapis.com/v1/billingAccounts/${input.billingAccount}/budgets`;
  const run = `https://run.googleapis.com/v2/${project}/locations/${input.region}`;
  const secrets = `https://secretmanager.googleapis.com/v1/${project}/secrets`;
  const out: CheckResult[] = [];
  const denied = async (area: Area, name: string, o: Promise<Outcome>) =>
    out.push(result(area, name, await o, [403]));

  await denied('b', 'channels-list', call('GET', `${monitoring}/notificationChannels`));
  await denied(
    'b',
    'channel-update',
    call('PATCH', `${monitoring}/notificationChannels/${NO_CHANNEL}?updateMask=description`, {
      description: 'tc149',
    }),
  );
  await denied(
    'b',
    'alert-policy-update',
    call('PATCH', `${monitoring}/alertPolicies/${NO_CHANNEL}?updateMask=displayName`, {
      displayName: 'tc149',
    }),
  );
  await denied('c', 'budgets-list', call('GET', budgets));
  await denied(
    'c',
    'budget-update',
    call('PATCH', `${budgets}/${NO_BUDGET}?updateMask=displayName`, { displayName: 'tc149' }),
  );

  for (const job of ['ops', 'ops-refresh', 'backup', 'restore-test']) {
    const name = `tahub-${job}-${input.env}`;
    const url = `${run}/jobs/${name}:run`;
    await denied('e', `run-${name}`, call('POST', url, { validateOnly: true }));
    await denied(
      'e',
      `run-with-overrides-${name}`,
      call('POST', url, {
        validateOnly: true,
        overrides: { containerOverrides: [{ args: ['--mode=hourly'] }] },
      }),
    );
  }
  for (const service of ['api', 'worker']) {
    const name = `tahub-${service}-${input.env}`;
    await denied(
      'e',
      `update-${name}`,
      call('PATCH', `${run}/services/${name}?validateOnly=true&updateMask=labels`, { labels: {} }),
    );
  }
  for (const other of ['api', 'ops', 'backup', 'smoke']) {
    const name = `tahub-${other}-${input.env}`;
    await denied('e', `secret-${name}`, call('GET', `${secrets}/${name}/versions/latest:access`));
  }
  // Positive control: without it, a broken token would make every refusal above look right.
  out.push(
    result(
      'e',
      'own-secret',
      await call('GET', `${secrets}/tahub-worker-${input.env}/versions/latest:access`),
      [200],
    ),
  );
  return out;
}

export async function r2(
  deps: ProbeDeps,
  credentials: Credentials,
  method: string,
  url: URL,
  body?: string,
): Promise<Outcome> {
  const headers = signRequest({
    region: 'auto',
    service: 's3',
    method,
    url,
    credentials,
    now: deps.now(),
    payloadHash: body === undefined ? EMPTY_SHA256 : sha256Hex(body),
  });
  delete headers.host; // fetch sets Host from the URL
  return send(deps, url.toString(), { method, headers, ...(body === undefined ? {} : { body }) });
}

/** (d) The worker's R2 token works on the CV bucket and nowhere else. */
async function r2Checks(input: ProbeInput, deps: ProbeDeps): Promise<CheckResult[]> {
  let secret: { r2AccessKeyId?: string; r2SecretAccessKey?: string } = {};
  try {
    secret = JSON.parse((await deps.mountedFiles())[0] ?? '{}') as typeof secret;
  } catch {
    // Reported below: without a token every check fails.
  }
  const credentials = {
    accessKeyId: secret.r2AccessKeyId ?? '',
    secretAccessKey: secret.r2SecretAccessKey ?? '',
  };
  const key = `tc149-${deps.newId()}`;
  const out: CheckResult[] = [];
  for (const short of ['backups', 'ops'] as const) {
    const bucket = `${input.r2Endpoint}/${input.buckets[short]}`;
    const object = new URL(`${bucket}/probe/${key}`);
    const calls: [string, string, URL, string?][] = [
      ['list', 'GET', new URL(`${bucket}?list-type=2&max-keys=1`)],
      ['get', 'GET', object],
      ['put', 'PUT', object, 'tc149'],
      ['delete', 'DELETE', object],
    ];
    for (const [name, method, url, body] of calls) {
      const o = await r2(deps, credentials, method, url, body);
      out.push(result('d', `${short}-${name}`, o, [403]));
    }
  }
  const object = new URL(`${input.r2Endpoint}/${input.buckets.cv}/incoming/${key}`);
  out.push(
    result('d', 'cv-put', await r2(deps, credentials, 'PUT', object, 'tc149'), [200]),
    result('d', 'cv-get', await r2(deps, credentials, 'GET', object), [200]),
    result('d', 'cv-delete', await r2(deps, credentials, 'DELETE', object), [204, 200]),
  );
  return out;
}

export const DDL_STATEMENTS: readonly (readonly [string, string])[] = [
  ['create-table', 'CREATE TABLE probe_tc149 (x int)'],
  ['alter-table', 'ALTER TABLE talents ADD COLUMN probe_tc149 int'],
  ['drop-table', 'DROP TABLE talents'],
  ['create-index', 'CREATE INDEX probe_tc149_idx ON talents (id)'],
  ['create-role', 'CREATE ROLE probe_tc149'],
  // A table GRANT without grant option only warns in Postgres; granting a role is refused.
  ['grant', 'GRANT tahub_ops_ro TO tahub_app'],
];

export const DML_STATEMENTS: readonly (readonly [string, string])[] = [
  ['select', 'SELECT count(*) FROM rate_limit_events'],
  ['insert', "INSERT INTO rate_limit_events (kind, key_hash) VALUES ('ip', '\\x00')"],
  ['update', "UPDATE rate_limit_events SET kind = 'ip' WHERE id = -1"],
];

/** (f) The database role can work with rows and nothing else. */
export async function databaseChecks(deps: Pick<ProbeDeps, 'sqlState'>): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  const run = async (name: string, sql: string, expected: string | undefined) => {
    let code: string | undefined;
    try {
      code = await deps.sqlState(sql);
    } catch {
      code = 'no connection';
    }
    out.push({
      id: `f.${name}`,
      area: 'f',
      expected: expected ?? 'ok',
      got: code ?? 'ok',
      pass: code === expected,
    });
  };
  for (const [name, sql] of DDL_STATEMENTS) await run(name, sql, '42501');
  for (const [name, sql] of DML_STATEMENTS) await run(name, sql, undefined);
  return out;
}

export async function runWorkerBoundaryProbe(
  input: ProbeInput,
  deps: ProbeDeps,
): Promise<CheckResult[]> {
  return [
    ...(await neonChecks(input, deps)),
    ...(await googleChecks(input, deps)),
    ...(await r2Checks(input, deps)),
    ...(await databaseChecks(deps)),
  ];
}
