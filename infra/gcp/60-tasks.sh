#!/usr/bin/env bash
# T-010: Cloud Tasks queue `parse-cv` with the start values of ADR-0009 (the 150 s dispatch
# deadline is set per task by the api). Measured values replace them after T-073. Safe to re-run.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION
need_tools gcloud

verb=create
if exists gc tasks queues describe parse-cv --location "$REGION"; then verb=update; fi
run_gc tasks queues "$verb" parse-cv --location "$REGION" \
  --max-attempts 3 --min-backoff 5s --max-backoff 30s --max-concurrent-dispatches 3
