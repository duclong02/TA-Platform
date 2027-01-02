#!/usr/bin/env bash
# T-059, docs/runbooks/database-backup.md "Restore production from a dump", rehearsed on staging:
# the newest dump of the staging backups bucket is restored into the throw-away database
# tahub_rehearsal of the staging project, given its rights again, checked, and compared table by
# table with the counts recorded when the dump was taken. The database and the downloaded file are
# removed at the end. The app is not touched.
#
# Needs SECRETS_DIR/db_migration_url and a temporary R2 "Object Read only" token of the backups
# bucket in SECRETS_DIR/r2_restore_access_key_id and r2_restore_secret_access_key (delete the token
# and the files afterwards). BACKUP_DATE=YYYY-MM-DD picks another dump than the newest.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require CF_ACCOUNT_ID R2_BUCKET_BACKUPS
staging_only
need_tools aws psql pg_restore jq sed sha256sum
require_secret_file db_migration_url
require_secret_file r2_restore_access_key_id
require_secret_file r2_restore_secret_access_key

DATABASE=tahub_rehearsal
ENDPOINT="https://$CF_ACCOUNT_ID.r2.cloudflarestorage.com"
MIGRATIONS="$REPO_ROOT/apps/backend/prisma/migrations"
# The migrations that grant rights or set defaults; the list of the runbook (infra:test compares).
GRANTS=(0010_runtime_roles 0011_utc_sessions 0012_backup_runs)
PSQL=(psql -v ON_ERROR_STOP=1 --no-psqlrc -q -At)
DUMP="$WORK_DIR/rehearsal.dump"

if ((!DRY_RUN)); then
  AWS_ACCESS_KEY_ID=$(<"$(secret_path r2_restore_access_key_id)")
  AWS_SECRET_ACCESS_KEY=$(<"$(secret_path r2_restore_secret_access_key)")
  export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_DEFAULT_REGION=auto
  unset AWS_SESSION_TOKEN AWS_PROFILE
  export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
  parse_pg_url "$(secret_path db_migration_url)"
  [[ $PG_URL_DB != "$DATABASE" ]] || die "db_migration_url points at $DATABASE itself"
fi

# pg DATABASE CMD...: printed, then run as the owner.
pg() {
  local database=$1
  shift
  show "$@"
  if ((!DRY_RUN)); then with_pg "$database" "$@"; fi
}

if ((DRY_RUN)); then
  key="daily/<date>.dump"
  show aws s3api list-objects-v2 --bucket "$R2_BUCKET_BACKUPS" --prefix daily/ --endpoint-url "$ENDPOINT"
elif [[ -n ${BACKUP_DATE:-} ]]; then
  key="daily/$BACKUP_DATE.dump"
else
  key=$(aws s3api list-objects-v2 --bucket "$R2_BUCKET_BACKUPS" --prefix daily/ \
    --query 'Contents[].Key' --output text --endpoint-url "$ENDPOINT" | tr '\t' '\n' | sort | tail -n 1)
fi
[[ $key =~ ^daily/([0-9]{4}-[0-9]{2}-[0-9]{2}|\<date\>)\.dump$ ]] || die "no dump found: ${key:-empty}"
day=${BASH_REMATCH[1]}

started=$SECONDS
remove() {
  local status=$?
  if ((!DRY_RUN)); then
    with_pg "" "${PSQL[@]}" -c "DROP DATABASE IF EXISTS $DATABASE WITH (FORCE)" >/dev/null ||
      printf 'error: DROP DATABASE %s BY HAND, it holds a copy of the data\n' "$DATABASE" >&2
  fi
  cleanup # the dump is in the work directory
  exit "$status"
}
trap remove EXIT

run aws s3api get-object --bucket "$R2_BUCKET_BACKUPS" --key "$key" --endpoint-url "$ENDPOINT" "$DUMP" >/dev/null

# The record of that file, as the restore-test job chooses it: the latest good run of the date.
note "checksum and row counts recorded in backup_runs for $day"
if ((!DRY_RUN)); then
  record=$(printf "SELECT json_build_object('sha256', sha256, 'rows', table_rows) FROM backup_runs
    WHERE run_date = :'day' AND result = 'ok' AND kind IN ('dump', 'copy_unchanged')
    ORDER BY started_at DESC, id DESC LIMIT 1;\n" | with_pg "" "${PSQL[@]}" -v day="$day" -f -)
  [[ $(jq -r '.rows != null' <<<"${record:-null}") == true ]] ||
    die "backup_runs has no recorded counts for $day"
  sum=$(sha256sum "$DUMP")
  [[ ${sum%% *} == "$(jq -r .sha256 <<<"$record")" ]] ||
    die "checksum mismatch: $key is not the file that was recorded"
fi
note "empty database $DATABASE"
pg "" "${PSQL[@]}" -c "DROP DATABASE IF EXISTS $DATABASE WITH (FORCE)"
pg "" "${PSQL[@]}" -c "CREATE DATABASE $DATABASE"
pg "$DATABASE" pg_restore --no-owner --no-privileges --exit-on-error --dbname="$DATABASE" "$DUMP"

note "rights and UTC default again, from ${GRANTS[*]}"
if ((!DRY_RUN)); then
  for m in "${GRANTS[@]}"; do
    sed -n '/^DO \$\$/,/^\$\$;/p' "$MIGRATIONS/$m/migration.sql"
  done | with_pg "$DATABASE" "${PSQL[@]}" -f -
fi
pg "$DATABASE" "${PSQL[@]}" -f "$INFRA_DIR/neon/check-grants.sql"
pg "$DATABASE" "${PSQL[@]}" -f "$INFRA_DIR/neon/check-timezone.sql"

note "row counts against the record"
if ((!DRY_RUN)); then
  restored=$(with_pg "$DATABASE" "${PSQL[@]}" -f "$INFRA_DIR/rehearsal/row-counts.sql")
  jq -r 'to_entries[] | "#   \(.key) \(.value)"' <<<"$restored"
  jq -e -n --argjson a "$(jq .rows <<<"$record")" --argjson b "$restored" '$a == $b' >/dev/null ||
    die "the restored counts differ from the recorded ones: $(jq -c .rows <<<"$record") / $restored"
fi
note "restore drill passed: $key restored and checked in $((SECONDS - started)) s"
