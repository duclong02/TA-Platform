// The interface between the M1.5 job specs and the three backend jobs (T-048 -> T-053, T-070).
// The specs are black-box: they start the BUILT job as a process and look only at what it leaves
// behind (exit code, log lines, storage objects, backup_runs rows, mail, calls to stubs). Names
// fixed by the plan or ADR-0012 are used as they are; names marked (T-048) are chosen here because
// no document fixes them. To change one, change this file in the same PR.
//
// Entry points (built by `pnpm --filter @tahub/backend build`), (T-048):
//   apps/backend/dist/jobs/backup/main.js         (source apps/backend/src/jobs/backup/main.ts)
//   apps/backend/dist/jobs/restore-test/main.js
//   apps/backend/dist/jobs/ops/main.js  --mode=hourly | --mode=refresh   (ADR-0012 review 3)
// Exit codes: 0 = the run is recorded (also copy_unchanged and skipped_quota); non-zero = a failed
// backup or restore test; ops without a known --mode = 2 (ADR-0012 review 3).
//
// Environment (the job gets exactly these plus PATH and HOME):
//   APP_ENV=ci, ENABLE_TEST_HOOKS=true, LOG_LEVEL=info, SECRETS_FILE
//   TEST_NOW=<ISO instant>          (T-048) test hook: the job's clock reads this instant. Refused
//                                   in staging/production like every hook (TC-143)
//   STORAGE_ADAPTER=local, STORAGE_LOCAL_DIR, BACKUP_BUCKET, OPS_BUCKET   (bucket names T-048)
//                                   local layout: <dir>/<bucket>/<key> with <key>.meta.json beside
//                                   it, as src/storage/local-storage.ts does; the job needs key
//                                   rules for daily/ and ops/
//   EMAIL_ADAPTER=capture, EMAIL_CAPTURE_DIR, EMAIL_FROM
//   backup:  NEON_EGRESS_LIMIT_BYTES, PG_DUMP_BIN (test hook, plan T-053: a wrapper around the real
//            pg_dump), BACKUP_DATE_OVERRIDE (plan T-053),
//            BACKUP_TEST_UPLOAD_FAULT=truncate (T-048) test hook: the uploaded object is cut after
//            half the bytes (TC-151 d ii)
//   restore-test: RESTORE_SCRATCH_ADMIN_URL (T-048) test hook: restore into a database that the job
//            creates on this server and drops afterwards, instead of starting Postgres inside its
//            container (initdb refuses to run as root)
//   ops:     OPS_DB_HOUR (ADR-0012), NEON_API_BASE_URL, NEON_PROJECT_ID, NEON_EGRESS_LIMIT_BYTES,
//            NEON_CU_HOURS_LIMIT, FREE_DB_LIMIT_BYTES, FREE_STORAGE_LIMIT_BYTES,
//            GCP_PROJECT_ID, MONITORING_API_BASE_URL, METADATA_BASE_URL,
//            CLOUDFLARE_API_BASE_URL, CLOUDFLARE_ACCOUNT_ID   (GCP_*, MONITORING_*, CLOUDFLARE_* T-048)
// Secret file (same format as src/config/secrets.ts): { "databaseUrl", "resendApiKey" }, ops also
//   { "neonApiKey", "cloudflareApiToken" } (T-048).
//
// Objects:
//   <BACKUP_BUCKET>/daily/YYYY-MM-DD.dump   ICT date of the run (ADR-0012)
//   <OPS_BUCKET>/ops/neon-usage.json        (T-048 field names)
//       { "readAt", "dataTransferBytes", "computeTimeSeconds", "periodStart", "periodEnd" }
//   <OPS_BUCKET>/ops/alert-recipients.json  { "readAt", "emails": [...] }
//   <OPS_BUCKET>/ops/alert-state.json       internal to ops; the specs do not read it
//
// Table backup_runs (created by the T-053 migration; column names T-048):
//   run_date date (ICT), kind ('dump' | 'copy_unchanged' | 'skipped_quota' | 'restore_test'),
//   forced boolean, result ('ok' | 'failed'), bytes bigint (stored object), sha256 text,
//   started_at timestamptz (from the job's clock, so "newer than the oldest kept dump" can be
//   decided on an injected timeline)
// A permanent deletion is an audit_log row with action 'talent.delete' (ADR-0012).
//
// Restore test log: one JSON line with "metric":"restore_test", "dump":"daily/…dump",
//   "durationMs": <number>, "result":"ok"|"failed" (TC-099: date, dump name, duration, result).
//
// Alert wording the specs rely on (the rest is the backend's):
//   skipped backup:  subject contains URGENT and KHẨN
//   the English text contains "deleted data" only when a skipped night leaves deleted data in the
//   old backups (ADR-0012 round 3 step 3)
//   quota alerts:    the text carries the figures (the percentage and the limit) and no personal data
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../src/env.ts';

export type JobName = 'backup' | 'restore-test' | 'ops';

const BUILT_BY: Record<JobName, string> = {
  backup: 'T-053',
  'restore-test': 'T-053',
  ops: 'T-070',
};

/** Override for checking the specs against another build (TAHUB_JOBS_DIR=<dir with <name>/main.js>). */
const JOBS_DIR = process.env.TAHUB_JOBS_DIR ?? join(REPO_ROOT, 'apps/backend/dist/jobs');

export interface JobRun {
  code: number;
  stdout: string;
  stderr: string;
  /** The stdout and stderr lines that are JSON objects. */
  logs: Record<string, unknown>[];
}

export function jobEntry(job: JobName): string {
  const entry = join(JOBS_DIR, job, 'main.js');
  if (!existsSync(entry)) {
    throw new Error(
      `job entry missing: apps/backend/dist/jobs/${job}/main.js, built by ${BUILT_BY[job]} ` +
        '(run `pnpm --filter @tahub/backend build` if it exists in src)',
    );
  }
  return entry;
}

export function runJob(
  job: JobName,
  env: Record<string, string>,
  args: string[] = [],
  timeoutMs = 90_000,
): Promise<JobRun> {
  const entry = jobEntry(job);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...args], {
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '/tmp', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`job ${job} still running after ${timeoutMs} ms\n${stdout}\n${stderr}`));
    }, timeoutMs);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      const logs: Record<string, unknown>[] = [];
      for (const line of `${stdout}\n${stderr}`.split('\n')) {
        try {
          const v: unknown = JSON.parse(line);
          if (typeof v === 'object' && v !== null) logs.push(v as Record<string, unknown>);
        } catch {
          // not a JSON line
        }
      }
      resolve({ code: code ?? -1, stdout, stderr, logs });
    });
  });
}
