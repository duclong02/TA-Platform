#!/usr/bin/env bash
# T-010, T-059: the GitHub variables and environment secrets that the release workflows read
# (docs/harness/BRANCH-PROTECTION.md sections 4-5). Needs `gh auth login` with admin on the
# repository and the environment (`staging` or `production`) already made. Secrets go to gh on
# stdin. Safe to re-run.
#   stg   repository variables and `staging` secrets (main.yml); STAGING_DEPLOY_ENABLED by hand
#   prod  `production` variables and secrets, all named PROD_* (deploy-production.yml): that job
#         also reads the staging variables, and a missing value must never fall back to staging's.
#         PROD_DEPLOY_ENABLED by hand (docs/runbooks/release.md).
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION AR_REPOSITORY GITHUB_REPO CF_ACCOUNT_ID CF_WORKERS_SUBDOMAIN WORKER_NAME
need_tools gh gcloud
require_secret_file db_migration_url

number=$(lookup '<PROJECT_NUMBER>' gcloud projects describe "$PROJECT_ID" --format 'value(projectNumber)')
if [[ $ENV_NAME == prod ]]; then
  environment=production prefix=PROD_ variable_scope=(--env production)
else
  environment=staging prefix='' variable_scope=()
fi
variable() { run gh variable set "$prefix$1" --repo "$GITHUB_REPO" "${variable_scope[@]}" --body "$2"; }

variable GCP_WIF_PROVIDER "projects/$number/locations/global/workloadIdentityPools/github/providers/github"
variable GCP_DEPLOY_SERVICE_ACCOUNT "$(sa_email deploy)"
variable GCP_PROJECT_ID "$PROJECT_ID"
variable GCP_REGION "$REGION"
variable GCP_AR_REPOSITORY "$AR_REPOSITORY"
base_url="https://$WORKER_NAME.$CF_WORKERS_SUBDOMAIN.workers.dev"
if [[ $ENV_NAME == prod ]]; then
  variable BASE_URL "$base_url" # the smoke secret's name, tahub-smoke-prod, is in the workflow
else
  variable STAGING_PROXY_AUTH_SECRET "tahub-smoke-$ENV_NAME"
  variable STAGING_BASE_URL "$base_url"
fi
variable CLOUDFLARE_ACCOUNT_ID "$CF_ACCOUNT_ID"

# secret NAME FILE
secret() {
  show gh secret set "$prefix$1" --repo "$GITHUB_REPO" --env "$environment"
  if ((!DRY_RUN)); then
    printf '%s' "$(<"$(secret_path "$2")")" |
      gh secret set "$prefix$1" --repo "$GITHUB_REPO" --env "$environment"
  fi
}
secret MIGRATION_DATABASE_URL db_migration_url
# A token limited to the Worker can only be made once the Worker exists (cloudflare/worker.sh), and
# this script must run before that (the first image needs the variables): run it again afterwards.
if ((DRY_RUN)) || [[ -s $(secret_path cf_deploy_token) ]]; then
  secret CLOUDFLARE_API_TOKEN cf_deploy_token
else
  note "${prefix}CLOUDFLARE_API_TOKEN not set yet ($(secret_path cf_deploy_token) is missing): add it and re-run"
fi
