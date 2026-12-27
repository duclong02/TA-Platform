#!/usr/bin/env bash
# T-010: one service account per runtime (ADR-0012 round 3), the two invoker accounts without
# secrets (review 3) and the GitHub deploy account. Rights: 50-secrets.sh, 80-iam.sh. Safe to re-run.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID
need_tools gcloud

for name in api worker ops backup scheduler tasks deploy; do
  if ! exists gc iam service-accounts describe "$(sa_email "$name")"; then
    run_gc iam service-accounts create "tahub-$name-$ENV_NAME" \
      --display-name "TA Talent Hub $name ($ENV_NAME)"
  fi
done
