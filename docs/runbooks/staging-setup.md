# Staging setup (T-010)

Ordered steps that create the staging environment and deploy the walking skeleton. Steps marked
**USER** need you (accounts, billing, tokens). The rest are scripts: each can be previewed with
`--dry-run` (runs nothing) and re-run safely.

Secrets never go into the repository, the settings file, a command argument or a chat. They go into
files under `~/.tahub-secrets/stg/`, and the scripts hand them to Secret Manager and GitHub.

## 0. Before you start

- A Linux shell, WSL, or macOS with a newer bash (`brew install bash`; the scripts need 4.3+).
- Tools: `gcloud`, `jq`, `openssl`, `curl`, `psql`, AWS CLI v2 (`aws`, used only against R2), `gh`,
  Node 22.18+ and pnpm 10.
- This repository checked out, `pnpm install --frozen-lockfile` done (it brings `wrangler` and
  `prisma`).
- The T-010 branch merged to `main`: GitHub only gets Google credentials on `main`.

## 1. Accounts and billing (USER)

1. **Google Cloud.** A billing account **in USD** (the budget is US$5 and the currency of a billing
   account cannot be changed later) and a new project **for staging only**. Production must get its
   own project: the queue `parse-cv` and the channel slots are not named per environment.
   ```bash
   gcloud auth login
   gcloud projects create <project-id>
   gcloud billing projects link <project-id> --billing-account=<billing-account-id>
   ```
   You need **Owner** on the project and **Billing Account Administrator** on the billing account
   (the budget, and `iam:check` reads the billing account's policy).
2. **Cloudflare.** An account with **R2 enabled** (it asks for a payment method) and a
   `workers.dev` subdomain (Workers & Pages). Note the account ID.
3. **Neon.** A Free account. Note the organisation ID (organisation settings).
4. **Resend.** An account. Until the company domain is verified (T-058), Resend delivers only to the
   account owner's own mailbox, so the first Admin in step 3 must be that address.
5. **GitHub.** `gh auth login` with admin rights on the repository, and the environment `staging`
   restricted to `main` (commands in `docs/harness/BRANCH-PROTECTION.md` section 6). Check the exact
   spelling of the repository, because the identity check is case-sensitive:
   ```bash
   gh repo view --json nameWithOwner --jq .nameWithOwner
   ```

## 2. Settings file

```bash
cp infra/env/stg.env.example infra/env/stg.env    # gitignored
```

Fill every empty value except `NEON_PROJECT_ID` and `IMAGE_TAG` (they come later) and `CF_ZONE_NAME`
(no custom domain yet). `GITHUB_REPO` is the output of the command in 1.5. `DEPLOYER_MEMBER` and
`CTO_STAGING_MEMBER` are `user:` followed by the Google account of the person who runs these scripts
and of the person who runs the staging checks (one person may be both). `EMAIL_FROM` is
`TA Talent Hub <address>`, where the address is Resend's `onboarding` sender at `resend.dev` until
T-058. `NOTIFY_EMAIL_01`..`05` receive budget and platform alerts.

## 3. Secret files (USER)

```bash
mkdir -p -m 700 ~/.tahub-secrets/stg
# Type or paste a value without echo and without shell history (bash):
put() { local v; read -rsp "$1: " v; echo; (umask 077; printf '%s' "$v" >~/.tahub-secrets/stg/"$1"); }
```

| File (`put <name>`) | What to create, with the smallest scope | When |
|---|---|---|
| `admin_bootstrap_email` | The first Admin's email address (Q-067: a secret value, never in the repository) | step 7 |
| `neon_api_key` | Neon, your organisation, Settings, API keys: an **organisation** key. Temporary: **revoke it after step 5** (a project cannot be created with a narrower key) | step 5 |
| `resend_api_key` | Resend, API keys: permission **Sending access** only | step 6 |
| `r2_admin_access_key_id`, `r2_admin_secret_access_key` | R2 token **Admin Read & Write**. Temporary: **delete it after step 5** | step 5 |
| `r2_api_access_key_id`, `r2_api_secret_access_key` | R2 token **Object Read & Write**, only `tahub-stg-cv` | after step 5 |
| `r2_worker_access_key_id`, `r2_worker_secret_access_key` | a second token **Object Read & Write**, only `tahub-stg-cv` | after step 5 |
| `r2_ops_access_key_id`, `r2_ops_secret_access_key` | **Object Read & Write**, only `tahub-stg-ops` | after step 5 |
| `r2_backup_access_key_id`, `r2_backup_secret_access_key` | **Object Read & Write**, only `tahub-stg-backups` | after step 5 |
| `r2_backup_opsro_access_key_id`, `r2_backup_opsro_secret_access_key` | **Object Read only**, only `tahub-stg-ops` | after step 5 |
| `cf_deploy_token` | Cloudflare API token with the Workers **Editor** role limited to the Worker `tahub-stg` | step 8 |

There is deliberately no token pepper: sign-in links and session cookies are 256-bit random values,
stored only as SHA-256, which needs none (CTO decision #37).

R2 tokens: R2 object storage, Overview, Account Details, **Manage** next to API Tokens, Create
Account API token ([R2 authentication](https://developers.cloudflare.com/r2/api/tokens/)). The
secret is shown once. Buckets can be chosen only after step 5 has created them. One token per row:
`iam:check` fails when two runtimes share one. Menu names of the vendors' consoles may differ.

The scripts generate the rest themselves (`proxy_current`, the database passwords
and URLs). Keep the directory: a re-run reads it again.

## 4. Google Cloud base

```bash
infra/gcp/10-apis.sh
infra/gcp/20-artifact-registry.sh
infra/gcp/30-service-accounts.sh
infra/gcp/40-wif.sh
```

Add `--dry-run` to any script to read what it would do first.

## 5. Neon and R2

```bash
infra/neon/setup.sh        # project tahub-stg, migrations, database roles, connection strings
```

Copy the printed `NEON_PROJECT_ID` into `infra/env/stg.env`. If the script stops at the grant check,
the migration did not create the three roles (it prints a warning): stop and report it. Then revoke
the Neon key and `rm ~/.tahub-secrets/stg/neon_api_key`.

```bash
pnpm --filter @tahub/frontend exec wrangler login
infra/r2/setup.sh          # three private buckets, CORS, lifecycle rules (verified by reading back)
```

Delete the Admin R2 token in the dashboard and both `r2_admin_*` files. Now create the five bucket
tokens of the table.

## 6. Secrets, queue, GitHub settings, first image

```bash
infra/gcp/50-secrets.sh
infra/gcp/60-tasks.sh
infra/github/settings.sh   # says that CLOUDFLARE_API_TOKEN is not set yet: expected
gh workflow run main.yml --ref main && sleep 5 && gh run watch
```

The `Main` run builds, scans and pushes the backend image; `deploy-staging` is skipped. Note the
commit it ran on (`git rev-parse origin/main`).

## 7. Services, rights, schedules, budget

```bash
IMAGE_TAG=<that commit's full SHA> infra/gcp/70-run.sh
infra/gcp/80-iam.sh
infra/gcp/85-scheduler.sh   # maintenance runs; ops, backup, restore test are paused until proven
infra/gcp/90-budget.sh      # as billing administrator
infra/gcp/95-observability.sh  # metrics, alert policies, dashboard (needs the channels of 90)
infra/cloudflare/worker.sh  # first deploy of tahub-stg and its proxy secret
```

The schedules of the `tahub-ops`, `tahub-backup` and `tahub-restore-test` jobs stay paused until
the jobs were proven on staging: ops under "Ops jobs" below, backup and restore test in
`database-backup.md`.

## 8. Turn on automatic deploys (USER for the token)

1. Create the Cloudflare token of the table now that the Worker exists, `put cf_deploy_token`, and
   run `infra/github/settings.sh` again
   ([Workers permissions](https://developers.cloudflare.com/workers/authorization/workers/)).
2. ```bash
   gh variable set STAGING_DEPLOY_ENABLED --body true
   gh workflow run main.yml --ref main && sleep 5 && gh run watch
   ```
   This run migrates, deploys both services, smokes the new revision, shifts traffic, moves the
   four jobs to the same image, deploys the Worker and runs the E2E `@smoke` tests.

## 9. Verify (T-010)

Set the names once:

```bash
P=<project-id>; BILLING=<billing-account-id>; R=asia-southeast1
WEB=https://tahub-stg.<workers-subdomain>.workers.dev
API=$(gcloud run services describe tahub-api-stg --project $P --region $R --format='value(status.url)')
WORKER=$(gcloud run services describe tahub-worker-stg --project $P --region $R --format='value(status.url)')
R2_S3=https://<cloudflare-account-id>.r2.cloudflarestorage.com
```

| Command | Expected |
|---|---|
| `curl -s $WEB/api/v1/health` | `{"status":"ok","version":...}` |
| `curl -s -o /dev/null -w '%{http_code}\n' $API/api/v1/health` | `403` (proxy bypass) |
| `curl -s -o /dev/null -w '%{http_code}\n' -X POST $WORKER/internal/maintenance` | `403` (IAM) |
| `gcloud billing budgets list --billing-account=$BILLING --billing-project=$P --format='value(amount.specifiedAmount.units)'` | `5` |
| `gcloud scheduler jobs list --project $P --location $R --filter='name~stg'` | 4 jobs, 3 of them paused |
| `pnpm iam:check -- --env stg` | exit 0, every line `ok` |
| `gcloud run jobs execute tahub-probe-worker-stg --project $P --region $R --wait` | succeeds (TC-149) |

The lifecycle rule was already read back by `infra/r2/setup.sh`. To read it again, make a temporary
**Admin Read only** R2 token (runtime tokens cannot see bucket settings), export it as
`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` with `AWS_DEFAULT_REGION=auto`, and delete it after:

```bash
aws s3api get-bucket-lifecycle-configuration --bucket tahub-stg-backups --endpoint-url $R2_S3 |
  jq -e '[.Rules[] | select(.Expiration.Days != null)] | length == 1 and
    (.[0].Filter.Prefix // .[0].Prefix) == "daily/" and .[0].Expiration.Days == 45'
```

Last, open `$WEB/health` on a phone: the app shell loads through one address and shows the backend
as ok with its version. Then check that the first Admin can request a sign-in link.

`iam:check` needs `infra/env/stg.env`, `gcloud` logged in as someone who can read IAM, the billing
account's policy and the secrets (it keeps key names only, never values). `--record <file>` saves
what it read, without values or addresses; `--from-file <file>` checks such a recording.

Production, releases, rollback and the rehearsals: `release.md`.

## Later

| Event | What to do |
|---|---|
| Before running a probe job after later deploys (`main.yml` updates only the two services and the ops jobs) | run `70-run.sh` without `IMAGE_TAG`: every job gets the image the api runs now |
| T-068: Neon **project-scoped** key (Settings, API keys, Project-scoped, `tahub-stg`) | `put neon_project_api_key`, run `50-secrets.sh` |
| T-070: the ops jobs are built | prove them as under "Ops jobs" below |
| T-053: backup and restore test built | prove both jobs on staging first (`database-backup.md`), then add `backup-daily restore-test-monthly` to `ENABLED_SCHEDULES` and run `85-scheduler.sh` |

### Rotating the proxy secret (ADR-0008: the api accepts both values before the Worker changes)

```bash
S=~/.tahub-secrets/stg
(umask 077; openssl rand -hex 32 | tr -d '\n' >$S/proxy_next)
new_api_revision() {  # the api reads its secret at start
  gcloud run services update tahub-api-stg --project $P --region $R --update-labels secrets-rotated=$(date +%s)
  gcloud run services update-traffic tahub-api-stg --project $P --region $R --to-latest
}
# 1. the api accepts the old and the new value
infra/gcp/50-secrets.sh && new_api_revision
# 2. the Worker sends the new value
pnpm --filter @tahub/frontend exec wrangler secret put PROXY_AUTH_SECRET --name tahub-stg <$S/proxy_next
# 3. the api accepts the new value only
mv $S/proxy_next $S/proxy_current
infra/gcp/50-secrets.sh && new_api_revision
```

## Ops jobs (T-070)

`tahub-ops` runs hourly (usage and outage alerts); the api starts `tahub-ops-refresh` after a user
change. Both keep the notification channels `tahub-admin-01` to `10` on the active Admins: **from
the first run on, the addresses given to `90-budget.sh` are replaced by the Admins in the database.**

1. After T-068: `put neon_project_api_key` (Neon **project-scoped** key). Create the Cloudflare
   token **Account Analytics: Read** and `put cf_analytics_token`. It is required on staging and
   production: without it `tahub-ops` refuses to start (the log line names `secret
   cloudflareApiToken`), and the `ops-failed` policy below mails it. Run
   `infra/gcp/50-secrets.sh`, then `infra/gcp/70-run.sh`.
2. Run both jobs by hand, then the boundary probe (TC-150):

   ```bash
   gcloud run jobs execute tahub-ops-refresh-stg --project $P --region $R --wait
   gcloud run jobs execute tahub-ops-stg --project $P --region $R --wait
   gcloud run jobs execute tahub-probe-ops-stg --project $P --region $R --wait
   ```

   The bucket `tahub-stg-ops` then holds `ops/neon-usage.json` and `ops/alert-recipients.json`.
   Compare the two figures of the first with the Neon console (T-068).
3. Add `ops-hourly` to `ENABLED_SCHEDULES`, run `infra/gcp/70-run.sh` (the api now starts the
   refresh job) and `infra/gcp/85-scheduler.sh`.

The outage mail counts the log lines `db_quota_suspended` and `db_unavailable` through log-based
metrics of the same names, made by `95-observability.sh` (below); without them no outage mail is
sent. The hourly job writes the same lines, and still succeeds, when it cannot read the database.

## Metrics, alerts and dashboard (T-054)

`infra/gcp/95-observability.sh` makes, from the files in `infra/gcp/monitoring/`, the log-based
metrics, eight alert policies and the dashboard `tahub-<env>`. It is run by a project Owner, after
`90-budget.sh`, and again after any change to those files. Production: the same with
`--env-file infra/env/prod.env`.

| Policy | Mails every active Admin when |
|---|---|
| `tahub-<env>-parse-p95` | 95% of parses take more than 60 s from upload to result, over 1 h |
| `tahub-<env>-parse-failed-rate` | more than 20% of the parses of 24 h end `FAILED` (stuck items included) |
| `tahub-<env>-backup` | a backup fails or is skipped, its cleanup fails, a restore test fails, or either job crashes |
| `tahub-<env>-http-5xx` | more than 1% of the requests of 1 h end 5xx, not counting 503 |
| `tahub-<env>-ops-failed` | a `tahub-ops` or `tahub-ops-refresh` execution fails |
| `tahub-<env>-ops-silent` | `tahub-ops` has not succeeded for 3 h |
| `tahub-<env>-neon-usage-stale` | a backup finds no Neon reading of the last 3 h |
| `tahub-<env>-storage-drift` | the CV bucket and the records differ by over 1 MiB and 0.5% on two days in a row |

The Workers request limit is checked by `tahub-ops`, and the US$5 budget is made by `90-budget.sh`.
A database outage has no policy: `tahub-ops` mails it once, after the database was unreachable in
3 different minutes within 10, or at once when Neon reports the quota.

Things to know:

- The metrics count log lines of level `info` and above: leave `LOG_LEVEL` unset (or `info`).
- A metric counts only what is logged after it exists.
- Removing a label or changing the value type of a metric is refused: delete the metric
  (`gcloud logging metrics delete <name>`), then re-run the script.

Check (read-only; it prints the Admins' addresses, so do not keep the output):

```bash
infra/gcp/96-observability-check.sh
```

The enabled addresses must equal the active Admins (the first 10), eight `tahub-` policies are
listed, and the last line says that no policy sends an outage metric to an Admin channel (TC-136).
The slots are found by their display names `tahub-admin-01` to `10`, as `tahub-ops` finds them.

Prove on staging:

1. Force a backup failure with a bucket that does not exist. Each active Admin gets the
   `tahub-stg-backup` mail within a few minutes:

   ```bash
   gcloud run jobs execute tahub-backup-stg --project $P --region $R --wait \
     --update-env-vars BACKUP_BUCKET=tahub-stg-no-such-bucket
   ```

2. Deactivate a test Admin, wait for the refresh job, run the check again: their slot is disabled or
   holds another Admin's address.
3. After a day of use, open the dashboard `tahub-stg`: parse, request and backup charts have data.
4. Make one ops run fail. Staging refuses a base-URL override, so the job stops at start and the
   key goes nowhere; each active Admin gets the `tahub-stg-ops-failed` mail:

   ```bash
   gcloud run jobs execute tahub-ops-stg --project $P --region $R --wait \
     --update-env-vars NEON_API_BASE_URL=https://refused.invalid
   ```

5. With `ops-hourly` enabled and at least one good run behind it, pause it for 4 h
   (`gcloud scheduler jobs pause ops-hourly-stg --project $P --location $R`): the
   `tahub-stg-ops-silent` mail arrives. Resume it.
