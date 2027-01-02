# Release runbook: production (T-059)

How production is made, released, rolled back and checked. Plan: sections 6 and 7 of
`docs/plan/IMPLEMENTATION_PLAN.md`. Staging must already run (`staging-setup.md`). Backup, restore
and suspension details: `database-backup.md`.

Who does a step:

- **USER**: a person must do it (approval, account, money, DNS, token, decision).
- **CTO**: the CTO session runs it or records it in `docs/harness/STATE.md`.
- No mark: a command of the person who runs the scripts (`DEPLOYER_MEMBER`).

Names used below:

```bash
P=<production project id>; R=asia-southeast1; BILLING=<billing account id>
ACC=<cloudflare account id>; R2_S3_PROD=https://$ACC.r2.cloudflarestorage.com
WEB=https://tahub.<workers-subdomain>.workers.dev
E="--env-file infra/env/prod.env"
SHA=<full commit SHA of the release>
```

## 0. Preconditions

| # | Who | What |
|---|---|---|
| 0.1 | **USER** | **Decide how production is approved.** The workflow asks the GitHub environment `production` for a required reviewer. On GitHub Free, Pro and Team that exists [only for public repositories](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments); on Free, environment secrets do too (this also concerns `staging`). For a private repository the choices are a plan that has both (Enterprise for the reviewer), a public repository, or another approval rule, which needs a new decision (ADR-0017) and a change of `deploy-production.yml`. Until then `scripts/ci/release/check-approval.sh` stops every run. Whatever is chosen, the `deploy` and `rollback` jobs keep `environment: production`: the production identity asks for it (1.3) |
| 0.2 | **USER** | Name the owner of the transfer impact assessment and vendor agreements (R-003). No production data before that |
| 0.3 | **USER** | Confirm that the R-002 acceptance (failed and unapproved files are kept, Q-045) still holds |
| 0.4 | **USER** | R-005: the company verifies the sending domain in Resend (DNS records, T-058). TC-013: a sign-in link reaches a real mailbox that is not the Resend owner's |
| 0.5 | CTO | Exit evidence is in: T-055, T-056, T-057, T-074; every staging item of TEST_PLAN 5.2.1; the rehearsals of section 3; all ADRs Accepted and still true |
| 0.6 | CTO | R-006: the TC-102 projection at 20,000 talents is below 70% of every Neon Free limit, or Neon is upgraded; who checks the Neon console weekly if T-068 did not confirm the usage source |

## 1. Make production (once)

Check out the release commit first: the scripts, migrations and Worker come from the working tree.
Every script can be previewed with `--dry-run` and re-run safely. Keep `infra/env/stg.env` beside
`prod.env`: the scripts refuse a production file that names the staging project.

### 1.1 Accounts (USER)

1. A **new Google Cloud project** for production on the same billing account (the US$5 budget covers
   both): `gcloud projects create $P && gcloud billing projects link $P --billing-account=$BILLING`.
2. Cloudflare: the account with R2 and the `workers.dev` subdomain. Neon: the organisation. Resend:
   the verified domain of 0.4.
3. GitHub: the environment `production` (this exact spelling) with the user as **required
   reviewer** and `main` as the only deployment branch (Settings, Environments).

### 1.2 Settings and secret files (USER for the values)

```bash
cp infra/env/prod.env.example infra/env/prod.env   # gitignored; fill every empty value
mkdir -p -m 700 ~/.tahub-secrets/prod
put() { local v; read -rsp "$1: " v; echo; (umask 077; printf '%s' "$v" >~/.tahub-secrets/prod/"$1"); }
```

`NEON_PROJECT_ID` and `IMAGE_TAG` stay empty for now. The files are those of `staging-setup.md`
section 3, **all new**: no key or token is copied from staging. Bucket tokens are limited to the
`tahub-prod-*` buckets, the Cloudflare deploy token to the Worker `tahub`. Production also needs
`neon_project_api_key` (after 1.4) and `cf_analytics_token`.

### 1.3 Google Cloud base

```bash
for s in 10-apis 20-artifact-registry 30-service-accounts 40-wif; do infra/gcp/$s.sh $E; done
```

