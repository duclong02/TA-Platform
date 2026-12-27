// TC-150 ops boundary probe (T-070; ADR-0012 round 3 "runtimes, identities and secrets"). Run by
// the job `tahub-probe-ops-stg` under the `ops` service account with the `ops` secret mounted: what
// the ops jobs need works, and everything next to it is refused. Staging only.
//
// Nothing real changes even if a right is wrongly granted: the only accepted writes repeat what is
// already there (a slot's own address, an unused slot left off) or are a probe object in the ops
// bucket that is removed again; other updates target ids that do not exist, job starts and service
// updates are `validateOnly`, and every SQL statement is rolled back.
// Not here: TC-150 (a)'s disposable Neon project (the CTO's staging identity with the T-068 probe
// key) and (g), (h), which need the api's and the scheduler's identities.
import {
  NO_BUDGET,
  NO_CHANNEL,
  r2,
  result,
  send,
  type Area,
  type CheckResult,
  type Outcome,
  type ProbeDeps,
  type ProbeInput,
} from './worker-boundary.js';

interface OpsSecret {
  r2AccessKeyId?: string;
  r2SecretAccessKey?: string;
  neonApiKey?: string;
}

async function secretOf(deps: ProbeDeps): Promise<OpsSecret> {
  try {
    return JSON.parse((await deps.mountedFiles())[0] ?? '{}') as OpsSecret;
  } catch {
    return {}; // every check that needs it then fails
  }
}

/** (a) The project-scoped key reads its project and nothing of the organisation. */
async function neonChecks(input: ProbeInput, deps: ProbeDeps): Promise<CheckResult[]> {
  const { neonApiKey } = await secretOf(deps);
  const api = 'https://console.neon.tech/api/v2';
  const headers = neonApiKey ? { Authorization: `Bearer ${neonApiKey}` } : undefined;
  let figures = false;
  if (headers) {
    try {
      const res = await deps.fetch(`${api}/projects/${encodeURIComponent(input.neonProjectId)}`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await res.json()) as { project?: Record<string, unknown> };
      figures =
        res.status === 200 &&
        typeof body.project?.data_transfer_bytes === 'number' &&
        typeof body.project?.compute_time_seconds === 'number';
    } catch {
      // reported as a failed check
    }
  }
  const out: CheckResult[] = [
    {
      id: 'a.neon-project',
      area: 'a',
      expected: 'egress and compute figures',
      got: figures ? 'egress and compute figures' : headers ? 'no figures' : 'no key',
      pass: figures,
    },
  ];
  // A personal or organisation key would be allowed these; a project-scoped one is not
  // ("cannot perform organization-related actions", https://neon.com/docs/manage/api-keys).
  for (const [name, path] of [
    ['neon-no-organizations', 'users/me/organizations'],
    ['neon-no-project-list', 'projects?limit=1'],
  ] as const) {
    const o = await send(deps, `${api}/${path}`, { method: 'GET', ...(headers && { headers }) });
    out.push(result('a', name, o, [401, 403, 404]));
  }
  return out;
}

interface Slot {
  name: string;
  displayName?: string;
  labels?: Record<string, string>;
  enabled?: boolean;
}

