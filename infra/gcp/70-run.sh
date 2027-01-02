#!/usr/bin/env bash
# T-010: Cloud Run services (ADR-0011) and jobs (ADR-0012), one account and one mounted secret per
# runtime. Safe to re-run: without IMAGE_TAG the deployed image is kept.
#
#   IMAGE_TAG=<git sha pushed by main.yml> infra/gcp/70-run.sh
#
# The jobs ops and ops-refresh are T-070's, backup and restore-test T-053's. All their Scheduler
# jobs stay paused until listed in ENABLED_SCHEDULES (85-scheduler.sh), after they were proven on
# staging.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION AR_REPOSITORY CF_ACCOUNT_ID CF_WORKERS_SUBDOMAIN WORKER_NAME \
  R2_BUCKET_CV R2_BUCKET_BACKUPS R2_BUCKET_OPS APP_ENV EMAIL_FROM NEON_PROJECT_ID
need_tools gcloud jq

API="tahub-api-$ENV_NAME"
WORKER="tahub-worker-$ENV_NAME"
IMAGE_REPO="$REGION-docker.pkg.dev/$PROJECT_ID/$AR_REPOSITORY/backend"
FRONTEND_ORIGIN="https://$WORKER_NAME.$CF_WORKERS_SUBDOMAIN.workers.dev"
ADMIN_BOOTSTRAP_NAME=${ADMIN_BOOTSTRAP_NAME:-Admin}
require_secret_file admin_bootstrap_email

# The image to deploy: IMAGE_TAG, else what the api service runs now.
if [[ -n $IMAGE_TAG ]]; then
  IMAGE="$IMAGE_REPO:$IMAGE_TAG"