In production `40-wif` gives a token only to a job of this repository, on `main`, that names the
GitHub environment `production` (CTO decision #58); staging asks for repository and `main` only.
`pnpm iam:check` (2.1) fails on any other condition.

### 1.4 Neon and R2

1. `put neon_api_key` (organisation key), then `infra/neon/setup.sh $E`: project `tahub-prod`, fixed
   0.25 CU, migrations, database roles, connection strings. Copy the printed `NEON_PROJECT_ID` into
   `prod.env`. **USER:** revoke that key, remove the file, and create the project-scoped key of
   `tahub-prod` (`put neon_project_api_key`).
2. `put r2_admin_access_key_id` and `r2_admin_secret_access_key` (Admin Read & Write), then
   `pnpm --filter @tahub/frontend exec wrangler login` and `infra/r2/setup.sh $E`. It reads the
   lifecycle of `tahub-prod-backups` back. **USER:** delete that token and both files, then make the
   bucket tokens and `resend_api_key`, `admin_bootstrap_email`, `cf_analytics_token`.

### 1.5 Secrets, queue, GitHub, first image

```bash
infra/gcp/50-secrets.sh $E          # one secret per runtime, and tahub-smoke-prod
infra/gcp/60-tasks.sh $E
infra/github/settings.sh $E         # PROD_* variables and secrets of the environment
gh workflow run deploy-production.yml -f sha=$SHA && sleep 5 && gh run watch
```

`$SHA` must have passed the staging deploy and smoke of `main.yml` within the last 30 days (the
record is a run artifact) and its image must still be in the staging registry (3 newest). **USER**
approves the run. With `PROD_DEPLOY_ENABLED` unset it copies the tested image, same digest, into the
production registry and stops.

### 1.6 Services, rights, schedules, budget, Worker

```bash
IMAGE_TAG=$SHA infra/gcp/70-run.sh $E   # two services, four jobs
infra/gcp/80-iam.sh $E
infra/gcp/85-scheduler.sh $E            # all four jobs ENABLED
infra/gcp/90-budget.sh $E               # USER: as billing administrator; takes over the budget mails
infra/gcp/95-observability.sh $E
infra/cloudflare/worker.sh $E           # first deploy of tahub and its proxy secret
```

**USER:** make `cf_deploy_token` now that the Worker exists, then:

```bash
infra/github/settings.sh $E
gh variable set PROD_DEPLOY_ENABLED --body true
gh workflow run deploy-production.yml -f sha=$SHA && sleep 5 && gh run watch   # USER approves
```

Give the Admins their alert slots (the first request to the api created the first Admin):

```bash
curl -fsS $WEB/api/v1/health
gcloud run jobs execute tahub-ops-refresh-prod --project $P --region $R --wait
infra/gcp/96-observability-check.sh $E
```

## 2. Go-live checks, on the empty database

Run these before anyone enters data. Record each output.

| # | Command | Expected |
|---|---|---|
| 2.1 | `pnpm iam:check -- --env prod` | exit 0, every line `ok`, no `pending key` line |
| 2.2 | `gcloud billing budgets list --billing-account=$BILLING --billing-project=$P --format='value(displayName,amount.specifiedAmount.units)'` | one budget, `5` |
| 2.3 | `infra/gcp/96-observability-check.sh $E` | enabled channels = active Admins, eight `tahub-` policies, no outage policy on an Admin channel |
| 2.4 | `gcloud scheduler jobs list --project $P --location $R --filter='name~prod' --format='value(name,state,lastAttemptTime)'` | four jobs, all `ENABLED` |
| 2.5 | Wait for the full hour, then 2.4 again | `maintenance-hourly-prod` and `ops-hourly-prod` have a `lastAttemptTime` |
| 2.6 | Wait for 02:00 ICT, then 2.4 again | `backup-daily-prod` has fired and `backup_runs` has an `ok` row (SQL below) |
| 2.7 | `gcloud scheduler jobs run restore-test-monthly-prod --project $P --location $R` | the log line `restore_test` says `"result":"ok"` (needs the dump of 2.6). It fires by itself only on the 1st: this is a forced run of the Scheduler job |
| 2.8 | `aws s3api get-bucket-lifecycle-configuration --bucket tahub-prod-backups --endpoint-url $R2_S3_PROD \| jq -e '[.Rules[] \| select(.Expiration.Days != null)] \| length == 1 and (.[0].Filter.Prefix // .[0].Prefix) == "daily/" and .[0].Expiration.Days == 45'` | `true`. **USER:** temporary **Admin Read only** R2 token, deleted afterwards (TC-148 g) |
| 2.9 | `curl -s $WEB/api/v1/health`, then open `$WEB/health` on a phone | `ok` with `$SHA` |
| 2.10 | **USER:** request a sign-in link for the first Admin and sign in on a phone | the mail comes from the company domain (TC-013) |

Synthetic data must be absent (the load seeder accepts only `local` and `stg`). In the Neon SQL
editor of `tahub-prod`:

```sql
SELECT (SELECT count(*) FROM talents) AS talents,
       (SELECT count(*) FROM cv_files) AS cv_files,
       (SELECT count(*) FROM users) AS users,
       (SELECT count(*) FROM users WHERE email ~* '(@|\.)(example\.[a-z]+|invalid|test)$') AS synthetic;
SELECT run_date, kind, result FROM backup_runs ORDER BY started_at DESC LIMIT 3;
```

Expected at go-live: 0 talents, 0 files, 1 user (the first Admin), 0 synthetic.

**Go / no-go (USER).** CTO: `pnpm workflow-graph -- --run release --mode status` all green with no
stub badge, and every box of plan section 7.2 ticked. The user's go-ahead is recorded in
`docs/harness/STATE.md`.

## 3. Rehearsals on staging

All four refuse `prod`, read `infra/env/stg.env` and can be previewed with `--dry-run`. Keep the output
as the evidence. 3.1 and 3.4 need `gcloud` signed in to staging.

### 3.1 Rollback (revision traffic shift and Worker rollback)

Needs two releases on staging and `wrangler login`. Do not merge to `main` while it runs.

```bash
infra/rehearsal/rollback.sh 2>&1 | tee rollback-rehearsal.log
```

It goes back to the previous release (api, worker, four jobs, Worker), checks the public address,
rolls forward and checks again; if it stops half-way it rolls forward by itself. Compare the
"previous" line with the "Before this release" summary of the last `Main` run, and override with
`PREVIOUS_API_REVISION`, `PREVIOUS_WORKER_REVISION` or `PREVIOUS_WORKER_VERSION` if it picked a
release that never served. The single commands of the plan, by hand:

```bash
gcloud run services update-traffic tahub-api-stg --to-revisions=<previous>=100 --region $R --project <staging project>
pnpm --filter @tahub/frontend exec wrangler rollback <previous version> --name tahub-stg
```

### 3.2 Migration: expand, then contract

**USER** (or CTO with console access): in the Neon console of `tahub-stg`, make a **branch** of the
main branch, and put the branch's **direct** owner URL into
`~/.tahub-secrets/stg/rehearsal_db_url`.

```bash
infra/rehearsal/migration-dry-run.sh 2>&1 | tee migration-rehearsal.log
```

It migrates the branch, applies a sample expand step, fails if the previous release could not run on
the result, applies the contract step and checks the row counts. For a real release with a schema
change, set `EXPAND_SQL` (and `CONTRACT_SQL` for the later removal) to its files. Delete the branch
and the file afterwards.

### 3.3 Restore from a dump

Needs a dump of staging (`gcloud run jobs execute tahub-backup-stg ...`) and a PostgreSQL client at
least as new as the server (17). **USER:** temporary **Object Read only** token of
`tahub-stg-backups` in `r2_restore_access_key_id` and `r2_restore_secret_access_key`.

```bash
infra/rehearsal/restore-drill.sh 2>&1 | tee restore-rehearsal.log
```

The newest dump is checked against its recorded checksum, restored into the database
`tahub_rehearsal`, given its rights again and compared table by table with the recorded counts; the
database and the file are removed. It does not repoint the app (step 6 of the restore runbook) and
does not replace TC-099 (20,000 talents, 50 checksums, search). Delete the token and both files.

### 3.4 Neon suspension, simulated

Staging is down for a few minutes. **CTO:** tell the user; the staging Admins get an outage mail.

```bash
infra/rehearsal/neon-outage-drill.sh 2>&1 | tee outage-rehearsal.log
```

The api's database role is refused and its sessions ended; expected are 503
`DATABASE_UNAVAILABLE` on three different minutes, `getHealth` 200, then 202 again after the role is
restored, and the recovery steps run (full maintenance, `tahub-ops`, `tahub-ops-refresh`, backup).
If the api answers something else, the role is restored and the drill fails: record what it answered,
that is a finding. A real quota stop (SQLSTATE 53000, `DATABASE_QUOTA`) cannot be simulated.
**USER:** confirm that exactly one outage mail arrived per active Admin (TC-136).

## 4. Release a new version

1. Merge to `main`. The `Main` run deploys staging, smokes it, runs the E2E `@smoke` tests and
   records the commit as passed.
2. A schema change goes out as expand first; the removing step is a later release (plan 7.3). A
   migration that cannot run online is its own maintenance release, with
   `gcloud run jobs execute tahub-backup-prod --project $P --region $R --wait` right before it.
3. `gh workflow run deploy-production.yml -f sha=$SHA`, **USER** approves. The run copies the same
   digest, migrates, deploys without traffic, smokes the new revision with `tahub-smoke-prod`,
   shifts traffic, moves the four jobs, deploys the Worker with the app that ran on staging and
   smokes the public address.
4. Keep the run summary: "Before this release" (sha, revisions, `worker_version`) are the inputs of a
   rollback.

## 5. Roll production back

For a bad release. **Not** for a suspended Neon (follow "Recover from Neon suspension") and not for
lost data (Neon instant restore within 6 hours, else the restore runbook). The database is not rolled
back.

```bash
gh workflow run deploy-production.yml -f action=rollback -f sha=<previous sha> \
  -f api_revision=<tahub-api-prod-...> -f worker_revision=<tahub-worker-prod-...> \
  -f worker_version=<id>          # USER approves
```

- Always give `worker_version`: without it Wrangler takes the deployment before the current one,
  which after a secret change can be the same code.
- Only the 3 newest images stay in the registry, so go back at most two releases.
- Until the fixed release is out, do **not** run `infra/gcp/70-run.sh`: it sends all traffic to the
  latest revision, which is the bad one.
- If GitHub is not available, by hand: `gcloud run services update-traffic tahub-api-prod
  --to-revisions=<previous>=100 --region $R --project $P`, the same for `tahub-worker-prod`, and
  `pnpm --filter @tahub/frontend exec wrangler rollback <id> --name tahub`. The four jobs keep the
  newer image until the next release.
