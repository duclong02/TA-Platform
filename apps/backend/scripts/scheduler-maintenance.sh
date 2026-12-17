#!/usr/bin/env bash
# T-041 scheduler wiring (ADR-0010 round 2, ADR-0017): the hourly Cloud Scheduler job that calls
# runMaintenance on the IAM-only worker with an OIDC token of tahub-scheduler-<env>. The worker
# decides itself whether the daily database part runs (MAINTENANCE_DB_HOUR, ADR-0009).
# Run by a project owner per environment (staging first; T-010 provisions the accounts):
#   apps/backend/scripts/scheduler-maintenance.sh stg <project> https://tahub-worker-stg-<hash>.a.run.app
set -euo pipefail
ENV_NAME="${1:?env (stg|prod)}"
PROJECT="${2:?project id}"
WORKER_URL="${3:?worker service URL}"
REGION="asia-southeast1"
SA="tahub-scheduler-${ENV_NAME}@${PROJECT}.iam.gserviceaccount.com"
JOB="maintenance-hourly-${ENV_NAME}"
args=(
  --project "$PROJECT" --location "$REGION"
  --schedule "0 * * * *" --time-zone "Asia/Ho_Chi_Minh"
  --uri "${WORKER_URL%/}/internal/maintenance" --http-method POST
  --headers "Content-Type=application/json" --message-body '{"scope":"auto"}'
  --oidc-service-account-email "$SA" --oidc-token-audience "${WORKER_URL%/}"
  --attempt-deadline 300s
)
if gcloud scheduler jobs describe "$JOB" --project "$PROJECT" --location "$REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "$JOB" "${args[@]}"
else
  gcloud scheduler jobs create http "$JOB" "${args[@]}"
fi
gcloud scheduler jobs describe "$JOB" --project "$PROJECT" --location "$REGION" --format='value(state,schedule,lastAttemptTime)'
