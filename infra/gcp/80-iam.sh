#!/usr/bin/env bash
# T-010: rights of ADR-0012 round 3 (the secret readers are set by 50-secrets.sh; allUsers on the
# api by 70-run.sh). The expected result is infra/gcp/expected-rights.json; check it with
# `pnpm iam:check -- --env stg`. This script only adds: a right that should not be there shows up
# in the check, not here. Safe to re-run.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION DEPLOYER_MEMBER
need_tools gcloud

member() { printf 'serviceAccount:%s' "$(sa_email "$1")"; }
on_project() {
  run gcloud projects add-iam-policy-binding "$PROJECT_ID" --member "$1" --role "$2" \
    --condition None --quiet
}
on_service() { # SERVICE MEMBER ROLE
  run_gc run services add-iam-policy-binding "tahub-$1-$ENV_NAME" --region "$REGION" --member "$2" --role "$3"
}
on_job() { # JOB MEMBER ROLE
  run_gc run jobs add-iam-policy-binding "tahub-$1-$ENV_NAME" --region "$REGION" --member "$2" --role "$3"
}
on_account() { # ACCOUNT MEMBER ROLE
  run_gc iam service-accounts add-iam-policy-binding "$(sa_email "$1")" --member "$2" --role "$3"
}

note "tahub-worker: log and metric writer"
on_project "$(member worker)" roles/logging.logWriter
on_project "$(member worker)" roles/monitoring.metricWriter

note "tahub-ops: channel slots only, never billing"
on_project "$(member ops)" roles/monitoring.notificationChannelEditor
on_project "$(member ops)" roles/monitoring.viewer

note "tahub-api: enqueue, act as the tasks account, start the refresh job (nothing else)"
run_gc tasks queues add-iam-policy-binding parse-cv --location "$REGION" \
  --member "$(member api)" --role roles/cloudtasks.enqueuer
on_account tasks "$(member api)" roles/iam.serviceAccountUser
on_job ops-refresh "$(member api)" roles/run.invoker

note "tahub-scheduler: its four targets, no overrides"
on_service worker "$(member scheduler)" roles/run.invoker
for job in ops backup restore-test; do on_job "$job" "$(member scheduler)" roles/run.invoker; done

note "tahub-tasks: the worker only"
on_service worker "$(member tasks)" roles/run.invoker

note "deployer (the person who runs these scripts): needed to create the queue and Scheduler jobs"
for account in scheduler tasks; do on_account "$account" "$DEPLOYER_MEMBER" roles/iam.serviceAccountUser; done

note "GitHub deploy account (main.yml): deploy the two services, move the four jobs to their image"
# Push right: 40-wif.sh. Updating a job (#54) needs run.developer on it and actAs on its account:
# https://docs.cloud.google.com/run/docs/reference/iam/roles
for service in api worker; do on_service "$service" "$(member deploy)" roles/run.developer; done
for job in ops ops-refresh backup restore-test; do on_job "$job" "$(member deploy)" roles/run.developer; done
for account in api worker ops backup; do on_account "$account" "$(member deploy)" roles/iam.serviceAccountUser; done

if [[ $ENV_NAME == stg ]]; then
  require CTO_STAGING_MEMBER
  note "staging only: the CTO may act as a runtime account for API-only checks (TC-148, TC-150)"
  for account in api worker ops backup; do
    on_account "$account" "$CTO_STAGING_MEMBER" roles/iam.serviceAccountTokenCreator
  done
fi
