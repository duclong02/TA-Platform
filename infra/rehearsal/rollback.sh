#!/usr/bin/env bash
# T-059, plan section 7.5: rollback rehearsal on staging. It goes back one release and forward
# again with the code the production rollback job runs (scripts/ci/release/cloud-run.sh) and
# `wrangler rollback`, and checks the public address after each move. If it stops half-way it rolls
# forward by itself. Keep the output: it is the rehearsal log.
#
#   infra/rehearsal/rollback.sh 2>&1 | tee rollback-rehearsal.log
#
# Needs gcloud signed in with the right to move traffic and update jobs, and wrangler signed in.
# PREVIOUS_API_REVISION, PREVIOUS_WORKER_REVISION and PREVIOUS_WORKER_VERSION override the choice.
# https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration
# https://developers.cloudflare.com/workers/wrangler/commands/workers/#rollback
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION AR_REPOSITORY CF_ACCOUNT_ID CF_WORKERS_SUBDOMAIN WORKER_NAME
staging_only
need_tools gcloud jq pnpm curl

API="tahub-api-$ENV_NAME"
WORKER="tahub-worker-$ENV_NAME"
BASE="https://$WORKER_NAME.$CF_WORKERS_SUBDOMAIN.workers.dev"
WRANGLER=(pnpm --dir "$REPO_ROOT" --filter @tahub/frontend exec wrangler)
if ((!DRY_RUN)); then export CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT_ID"; fi

stamp() { note "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

revisions() { # SERVICE, newest first
  gc run revisions list --service "$1" --region "$REGION" --sort-by '~metadata.creationTimestamp' \
    --format 'value(metadata.name)'
}
revision_sha() {
  gc run revisions describe "$1" --region "$REGION" --format json |
    jq -r '[.spec.containers[0].env[]? | select(.name == "GIT_SHA") | .value][0] // ""'
}
serving() {
  gc run services describe "$1" --region "$REGION" --format json |
    jq -r '[.status.traffic[] | select((.percent // 0) > 0)] | max_by(.percent).revisionName // ""'
}
# older SERVICE CURRENT SHA_TEST: the newest revision older than CURRENT whose GIT_SHA passes
# [[ sha SHA_TEST ]], e.g. "!= abc" or "== abc".
older() {
  local revision sha seen=0
  while IFS= read -r revision; do
    if [[ $revision == "$2" ]]; then
      seen=1
      continue
    fi
    ((seen)) || continue
    sha=$(revision_sha "$revision" </dev/null)
    case $3 in
      "!= "*) [[ $sha =~ ^[0-9a-f]{40}$ && $sha != "${3#!= }" ]] || continue ;;
      "== "*) [[ $sha == "${3#== }" ]] || continue ;;
    esac
    printf '%s' "$revision"
    return 0
  done < <(revisions "$1")
}

if ((DRY_RUN)); then
  api_now='<api-revision>' worker_now='<worker-revision>' sha_now='<sha>'
  api_old='<previous-api-revision>' worker_old='<previous-worker-revision>' sha_old='<previous-sha>'
  version_now='<worker-version>' version_old='<previous-worker-version>'
else
  api_now=$(serving "$API")
  worker_now=$(serving "$WORKER")
  sha_now=$(revision_sha "$api_now")
  api_old=${PREVIOUS_API_REVISION:-$(older "$API" "$api_now" "!= $sha_now")}
  [[ -n $api_old ]] || die "$API has no earlier release to go back to: deploy twice first"
  sha_old=$(revision_sha "$api_old")
  worker_old=${PREVIOUS_WORKER_REVISION:-$(older "$WORKER" "$worker_now" "== $sha_old")}
  [[ -n $worker_old ]] || die "$WORKER has no revision of $sha_old: set PREVIOUS_WORKER_REVISION"
  # Deployments are listed oldest first.
  deployments=$("${WRANGLER[@]}" deployments list --name "$WORKER_NAME" --json)
  version_now=$(jq -r 'last.versions | max_by(.percentage).version_id' <<<"$deployments")
  version_old=${PREVIOUS_WORKER_VERSION:-$(jq -r --arg now "$version_now" \
    '[.[].versions | max_by(.percentage).version_id | select(. != $now)] | last // ""' <<<"$deployments")}
  [[ -n $version_old ]] || die "the Worker $WORKER_NAME has no earlier version"
fi
stamp "serving: $sha_now ($api_now, $worker_now, Worker $version_now)"
stamp "previous: $sha_old ($api_old, $worker_old, Worker $version_old)"

# release COMMAND SHA API_REVISION WORKER_REVISION
release() {
  run env "ENV_NAME=$ENV_NAME" "PROJECT_ID=$PROJECT_ID" "REGION=$REGION" \
    "AR_REPOSITORY=$AR_REPOSITORY" "BASE_URL=$BASE" "SHA=$2" "API_REVISION=$3" \
    "WORKER_REVISION=$4" bash "$REPO_ROOT/scripts/ci/release/cloud-run.sh" "$1"
}
worker_to() {
  run "${WRANGLER[@]}" rollback "$1" --name "$WORKER_NAME" --message "rollback rehearsal" --yes
}
forward() {
  release rollback "$sha_now" "$api_now" "$worker_now" && worker_to "$version_now" &&
    release public-smoke "$sha_now" "$api_now" "$worker_now"
}

moved=0
finish() {
  local status=$?
  if ((moved)); then
    stamp "stopped half-way: rolling forward to $sha_now"
    forward || printf 'error: ROLL FORWARD BY HAND to %s, %s, Worker %s\n' \
      "$api_now" "$worker_now" "$version_now" >&2
  fi
  cleanup
  exit "$status"
}
trap finish EXIT

stamp "roll back"
moved=1
release rollback "$sha_old" "$api_old" "$worker_old"
worker_to "$version_old"
release public-smoke "$sha_old" "$api_old" "$worker_old"
stamp "rolled back and answering; roll forward"
forward
moved=0
stamp "rollback rehearsal passed"
