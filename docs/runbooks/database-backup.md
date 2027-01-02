# Runbook: database backup, restore and Neon suspension (T-053)

Design: `docs/adr/0012-daily-database-backup.md`. Replace `stg` with `prod` for production. `$P`, `$R`
and `$R2_S3` are the project, region and R2 endpoint of `infra/env/<env>.env`. The restore and the
Neon suspension are rehearsed on staging with `infra/rehearsal/` (`release.md` section 3).

| Job | Schedule (Asia/Ho_Chi_Minh) | Run it by hand |
|---|---|---|
| `tahub-backup-<env>` | `backup-daily-<env>`, 02:00 | `gcloud run jobs execute tahub-backup-stg --project $P --region $R --wait` |
| `tahub-restore-test-<env>` | `restore-test-monthly-<env>`, 1st 03:00 | `gcloud run jobs execute tahub-restore-test-stg --project $P --region $R --wait` |

Dumps are `daily/YYYY-MM-DD.dump` in `tahub-<env>-backups` (PostgreSQL custom format). Every run adds
a row to `backup_runs`; read the last ones in the Neon SQL editor:

```sql
SELECT run_date, kind, forced, result, bytes, started_at FROM backup_runs ORDER BY started_at DESC LIMIT 10;
```

## Prove the jobs on staging, then start the schedules

Both Scheduler jobs stay paused until this has passed. Start with an empty `daily/` prefix.

1. Run the backup eight times with eight consecutive **past** dates. An override needs the right to
   run jobs with overrides, which no runtime and no Scheduler account has:

   ```bash
   for d in 01 02 03 04 05 06 07 08; do
     gcloud run jobs execute tahub-backup-stg --project $P --region $R --wait \
       --update-env-vars BACKUP_DATE_OVERRIDE=2020-01-$d
   done
   ```

   Expect exactly 7 dumps (`2020-01-02` to `-08`); runs without a write in between are
   `copy_unchanged`.
2. Run `tahub-restore-test-stg`: the log line `restore_test` says `"result":"ok"`. Note its duration
   and the job's peak memory.
3. Add `backup-daily restore-test-monthly` to `ENABLED_SCHEDULES` and run `85-scheduler.sh`. See
   the backup fire at 02:00.

## Restore production from a dump

For lost or damaged data older than Neon's instant restore (6 hours). A dump holds personal data:
work on a machine you control and delete the file afterwards.

1. **Stop further damage.** Pause both schedules above, so no run rotates the good dumps away.
2. **Note what was deleted for good after the dump was taken.** The restore brings those talents
   back. In the old database, if it can still be read:

   ```sql
   SELECT entity_id, occurred_at FROM audit_log
    WHERE action = 'talent.delete' AND occurred_at > '<started_at of the dump>' ORDER BY 2;
   ```