/** (b) channels, (c) budget and billing, (f) other runtimes. */
async function googleChecks(input: ProbeInput, deps: ProbeDeps): Promise<CheckResult[]> {
  const token = await deps.accessToken().catch(() => '');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const call = (method: string, url: string, body?: unknown): Promise<Outcome> =>
    send(deps, url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const project = `projects/${input.projectId}`;
  const monitoring = 'https://monitoring.googleapis.com/v3';
  const billing = `billingAccounts/${input.billingAccount}`;
  const budgets = `https://billingbudgets.googleapis.com/v1/${billing}/budgets`;
  const run = `https://run.googleapis.com/v2/${project}/locations/${input.region}`;
  const secrets = `https://secretmanager.googleapis.com/v1/${project}/secrets`;
  const out: CheckResult[] = [];
  const denied = async (area: Area, name: string, o: Promise<Outcome>) =>
    out.push(result(area, name, await o, [403]));

  // (b) Positive control first: rewrite what a slot already holds, preferably an unused one.
  let slots: Slot[] = [];
  try {
    const res = await deps.fetch(`${monitoring}/${project}/notificationChannels?pageSize=1000`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json()) as { notificationChannels?: Slot[] };
    slots = (body.notificationChannels ?? []).filter((c) =>
      /^tahub-admin-(0[1-9]|10)$/.test(c.displayName ?? ''),
    );
  } catch {
    // no slot: the check below fails
  }
  const slot = slots.find((c) => c.enabled === false) ?? slots.at(-1);
  let update: Outcome = { status: 'error', disabled: false };
  if (slot) {
    const patch = (mask: string, change: object) =>
      call('PATCH', `${monitoring}/${slot.name}?updateMask=${mask}`, change);
    const off = slot.enabled === false ? await patch('enabled', { enabled: false }) : undefined;
    const email = await patch('labels', { labels: slot.labels ?? {} });
    update = off && off.status !== 200 ? off : email;
  }
  out.push(result('b', 'channel-update', update, [200]));
  await denied(
    'b',
    'alert-policy-update',
    call('PATCH', `${monitoring}/${project}/alertPolicies/${NO_CHANNEL}?updateMask=displayName`, {
      displayName: 'tc150',
    }),
  );

  await denied('c', 'budgets-list', call('GET', budgets));
  await denied(
    'c',
    'budget-update',
    call('PATCH', `${budgets}/${NO_BUDGET}?updateMask=displayName`, { displayName: 'tc150' }),
  );
  await denied(
    'c',
    'billing-iam',
    call('GET', `https://cloudbilling.googleapis.com/v1/${billing}:getIamPolicy`),
  );

  for (const job of ['backup', 'restore-test', 'ops', 'ops-refresh']) {
    const name = `tahub-${job}-${input.env}`;
    const url = `${run}/jobs/${name}:run`;
    // The ops jobs are started by the Scheduler and the api; no account may override any job.
    if (!job.startsWith('ops'))
      await denied('f', `run-${name}`, call('POST', url, { validateOnly: true }));
    await denied(
      'f',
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
      'f',
      `update-${name}`,
      call('PATCH', `${run}/services/${name}?validateOnly=true&updateMask=labels`, { labels: {} }),
    );
  }
  for (const other of ['api', 'worker', 'backup']) {
    const name = `tahub-${other}-${input.env}`;
    await denied('f', `secret-${name}`, call('GET', `${secrets}/${name}/versions/latest:access`));
  }
  // Positive control: without it, a broken token would make every refusal above look right.
  const own = await call('GET', `${secrets}/tahub-ops-${input.env}/versions/latest:access`);
  out.push(result('f', 'own-secret', own, [200]));
  return out;
}

/** (d) The ops R2 token works on the ops bucket and nowhere else. */
async function r2Checks(input: ProbeInput, deps: ProbeDeps): Promise<CheckResult[]> {
  const secret = await secretOf(deps);
  const credentials = {
    accessKeyId: secret.r2AccessKeyId ?? '',
    secretAccessKey: secret.r2SecretAccessKey ?? '',
  };
  const key = `tc150-${deps.newId()}`;
  const out: CheckResult[] = [];
  for (const short of ['cv', 'backups', 'ops'] as const) {
    const own = short === 'ops';
    const bucket = `${input.r2Endpoint}/${input.buckets[short]}`;
    const object = new URL(`${bucket}/${own ? 'ops' : 'probe'}/${key}`);
    const list = ['list', 'GET', new URL(`${bucket}?list-type=2&max-keys=1`), [200]] as const;
    const get = ['get', 'GET', object, [200]] as const;
    const put = ['put', 'PUT', object, [200], 'tc150'] as const;
    const remove = ['delete', 'DELETE', object, [204, 200]] as const;
    // The probe object exists only where writing is allowed, so there it is written before read.
    for (const [name, method, url, allowed, body] of own
      ? [list, put, get, remove]
      : [list, get, put, remove]) {
      const o = await r2(deps, credentials, method, url, body);
      out.push(result('d', `${short}-${name}`, o, own ? [...allowed] : [403]));
    }
  }
  return out;
}

/** (e) `tahub_ops_ro` reads two tables and writes none (migration 0010). */
export const OPS_STATEMENTS: readonly (readonly [string, string, '42501' | undefined])[] = [
  ['select-users', 'SELECT count(*) FROM users', undefined],
  ['select-usage', 'SELECT count(*) FROM usage_counters', undefined],
  ['select-talents', 'SELECT count(*) FROM talents', '42501'],
  ['select-contacts', 'SELECT count(*) FROM talent_contacts', '42501'],
  ['select-parse-items', 'SELECT count(*) FROM parse_items', '42501'],
  ['select-cv-files', 'SELECT count(*) FROM cv_files', '42501'],
  ['select-audit-log', 'SELECT count(*) FROM audit_log', '42501'],
  [
    'insert',
    'INSERT INTO usage_counters (measured_at, db_bytes, storage_bytes, incoming_bytes) VALUES (now(), 0, 0, 0)',
    '42501',
  ],
  ['update', 'UPDATE users SET display_name = display_name WHERE false', '42501'],
  ['delete', 'DELETE FROM users WHERE false', '42501'],
  ['truncate', 'TRUNCATE usage_counters', '42501'],
  ['create-table', 'CREATE TABLE probe_tc150 (x int)', '42501'],
];

export async function opsDatabaseChecks(deps: Pick<ProbeDeps, 'sqlState'>): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  for (const [name, sql, expected] of OPS_STATEMENTS) {
    let code: string | undefined;
    try {
      code = await deps.sqlState(sql);
    } catch {
      code = 'no connection';
    }
    out.push({
      id: `e.${name}`,
      area: 'e',
      expected: expected ?? 'ok',
      got: code ?? 'ok',
      pass: code === expected,
    });
  }
  return out;
}

export async function runOpsBoundaryProbe(
  input: ProbeInput,
  deps: ProbeDeps,
): Promise<CheckResult[]> {
  return [
    ...(await neonChecks(input, deps)),
    ...(await googleChecks(input, deps)),
    ...(await r2Checks(input, deps)),
    ...(await opsDatabaseChecks(deps)),
  ];
}
