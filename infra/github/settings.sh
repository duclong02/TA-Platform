#!/usr/bin/env bash
# T-010: the GitHub variables and `staging` environment secrets that main.yml reads
# (docs/harness/BRANCH-PROTECTION.md sections 4-5). Needs `gh auth login` with admin on the
# repository and the environment `staging` restricted to main. Secrets go to gh on stdin.
# STAGING_DEPLOY_ENABLED is set by hand at the end of the runbook. Safe to re-run.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION AR_REPOSITORY GITHUB_REPO CF_ACCOUNT_ID CF_WORKERS_SUBDOMAIN WORKER_NAME
need_tools gh gcloud
[[ $ENV_NAME == stg ]] || die "staging only (production has its own workflow, T-059)"
require_secret_file db_migration_url

number=$(lookup '<PROJECT_NUMBER>' gcloud projects describe "$PROJECT_ID" --format 'value(projectNumber)')
variable() { run gh variable set "$1" --repo "$GITHUB_REPO" --body "$2"; }

variable GCP_WIF_PROVIDER "projects/$number/locations/global/workloadIdentityPools/github/providers/github"
variable GCP_DEPLOY_SERVICE_ACCOUNT "$(sa_email deploy)"
variable GCP_PROJECT_ID "$PROJECT_ID"
variable GCP_REGION "$REGION"
variable GCP_AR_REPOSITORY "$AR_REPOSITORY"
variable STAGING_RUN_JOBS "tahub-ops-$ENV_NAME tahub-ops-refresh-$ENV_NAME"
variable STAGING_PROXY_AUTH_SECRET "tahub-smoke-$ENV_NAME"
variable STAGING_BASE_URL "https://$WORKER_NAME.$CF_WORKERS_SUBDOMAIN.workers.dev"
variable CLOUDFLARE_ACCOUNT_ID "$CF_ACCOUNT_ID"

# secret NAME FILE
secret() {
  show gh secret set "$1" --repo "$GITHUB_REPO" --env staging
  if ((!DRY_RUN)); then
    printf '%s' "$(<"$(secret_path "$2")")" | gh secret set "$1" --repo "$GITHUB_REPO" --env staging
  fi
}
secret MIGRATION_DATABASE_URL db_migration_url
# A token limited to the Worker can only be made once the Worker exists (cloudflare/worker.sh), and
# this script must run before that (the first image needs the variables): run it again afterwards.
if ((DRY_RUN)) || [[ -s $(secret_path cf_deploy_token) ]]; then
  secret CLOUDFLARE_API_TOKEN cf_deploy_token
else
  note "CLOUDFLARE_API_TOKEN not set yet ($(secret_path cf_deploy_token) is missing): add it and re-run"
fi
