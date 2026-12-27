#!/usr/bin/env bash
# T-010: Docker repository in the Singapore region that keeps the 3 newest images (ADR-0011).
# Safe to re-run.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION AR_REPOSITORY
need_tools gcloud

if ! exists gc artifacts repositories describe "$AR_REPOSITORY" --location "$REGION"; then
  run_gc artifacts repositories create "$AR_REPOSITORY" \
    --location "$REGION" --repository-format docker --description "TA Talent Hub backend images"
fi
run_gc artifacts repositories set-cleanup-policies "$AR_REPOSITORY" --location "$REGION" \
  --policy "$INFRA_DIR/gcp/artifact-registry-cleanup-policy.json" --no-dry-run
