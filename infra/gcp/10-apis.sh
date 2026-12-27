#!/usr/bin/env bash
# T-010: the Google Cloud APIs the environment needs. Safe to re-run.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID
need_tools gcloud

run_gc services enable \
  run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  cloudtasks.googleapis.com cloudscheduler.googleapis.com iam.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com \
  serviceusage.googleapis.com logging.googleapis.com monitoring.googleapis.com \
  billingbudgets.googleapis.com cloudbilling.googleapis.com
