#!/usr/bin/env bash
# T-010: the four Cloud Scheduler jobs (ADR-0012, ADR-0017), all as tahub-scheduler-<env>, times in
# Asia/Ho_Chi_Minh. A job whose target is not built yet is created paused (ENABLED_SCHEDULES).
# Safe to re-run. https://docs.cloud.google.com/run/docs/execute/jobs-on-schedule
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION ENABLED_SCHEDULES
need_tools gcloud

SCHEDULER=$(sa_email scheduler)
worker_url=$(lookup "https://tahub-worker-$ENV_NAME-<hash>.a.run.app" gcloud run services describe \
  "tahub-worker-$ENV_NAME" --region "$REGION" --project "$PROJECT_ID" --format 'value(status.url)')
job_url() {
  printf 'https://run.googleapis.com/v2/projects/%s/locations/%s/jobs/tahub-%s-%s:run' \
    "$PROJECT_ID" "$REGION" "$1" "$ENV_NAME"
}

# schedule_job NAME CRON BODY FLAGS...
schedule_job() {
  local name="$1-$ENV_NAME" base=$1 cron=$2 body=$3 verb=create headers=--headers state
  shift 3
  if exists gc scheduler jobs describe "$name" --location "$REGION"; then
    verb=update
    headers=--update-headers # `update http` has no --headers
  fi
  run_gc scheduler jobs "$verb" http "$name" --location "$REGION" \
    --schedule "$cron" --time-zone Asia/Ho_Chi_Minh --http-method POST \
    "$headers" Content-Type=application/json --message-body "$body" "$@"
  state=$(lookup ENABLED gcloud scheduler jobs describe "$name" --location "$REGION" \
    --project "$PROJECT_ID" --format 'value(state)')
  if [[ " ${ENABLED_SCHEDULES//,/ } " == *" $base "* ]]; then
    if [[ $state == PAUSED ]]; then run_gc scheduler jobs resume "$name" --location "$REGION"; fi
  elif [[ $state == ENABLED ]]; then
    run_gc scheduler jobs pause "$name" --location "$REGION"
  fi
}

schedule_job maintenance-hourly '0 * * * *' '{"scope":"auto"}' \
  --uri "$worker_url/internal/maintenance" --oidc-service-account-email "$SCHEDULER" \
  --oidc-token-audience "$worker_url" --attempt-deadline 300s
schedule_job ops-hourly '0 * * * *' '{}' \
  --uri "$(job_url ops)" --oauth-service-account-email "$SCHEDULER"
schedule_job backup-daily '0 2 * * *' '{}' \
  --uri "$(job_url backup)" --oauth-service-account-email "$SCHEDULER"
schedule_job restore-test-monthly '0 3 1 * *' '{}' \
  --uri "$(job_url restore-test)" --oauth-service-account-email "$SCHEDULER"