else
  IMAGE=$(lookup "$IMAGE_REPO:<IMAGE_TAG>" gcloud run services describe "$API" --region "$REGION" \
    --project "$PROJECT_ID" --format 'value(spec.template.spec.containers[0].image)' 2>/dev/null || true)
  [[ -n $IMAGE ]] || die "no image yet: set IMAGE_TAG to the git SHA that main.yml pushed"
  if [[ $IMAGE == *@sha256:* ]]; then
    # The release workflows deploy by digest, which says nothing about the commit: keep GIT_SHA.
    described=$(lookup '{}' gcloud run services describe "$API" --region "$REGION" \
      --project "$PROJECT_ID" --format json)
    IMAGE_TAG=$(jq -r '[.spec.template.spec.containers[0].env[]? | select(.name == "GIT_SHA") | .value][0] // ""' \
      <<<"$described")
    [[ -n $IMAGE_TAG ]] || die "no GIT_SHA on $API: set IMAGE_TAG to the git SHA of its image"
  else
    IMAGE_TAG=${IMAGE##*:}
  fi
fi

# env_file OUT SERVICE KEY=VALUE...: the service's whole environment as YAML (JSON is YAML).
env_file() {
  local out=$1 service=$2 pair
  shift 2
  printf '{}' >"$out"
  for pair in "$@"; do
    note "env $service $pair"
    jq -c --arg k "${pair%%=*}" --arg v "${pair#*=}" '. + {($k): $v}' "$out" >"$out.next"
    mv "$out.next" "$out"
  done
}

common=("APP_ENV=$APP_ENV" "GIT_SHA=$IMAGE_TAG" "FRONTEND_ORIGIN=$FRONTEND_ORIGIN"
  "R2_ACCOUNT_ID=$CF_ACCOUNT_ID" "STORAGE_BUCKET=$R2_BUCKET_CV")

# service NAME RUNTIME ENV_FILE FLAGS...
service() {
  local name=$1 runtime=$2 vars=$3
  shift 3
  run_gc run deploy "$name" --image "$IMAGE" --region "$REGION" \
    --service-account "$(sa_email "$runtime")" \
    --set-secrets "/secrets/$runtime.json=tahub-$runtime-$ENV_NAME:latest" \
    --env-vars-file "$vars" \
    --port 8080 --min-instances 0 --max-instances 3 --cpu-boost --cpu-throttling \
    --execution-environment gen2 "$@"
  # main.yml pins traffic to a tagged revision; without this a re-run would not take effect.
  run_gc run services update-traffic "$name" --region "$REGION" --to-latest
}

service_url() {
  lookup "https://$1-<hash>.a.run.app" gcloud run services describe "$1" --region "$REGION" \
    --project "$PROJECT_ID" --format 'value(status.url)'
}

# --- worker first: the api needs its URL ---
env_file "$WORK_DIR/worker.yaml" "$WORKER" "${common[@]}" ROLE=worker SECRETS_FILE=/secrets/worker.json
service "$WORKER" worker "$WORK_DIR/worker.yaml" --no-allow-unauthenticated \
  --concurrency 1 --cpu 2 --memory 2Gi --timeout 180
worker_url=$(service_url "$WORKER")

api_env=("${common[@]}" ROLE=api SECRETS_FILE=/secrets/api.json
  "EMAIL_FROM=$EMAIL_FROM" "ADMIN_BOOTSTRAP_NAME=$ADMIN_BOOTSTRAP_NAME"
  "CLOUD_TASKS_QUEUE=projects/$PROJECT_ID/locations/$REGION/queues/parse-cv"
  "PARSE_JOB_URL=$worker_url/internal/parse-jobs"
  "CLOUD_TASKS_SERVICE_ACCOUNT=$(sa_email tasks)")
# The api starts the refresh job after a user change only once that job exists (T-070).
if [[ " ${ENABLED_SCHEDULES//,/ } " == *" ops-hourly "* ]]; then
  api_env+=("OPS_REFRESH_JOB=projects/$PROJECT_ID/locations/$REGION/jobs/tahub-ops-refresh-$ENV_NAME")
fi
env_file "$WORK_DIR/api.yaml" "$API" "${api_env[@]}"
# The first Admin's email is a secret value (Q-067): from its file into the YAML, never printed.
note "env $API ADMIN_BOOTSTRAP_EMAIL=<from $(secret_path admin_bootstrap_email)>"
if ((!DRY_RUN)); then
  jq -c --rawfile v "$(secret_path admin_bootstrap_email)" \
    '. + {ADMIN_BOOTSTRAP_EMAIL: ($v | sub("[\r\n]+$"; ""))}' "$WORK_DIR/api.yaml" >"$WORK_DIR/api.next"
  mv "$WORK_DIR/api.next" "$WORK_DIR/api.yaml"
fi
service "$API" api "$WORK_DIR/api.yaml" --allow-unauthenticated \
  --concurrency 40 --cpu 1 --memory 2Gi

# --- jobs ---
# Jobs always run on the second generation (no flag):
# https://docs.cloud.google.com/run/docs/configuring/execution-environments
# job NAME RUNTIME ENV FLAGS...
job() {
  local name=$1 runtime=$2 vars=$3
  shift 3
  run_gc run jobs deploy "$name" --image "$IMAGE" --region "$REGION" \
    --service-account "$(sa_email "$runtime")" \
    --set-secrets "/secrets/$runtime.json=tahub-$runtime-$ENV_NAME:latest" \
    --set-env-vars "$vars" "$@"
}
job_env() { printf 'APP_ENV=%s,SECRETS_FILE=/secrets/%s.json,R2_ACCOUNT_ID=%s' "$APP_ENV" "$1" "$CF_ACCOUNT_ID"; }

# Settings with spaces or commas (EMAIL_FROM) go through a file, as for the services.
# vars_job NAME RUNTIME VARS_FILE ENTRY FLAGS...
vars_job() {
  local name=$1 runtime=$2 vars=$3 entry=$4
  shift 4
  run_gc run jobs deploy "$name" --image "$IMAGE" --region "$REGION" \
    --service-account "$(sa_email "$runtime")" \
    --set-secrets "/secrets/$runtime.json=tahub-$runtime-$ENV_NAME:latest" \
    --env-vars-file "$vars" --command "node,$entry" --max-retries 0 "$@"
}

# Two definitions whose mode is fixed here; nobody may override it (ADR-0012 review 3, R3-02).
# No retries: a retry would wake the database again in the same hour; the next run does the work.
env_file "$WORK_DIR/ops.yaml" "tahub-ops-$ENV_NAME" "APP_ENV=$APP_ENV" \
  SECRETS_FILE=/secrets/ops.json "R2_ACCOUNT_ID=$CF_ACCOUNT_ID" "OPS_BUCKET=$R2_BUCKET_OPS" \
  "EMAIL_FROM=$EMAIL_FROM" "NEON_PROJECT_ID=$NEON_PROJECT_ID" "GCP_PROJECT_ID=$PROJECT_ID"
for pair in ops=hourly ops-refresh=refresh; do
  vars_job "tahub-${pair%=*}-$ENV_NAME" ops "$WORK_DIR/ops.yaml" dist/jobs/ops/main.js \
    --cpu 1 --memory 512Mi --task-timeout 120s --args="--mode=${pair#*=}"
done
# Backup and restore test (T-053) share the `backup` account and secret. A job's file system is
# memory, so the dump, and for the restore test the whole restored database, count against --memory:
# https://docs.cloud.google.com/run/docs/configuring/jobs/memory-limits
# No retries: a failed backup is retried the next night, not by another pg_dump (Neon egress) and
# another alert mail.
env_file "$WORK_DIR/backup.yaml" "tahub-backup-$ENV_NAME" "APP_ENV=$APP_ENV" \
  SECRETS_FILE=/secrets/backup.json "R2_ACCOUNT_ID=$CF_ACCOUNT_ID" \
  "BACKUP_BUCKET=$R2_BUCKET_BACKUPS" "OPS_BUCKET=$R2_BUCKET_OPS" "EMAIL_FROM=$EMAIL_FROM"
vars_job "tahub-backup-$ENV_NAME" backup "$WORK_DIR/backup.yaml" dist/jobs/backup/main.js --cpu 1 --memory 1Gi --task-timeout 30m
vars_job "tahub-restore-test-$ENV_NAME" backup "$WORK_DIR/backup.yaml" dist/jobs/restore-test/main.js \
  --cpu 1 --memory 2Gi --task-timeout 60m

# --- staging only: identity probes (TEST_PLAN section 11.3 item 11; TC-148, TC-149) ---
if [[ $ENV_NAME == stg ]]; then
  require BILLING_ACCOUNT
  for runtime in api worker ops backup; do
    vars=$(job_env "$runtime")
    vars+=",STORAGE_BUCKET=$R2_BUCKET_CV,PROBE_BACKUPS_BUCKET=$R2_BUCKET_BACKUPS"
    vars+=",PROBE_OPS_BUCKET=$R2_BUCKET_OPS,PROBE_PROJECT_ID=$PROJECT_ID,PROBE_REGION=$REGION"
    vars+=",PROBE_BILLING_ACCOUNT=$BILLING_ACCOUNT,PROBE_NEON_PROJECT_ID=$NEON_PROJECT_ID"
    job "tahub-probe-$runtime-$ENV_NAME" "$runtime" "$vars" --max-retries 0 \
      --command node,dist/probes/main.js --args="--probe=$runtime"
  done
fi
