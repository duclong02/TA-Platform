#!/usr/bin/env bash
# The Cloud Run steps of a release, one implementation for staging (main.yml), production
# (deploy-production.yml) and the rollback rehearsal (T-010, T-059; plan section 6 and 7.5).
# Migrations run before this, in their own step, the only one that holds the migration URL.
#
#   cloud-run.sh resolve       IMAGE=<repo>:<tag> -> output image=<repo>@sha256:...
#   cloud-run.sh deploy        api and worker revisions of IMAGE, without traffic
#   cloud-run.sh smoke         the new api revision: its commit, and one request that needs the database
#   cloud-run.sh shift         traffic to the new revisions, the four jobs to the same image
#   cloud-run.sh public-smoke  the same through the public address (BASE_URL), plus the app shell
#   cloud-run.sh rollback      traffic to API_REVISION and WORKER_REVISION, jobs to the image of SHA
#
# Settings: ENV_NAME (stg|prod), PROJECT_ID, REGION, SHA (40 hex), IMAGE (by digest), BASE_URL.
# https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration
set -euo pipefail

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

need() {
  local key
  for key in "$@"; do [[ -n ${!key:-} ]] || die "$key is not set"; done
}

COMMAND=${1:-}
need ENV_NAME PROJECT_ID REGION
[[ $ENV_NAME == stg || $ENV_NAME == prod ]] || die "ENV_NAME must be stg or prod"
[[ $COMMAND == resolve || ${SHA:-} =~ ^[0-9a-f]{40}$ ]] || die "SHA must be a full commit SHA"

API="tahub-api-$ENV_NAME"
WORKER="tahub-worker-$ENV_NAME"
# Every job 70-run.sh runs on the backend image (decision #54); the staging probes are not among them.
JOBS=("tahub-ops-$ENV_NAME" "tahub-ops-refresh-$ENV_NAME" "tahub-backup-$ENV_NAME"
  "tahub-restore-test-$ENV_NAME")
TAG="sha-${SHA:0:12}"
NOBODY='{"email":"smoke@example.invalid"}' # no such user: nothing is sent (BE-002 AC2)

gc() { gcloud "$@" --project "$PROJECT_ID" --region "$REGION" --quiet; }
service_json() { gc run services describe "$1" --format json; }
digest_of() {
  gcloud artifacts docker images describe "$1" --project "$PROJECT_ID" \
    --format 'value(image_summary.digest)'
}
output() { if [[ -n ${GITHUB_OUTPUT:-} ]]; then echo "$1" >>"$GITHUB_OUTPUT"; fi; }
summary() {
  echo "$1"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then echo "$1" >>"$GITHUB_STEP_SUMMARY"; fi
}

need_digest() {
  [[ ${IMAGE:-} =~ @sha256:[0-9a-f]{64}$ ]] || die "IMAGE must be <repository>@sha256:<digest>"
}

# Reads curl options from stdin (-K -), so a header holding a secret is on no command line.
fetch() { curl -sS --retry 5 --retry-all-errors --max-time 60 -K - "$@"; }

# check BASE_URL ORIGIN [CURL_CONFIG]: getHealth answers for SHA (no database call), and a sign-in
# link request, which writes to the database, is accepted.
check() {
  local base=$1 origin=$2 config=${3:-} body="" status tries=0
  # A traffic move takes a moment to reach every request: ask again for about a minute.
  until body=$(fetch -f "$base/api/v1/health" <<<"$config") &&
    jq -e --arg sha "$SHA" '.status == "ok" and .version == $sha' <<<"$body" >/dev/null; do
    ((++tries < 10)) || die "getHealth is not ok for $SHA: ${body:-no answer}"
    sleep 6
  done
  status=$(fetch -o /dev/null -w '%{http_code}' -H "Origin: $origin" \
    -H 'Content-Type: application/json' --data "$NOBODY" "$base/api/v1/auth/sign-in-links" \
    <<<"$config") || true
  [[ $status == 202 ]] || die "sign-in link request answered ${status:-nothing}, expected 202"
}

# jobs_to IMAGE: after the services, so that no job is ahead of or behind them.
jobs_to() {
  local job
  for job in "${JOBS[@]}"; do gc run jobs update "$job" --image "$1"; done
}

