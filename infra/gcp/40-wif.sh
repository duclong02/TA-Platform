#!/usr/bin/env bash
# T-010: Workload Identity Federation for GitHub Actions (ADR-0017): no JSON key exists. Only a
# workflow of GITHUB_REPO running on refs/heads/main gets a token. Safe to re-run.
# https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID GITHUB_REPO
need_tools gcloud
[[ $GITHUB_REPO =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "GITHUB_REPO must be owner/name"

POOL=github
PROVIDER=github
MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref"
CONDITION="assertion.repository=='$GITHUB_REPO' && assertion.ref=='refs/heads/main'"

if ! exists gc iam workload-identity-pools describe "$POOL" --location global; then
  run_gc iam workload-identity-pools create "$POOL" --location global --display-name "GitHub Actions"
fi

verb=create-oidc
if exists gc iam workload-identity-pools providers describe "$PROVIDER" \
  --workload-identity-pool "$POOL" --location global; then
  verb=update-oidc
fi
run_gc iam workload-identity-pools providers "$verb" "$PROVIDER" \
  --workload-identity-pool "$POOL" --location global \
  --issuer-uri https://token.actions.githubusercontent.com \
  --attribute-mapping "$MAPPING" --attribute-condition "$CONDITION"

number=$(lookup '<PROJECT_NUMBER>' gcloud projects describe "$PROJECT_ID" --format 'value(projectNumber)')
run_gc iam service-accounts add-iam-policy-binding "$(sa_email deploy)" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$number/locations/global/workloadIdentityPools/$POOL/attribute.repository/$GITHUB_REPO"

note "GitHub variable GCP_WIF_PROVIDER=projects/$number/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER"