3. **Get the dump.** Make a temporary **Object Read only** R2 token for `tahub-prod-backups`, export
   it (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION=auto`), delete it after:

   ```bash
   aws s3 ls s3://tahub-prod-backups/daily/ --endpoint-url $R2_S3
   aws s3 cp s3://tahub-prod-backups/daily/<date>.dump . --endpoint-url $R2_S3
   ```

4. **Make an empty database** in the Neon project (`CREATE DATABASE tahub_restored;` as
   `neondb_owner`). If the project itself is lost, first create a new one with `infra/neon/setup.sh`
   and a new `NEON_PROJECT_NAME`, then make the empty database there.
5. **Restore, then give the runtime roles their rights and the database its UTC default again**
   (PostgreSQL 17 client; `$NEW` is the owner's direct URL of the new database). The restore brings
   back neither privileges nor database settings, so both are re-applied from the migrations that
   set them (add any later migration with a `GRANT`, `ALTER ROLE` or `ALTER DATABASE` to the list;
   `pnpm infra:test` checks it):

   ```bash
   pg_restore --no-owner --no-privileges --exit-on-error --dbname="$NEW" <date>.dump
   for m in 0010_runtime_roles 0011_utc_sessions 0012_backup_runs; do
     sed -n '/^DO \$\$/,/^\$\$;/p' apps/backend/prisma/migrations/$m/migration.sql
   done | psql "$NEW" -v ON_ERROR_STOP=1
   psql "$NEW" -v ON_ERROR_STOP=1 -f infra/neon/check-grants.sql
   psql "$NEW" -v ON_ERROR_STOP=1 -f infra/neon/check-timezone.sql
   rm <date>.dump
   ```

   Both checks must end without an error. A `WARNING: 0011: ... may not set the time zone` from the
   loop means the URL is not the owner's; the second check then fails. Do not continue to step 6.

6. **Point the app at it.** In the secret directory, change the database name (and host, for a new
   project) in `db_app_url`, `db_ops_url`, `db_backup_url` and `db_migration_url`; run
   `infra/gcp/50-secrets.sh`, `infra/github/settings.sh`, then `infra/gcp/70-run.sh` (without
   `IMAGE_TAG`). Services read their secret at start: if no new revision was made, restart both as
   under "Rotating the proxy secret" in `staging-setup.md`.
7. **Delete again** every talent of step 2 (Admin, permanent delete). If the old database could not
   be read, find the deletions of that period in the Cloud Run request logs, and tell the user.
8. Check `/health`, sign in, run `tahub-backup-prod` and `tahub-restore-test-prod` by hand, resume
   the schedules.

## Recover from Neon suspension

Symptoms: 503 `SERVICE_UNAVAILABLE` (`details.reason` = `DATABASE_QUOTA`), backups recorded as
failed in the job log only. Suspension is not a rollback case, and no dump is deleted by a failed run.

1. Upgrade the Neon plan (same project, no data move). The compute resumes.
2. Open `/health` and sign in.
3. Run the full maintenance (the worker accepts only an identity with `run.invoker`):

   ```bash
   W=$(gcloud run services describe tahub-worker-stg --project $P --region $R --format 'value(status.url)')
   curl -fsS -X POST "$W/internal/maintenance" -H "Authorization: Bearer $(gcloud auth print-identity-token)" \
     -H 'Content-Type: application/json' -d '{"scope":"full"}'
   ```

4. Run `tahub-ops-<env>` and `tahub-ops-refresh-<env>`, then `tahub-backup-<env>`, with
   `gcloud run jobs execute`.
5. Confirm a new `ok` row in `backup_runs`.

## When an alert mail arrives

| Subject | Meaning | Do |
|---|---|---|
| "backup skipped, upgrade Neon now" | Tonight's dump would pass 90% of the monthly Neon transfer; older dumps are kept. If it mentions deleted data, a permanent deletion is still in them | Upgrade Neon; then run the backup job |
| "Neon transfer above 90%" | A dump was taken anyway because of a permanent deletion | Upgrade Neon before 100% |
| "backup failed" | A permanent deletion is still in the kept dumps and the run failed; nothing was deleted | Read the job log (`reason`), fix, run the backup job |
| "... 70% reached" (also 80, 90, 100) | Neon transfer or compute hours, database or file storage at that share of the free limit; one mail per level and period | Upgrade before 100% (Neon), or free space (R2) |
| "the system is down because of the database" | The API answered 503 for the database; one mail per outage | "Recover from Neon suspension" above, or check the Neon console |
| "Neon / Cloudflare / Cloud Monitoring cannot be read" | The named check is not running; repeated daily while it lasts | Read the `tahub-ops` job log (`code`): `no_key` = Neon secret missing, `HTTP_401` = key revoked. A missing Cloudflare token stops the job at start instead (`ops-failed` below) |
| "Cloudflare Workers close to the daily limit" | 80,000 of 100,000 requests of the UTC day | Watch the count; the limit resets at 00:00 UTC |
| "More alert channel slots are needed" | Over 10 active Admins | Add slots in `infra/gcp/90-budget.sh` and re-run it |

A failed run without a pending deletion sends no mail from the job; the platform alert on job
failures (T-054) is what reports it.

Cloud Monitoring sends these (subject names the policy; `infra/gcp/95-observability.sh`):

| Policy | Do |
|---|---|
| `tahub-<env>-backup` | Read the log of `tahub-backup` or `tahub-restore-test` (`msg` `backup_failed`, `backup_skipped_quota`, `backup_cleanup_failed`, or `restore_test` with `result` `failed`); fix, run the job |
| `tahub-<env>-parse-p95` | Dashboard `tahub-<env>`: upload-to-result time and queue redeliveries; check the worker's instances and the queue `parse-cv` |
| `tahub-<env>-parse-failed-rate` | Dashboard: failures by reason; `PARSER_ERROR` points at the worker's log (`parse_job_error`) |
| `tahub-<env>-http-5xx` | Cloud Logging: `jsonPayload.msg="request" AND jsonPayload.status>=500`, then the `unhandled error` line with the same `requestId` |
| `tahub-<env>-ops-failed` | Read the log of `tahub-ops` / `tahub-ops-refresh`. A config error names the setting or secret. A database outage alone fails neither job (it has its own single mail) |
| `tahub-<env>-ops-silent` | No usage or outage mail is being sent. Check that `ops-hourly-<env>` is enabled and fires, then the job log; run `tahub-ops-<env>` by hand |
| `tahub-<env>-neon-usage-stale` | The 90% guard of the backup works from the last reading plus the dumps since. Get `tahub-ops` running (its log: `code`); compare with the Neon console |
| `tahub-<env>-storage-drift` | Follow "Fix storage drift" below: a read-only comparison first, then remove orphan files or repair records |

## Fix storage drift

Raised when the CV bucket and `cv_files` differed by more than 1 MiB and more than 0.5% of the
recorded bytes on two consecutive days. The worker's `storage_drift` log lines give `listedBytes`,
`recordedBytes` and `driftBytes`: positive means files without a record, negative means records
without a file. Use bash, Linux, from any directory. Nothing below downloads a CV; object names are
hashes. CV files are **not** in the database dumps: a deleted object cannot be brought back.

1. **Compare (changes nothing).** Make a temporary R2 token **Object Read only** for the CV bucket.

   ```bash
   export B=tahub-stg-cv R2_S3=https://<cloudflare-account-id>.r2.cloudflarestorage.com
   export AWS_DEFAULT_REGION=auto AWS_ACCESS_KEY_ID=<key id> AWS_SECRET_ACCESS_KEY=<secret>
   export DB=$(cat <secret dir>/db_migration_url)   # the owner's direct URL of the same environment
   work=$(mktemp -d)

   compare() {
     aws s3api list-objects-v2 --bucket "$B" --prefix cv/ --endpoint-url "$R2_S3" \
       --query 'Contents[].[Key,Size,LastModified]' --output text >"$work/listing" || return
     PGOPTIONS='-c default_transaction_read_only=on' psql "$DB" -v ON_ERROR_STOP=1 -At -F $'\t' \
       >"$work/rows" <<'SQL' || return
   SELECT storage_key, size_bytes FROM cv_files
   UNION ALL
   SELECT rendition_key, rendition_size_bytes FROM cv_files WHERE rendition_key IS NOT NULL;
   SQL
     grep '^cv/' "$work/listing" | LC_ALL=C sort >"$work/bucket.tsv"
     LC_ALL=C sort "$work/rows" >"$work/records.tsv"
     cut -f1 "$work/bucket.tsv" >"$work/bucket.keys"
     cut -f1 "$work/records.tsv" >"$work/record.keys"
     LC_ALL=C comm -23 "$work/bucket.keys" "$work/record.keys" >"$work/orphans.keys"
     LC_ALL=C comm -13 "$work/bucket.keys" "$work/record.keys" >"$work/missing.keys"
     echo "matched: $(LC_ALL=C comm -12 "$work/bucket.keys" "$work/record.keys" | wc -l)"
     wc -l "$work/record.keys" "$work/orphans.keys" "$work/missing.keys"
   }
   compare
   ```

   **Stop** if a command failed, or `matched` is 0 or far below the number of records: the bucket
   and the database are then probably not of the same environment.

2. **Files without a record** (`orphans.keys`): left by an upload or a parse that stopped half-way,
   or by a delete that maintenance is still retrying. Only those older than a day are removed, since
   a running upload or parse writes its file before its record. Replace the token by a temporary
   **Object Read & Write** one, then compare again right before deleting (the same CV uploaded again
   gets the same name):

   ```bash
   compare
   since=$(date -u -d '1 day ago' +%Y-%m-%dT%H:%M:%S)
   LC_ALL=C join -t $'\t' "$work/orphans.keys" "$work/bucket.tsv" |
     awk -F'\t' -v since="$since" '$3 < since { print $1 }' >"$work/delete.keys"
   cat "$work/delete.keys"    # read the list before the next command
   while IFS= read -r key; do
     aws s3api delete-object --bucket "$B" --key "$key" --endpoint-url "$R2_S3"
   done <"$work/delete.keys"
   ```

3. **Records without a file** (`missing.keys`). Look up one key at a time:

   ```bash
   key=cv/<sha256>.<ext>
   psql "$DB" -v ON_ERROR_STOP=1 -v key="$key" <<'SQL'
   SELECT f.id AS cv_file_id, f.mime_type, f.size_bytes, p.id AS parse_item_id, p.status,
          coalesce(a.talent_id, p.talent_id) AS talent_id
     FROM cv_files f
     LEFT JOIN applications a ON a.cv_file_id = f.id
     LEFT JOIN parse_items p ON p.cv_file_id = f.id
    WHERE f.storage_key = :'key' OR f.rendition_key = :'key';
   SQL
   ```

   Then take the first case that fits. The SQL goes to `psql "$DB" -v ON_ERROR_STOP=1 -v key="$key"`
   on standard input, as above.

   - The talent was being permanently deleted (the delete answered 503): an Admin deletes it again
     in the app. That removes the record too.
   - The key ends in `.rendition.pdf`: forget the rendition; the app then serves the original file.

     ```sql
     UPDATE cv_files SET rendition_key = NULL, rendition_size_bytes = NULL WHERE rendition_key = :'key';
     ```

   - Someone still has the very same file: `sha256sum <file>` must print the `<sha256>` of the key.
     Put it back under that key; the record then works again. Uploading it in the app does not help
     (it is taken for a duplicate).

     ```bash
     aws s3 cp <file> "s3://$B/$key" --content-type <mime_type> --endpoint-url "$R2_S3"
     ```

   - The file is gone for good: tell the talent's Recruiter, who asks the talent for the CV again
     and uploads it. Do not edit `cv_files` by hand to silence the alert (CTO decision #50): the
     record must keep its real size. The drift alert keeps firing until the CV is back; note the
     key and `size_bytes` in your ticket so the repeat mails are expected.

4. **Check and clean up.** Run the full maintenance (step 3 of "Recover from Neon suspension") and
   read the new `storage_drift` line. Then `rm -r "$work"`, delete the temporary R2 tokens and
   `unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY DB`.