serving() {
  service_json "$1" |
    jq -r '[.status.traffic[] | select((.percent // 0) > 0)] | max_by(.percent).revisionName // ""'
}

case $COMMAND in
  resolve)
    need IMAGE
    digest=$(digest_of "$IMAGE")
    [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || die "no digest for $IMAGE"
    echo "$IMAGE is $digest"
    output "image=${IMAGE%:*}@$digest"
    ;;
  deploy)
    need_digest
    # GIT_SHA is set here, not baked in: an image retagged for a new commit keeps its old layers.
    for service in "$API" "$WORKER"; do
      gcloud run deploy "$service" --image "$IMAGE" --no-traffic --tag "$TAG" \
        --update-env-vars "GIT_SHA=$SHA" --project "$PROJECT_ID" --region "$REGION" --quiet
    done
    ;;
  smoke)
    described=$(service_json "$API")
    url=$(jq -r --arg t "$TAG" '[.status.traffic[] | select(.tag == $t) | .url][0] // ""' <<<"$described")
    [[ -n $url ]] || die "no URL for revision tag $TAG"
    origin=$(jq -r '[.spec.template.spec.containers[0].env[] | select(.name == "FRONTEND_ORIGIN") | .value][0] // ""' \
      <<<"$described")
    [[ -n $origin ]] || die "no FRONTEND_ORIGIN on $API"
    # tahub-smoke-<env> holds the current proxy key and nothing else (decisions #36, #55).
    secret=${SMOKE_SECRET:-tahub-smoke-$ENV_NAME}
    key=$(gcloud secrets versions access latest --secret "$secret" --project "$PROJECT_ID")
    [[ -n $key ]] || die "$secret is empty"
    if [[ -n ${GITHUB_ACTIONS:-} ]]; then echo "::add-mask::$key"; fi
    check "$url" "$origin" "header = \"X-Proxy-Auth: $key\""
    echo "smoke: revision $TAG of $API answers for $SHA and reaches the database"
    ;;
  shift)
    need_digest
    api_before=$(serving "$API")
    worker_before=$(serving "$WORKER")
    sha_before=""
    if [[ -n ${BASE_URL:-} ]]; then
      sha_before=$(curl -sS --max-time 60 "$BASE_URL/api/v1/health" 2>/dev/null |
        jq -r '.version // ""' 2>/dev/null || true)
    fi
    summary "Before this release (the inputs of a rollback):"
    summary "  sha: ${sha_before:-unknown}"
    summary "  api_revision: $api_before"
    summary "  worker_revision: $worker_before"
    for service in "$API" "$WORKER"; do
      gc run services update-traffic "$service" --to-tags "$TAG=100"
    done
    jobs_to "$IMAGE"
    ;;
  public-smoke)
    need BASE_URL
    check "$BASE_URL" "$BASE_URL"
    status=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 60 "$BASE_URL/health") || true
    [[ $status == 200 ]] || die "$BASE_URL/health answered ${status:-nothing}"
    echo "public smoke: $BASE_URL serves the app and $SHA"
    ;;
  rollback)
    need AR_REPOSITORY API_REVISION WORKER_REVISION
    [[ $API_REVISION =~ ^$API-[a-z0-9-]+$ ]] || die "API_REVISION is not a revision of $API"
    [[ $WORKER_REVISION =~ ^$WORKER-[a-z0-9-]+$ ]] || die "WORKER_REVISION is not a revision of $WORKER"
    # The jobs go back to the image that was released as SHA (the tag the release gave it).
    repository="$REGION-docker.$(printf '%s.%s' pkg dev)/$PROJECT_ID/$AR_REPOSITORY/backend"
    digest=$(digest_of "$repository:$SHA")
    [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || die "no image of $SHA in $AR_REPOSITORY"
    gc run services update-traffic "$API" --to-revisions "$API_REVISION=100"
    gc run services update-traffic "$WORKER" --to-revisions "$WORKER_REVISION=100"
    jobs_to "$repository@$digest"
    summary "Rolled back $ENV_NAME to $SHA ($API_REVISION, $WORKER_REVISION)"
    ;;
  *) die "unknown command: ${COMMAND:-none}" ;;
esac
