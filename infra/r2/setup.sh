#!/usr/bin/env bash
# T-010: the private R2 buckets (ADR-0005), CORS of the CV bucket (ADR-0010) and the lifecycle
# rules: CV incoming/ 2 days, backups daily/ 45 days backstop (ADR-0012 R3-01). Safe to re-run.
#
# Buckets are created with wrangler (`wrangler login` first); CORS and lifecycle go through the S3
# API with a temporary "Admin Read & Write" R2 token in SECRETS_DIR/r2_admin_access_key_id and
# r2_admin_secret_access_key (delete the token afterwards). No runtime token may change them.
# https://developers.cloudflare.com/r2/api/s3/api/
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require CF_ACCOUNT_ID CF_WORKERS_SUBDOMAIN WORKER_NAME R2_BUCKET_CV R2_BUCKET_BACKUPS R2_BUCKET_OPS
need_tools aws jq pnpm
require_secret_file r2_admin_access_key_id
require_secret_file r2_admin_secret_access_key

ENDPOINT="https://$CF_ACCOUNT_ID.r2.cloudflarestorage.com"
WRANGLER=(pnpm --dir "$REPO_ROOT" --filter @tahub/frontend exec wrangler)

if ((!DRY_RUN)); then
  # In the environment of this script and its children only; never on a command line.
  AWS_ACCESS_KEY_ID=$(<"$(secret_path r2_admin_access_key_id)")
  AWS_SECRET_ACCESS_KEY=$(<"$(secret_path r2_admin_secret_access_key)")
  export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT_ID"
  export AWS_DEFAULT_REGION=auto
  unset AWS_SESSION_TOKEN AWS_PROFILE
  # R2 does not accept the extra checksum headers newer AWS CLIs add by default.
  export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
fi

s3() { run aws s3api "$@" --endpoint-url "$ENDPOINT"; }

for bucket in "$R2_BUCKET_CV" "$R2_BUCKET_BACKUPS" "$R2_BUCKET_OPS"; do
  if ! exists aws s3api head-bucket --bucket "$bucket" --endpoint-url "$ENDPOINT"; then
    run "${WRANGLER[@]}" r2 bucket create "$bucket" --location apac
  fi
  # Private: no public r2.dev address.
  run "${WRANGLER[@]}" r2 bucket dev-url disable "$bucket" --force
done

origin="https://$WORKER_NAME.$CF_WORKERS_SUBDOMAIN.workers.dev"
cors="$WORK_DIR/cv-cors.json"
jq -n -c --arg origin "$origin" \
  '{CORSRules: [{AllowedOrigins: [$origin], AllowedMethods: ["PUT", "GET"], AllowedHeaders: ["content-type"]}]}' \
  >"$cors"
note "cors $R2_BUCKET_CV $(<"$cors")"
s3 put-bucket-cors --bucket "$R2_BUCKET_CV" --cors-configuration "file://$cors"

s3 put-bucket-lifecycle-configuration --bucket "$R2_BUCKET_CV" \
  --lifecycle-configuration "file://$INFRA_DIR/r2/cv-lifecycle.json"
s3 put-bucket-lifecycle-configuration --bucket "$R2_BUCKET_BACKUPS" \
  --lifecycle-configuration "file://$INFRA_DIR/r2/backups-lifecycle.json"

# Read back: exactly one expiry rule on the backups bucket, daily/ 45 days (T-010 Verify).
if ((DRY_RUN)); then
  s3 get-bucket-lifecycle-configuration --bucket "$R2_BUCKET_BACKUPS"
else
  show aws s3api get-bucket-lifecycle-configuration --bucket "$R2_BUCKET_BACKUPS" --endpoint-url "$ENDPOINT"
  aws s3api get-bucket-lifecycle-configuration --bucket "$R2_BUCKET_BACKUPS" --endpoint-url "$ENDPOINT" \
    >"$WORK_DIR/lifecycle.json"
  jq -e '[.Rules[] | select(.Expiration.Days != null)]
    | length == 1 and (.[0].Filter.Prefix // .[0].Prefix) == "daily/" and .[0].Expiration.Days == 45' \
    "$WORK_DIR/lifecycle.json" >/dev/null ||
    die "the lifecycle of $R2_BUCKET_BACKUPS is not exactly one expiry rule: daily/ 45 days"
  note "lifecycle of $R2_BUCKET_BACKUPS verified"
fi
