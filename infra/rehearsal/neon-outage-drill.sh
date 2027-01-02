#!/usr/bin/env bash
# T-059, ADR-0012 "SQLSTATE 53000": a SIMULATED Neon suspension on staging, and the recovery.
# The api and the worker are refused by the database (connection limit 0 for their role
# tahub_app, and their sessions ended); everything is put back on exit, also after a failure.
# What it shows: 503 SERVICE_UNAVAILABLE with DATABASE_UNAVAILABLE on three different minutes (the
# outage mail needs that, CTO #45), getHealth still 200, then the recovery steps of
# docs/runbooks/database-backup.md. What it cannot show: a real quota stop answers SQLSTATE 53000
# (DATABASE_QUOTA, immediate mail); that path is proven by TC-136 locally only.
#
# Needs SECRETS_DIR/db_migration_url, and gcloud signed in with the right to run the jobs and call
# the worker.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION CF_WORKERS_SUBDOMAIN WORKER_NAME
staging_only
need_tools psql curl jq gcloud
require_secret_file db_migration_url

BASE="https://$WORKER_NAME.$CF_WORKERS_SUBDOMAIN.workers.dev"
ATTEMPTS=${DRILL_ATTEMPTS:-6}
INTERVAL=${DRILL_INTERVAL_SECONDS:-60} # above the pool's 10 s idle timeout
PSQL=(psql -v ON_ERROR_STOP=1 --no-psqlrc -q -At)

stamp() { note "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }
sql() { # SQL on stdin, as the owner
  local text
  text=$(cat)
  printf '#   %s\n' "${text//$'\n'/$'\n'#   }"
  if ((!DRY_RUN)); then printf '%s\n' "$text" | with_pg "" "${PSQL[@]}" -f -; fi
}
# signin: "<status> <reason>" of a sign-in link request for nobody (no mail is sent).
signin() {
  local out="$WORK_DIR/answer" status
  status=$(curl -sS -o "$out" -w '%{http_code}' --max-time 60 -H "Origin: $BASE" \
    -H 'Content-Type: application/json' --data '{"email":"smoke@example.invalid"}' \
    "$BASE/api/v1/auth/sign-in-links") || true
  printf '%s %s' "$status" "$(jq -r '.details.reason // ""' "$out" 2>/dev/null || true)"
}
# wait_for_202: the api is back.
wait_for_202() {
  local i answer
  for ((i = 0; i < 12; i++)); do
    answer=$(signin)
    [[ $answer == "202 "* ]] && return 0
    sleep 5
  done
  die "the api does not answer 202 again: $answer"
}

if ((!DRY_RUN)); then
  parse_pg_url "$(secret_path db_migration_url)"
  answer=$(signin)
  [[ $answer == "202 "* ]] || die "staging is not healthy before the drill: $answer"
  limit=$(with_pg "" "${PSQL[@]}" -c "SELECT rolconnlimit FROM pg_roles WHERE rolname = 'tahub_app'")
  [[ $limit =~ ^-?[0-9]+$ ]] || die "the role tahub_app was not found"
else
  limit=-1
fi

blocked=0
restore_role() {
  sql <<SQL
ALTER ROLE tahub_app CONNECTION LIMIT $limit;
SQL
  blocked=0
}
finish() {
  local status=$?
  if ((blocked)); then
    restore_role ||
      printf 'error: RUN BY HAND: ALTER ROLE tahub_app CONNECTION LIMIT %s;\n' "$limit" >&2
  fi
  cleanup
  exit "$status"
}
trap finish EXIT

stamp "outage begins"
blocked=1
sql <<'SQL'
ALTER ROLE tahub_app CONNECTION LIMIT 0;
SQL
# Open sessions (also those the pooler keeps) survive the limit. The owner may end them only as a
# member with INHERIT; the membership is given back at once.
# https://www.postgresql.org/docs/17/functions-admin.html#FUNCTIONS-ADMIN-SIGNAL
sql <<'SQL'
GRANT tahub_app TO CURRENT_USER WITH INHERIT TRUE;
SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE usename = 'tahub_app';
REVOKE tahub_app FROM CURRENT_USER;
SQL

if ((!DRY_RUN)); then
  minutes=""
  seen=0
  for ((i = 0; i < ATTEMPTS; i++)); do
    answer=$(signin)
    stamp "sign-in link request: $answer"
    if [[ $answer == "503 DATABASE_UNAVAILABLE" ]]; then
      minute=$(date -u +%H%M)
      if [[ " $minutes " != *" $minute "* ]]; then
        minutes+=" $minute"
        seen=$((seen + 1))
      fi
    fi
    ((seen >= 3)) && break
    sleep "$INTERVAL"
  done
  [[ $seen -ge 1 ]] || die "no 503 DATABASE_UNAVAILABLE: last answer $answer (a finding: record it)"
  health=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 60 "$BASE/api/v1/health") || true
  stamp "getHealth during the outage: $health"
  [[ $health == 200 ]] || die "getHealth must not depend on the database"
  ((seen >= 3)) || die "503 on only $seen minute(s): raise DRILL_ATTEMPTS"
fi

stamp "the database is back (the real case: upgrade the Neon plan)"
restore_role
if ((!DRY_RUN)); then wait_for_202; fi
stamp "api answers 202 again"

stamp "recovery: full maintenance, ops, ops-refresh, backup"
worker_url=$(lookup "https://tahub-worker-$ENV_NAME-<hash>.a.run.app" gcloud run services describe \
  "tahub-worker-$ENV_NAME" --region "$REGION" --project "$PROJECT_ID" --format 'value(status.url)')
show curl -fsS -X POST "$worker_url/internal/maintenance" --data '{"scope":"full"}'
if ((!DRY_RUN)); then
  printf 'header = "Authorization: Bearer %s"\n' "$(gcloud auth print-identity-token)" |
    curl -fsS -K - -X POST -H 'Content-Type: application/json' --data '{"scope":"full"}' \
      "$worker_url/internal/maintenance" >/dev/null
fi
for job in ops ops-refresh backup; do
  run_gc run jobs execute "tahub-$job-$ENV_NAME" --region "$REGION" --wait
done

stamp "the last backup runs"
sql <<'SQL'
SELECT run_date, kind, result, started_at FROM backup_runs ORDER BY started_at DESC LIMIT 3;
SQL
stamp "drill done. Check by hand: exactly one outage mail reaches each active Admin (TC-136), by the"
stamp "next ops-hourly run at the latest (the log-based metric lags by a few minutes)"
