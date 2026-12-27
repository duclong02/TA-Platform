#!/usr/bin/env bash
# T-010: the edge Worker (ADR-0008): static app plus the /api/* forwarder, first deploy and its
# secret. Later deploys are main.yml. Needs `wrangler login` (or CLOUDFLARE_API_TOKEN) and the api
# service (70-run.sh). apps/frontend/wrangler.jsonc is used as it is: the environment's name and
# API address are given here. Safe to re-run.
# https://developers.cloudflare.com/workers/wrangler/commands/
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION CF_ACCOUNT_ID WORKER_NAME
need_tools pnpm gcloud
require_secret_file proxy_current

if ((!DRY_RUN)); then export CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT_ID"; fi
WRANGLER=(pnpm --dir "$REPO_ROOT" --filter @tahub/frontend exec wrangler)

api_url=$(lookup "https://tahub-api-$ENV_NAME-<hash>.a.run.app" gcloud run services describe \
  "tahub-api-$ENV_NAME" --region "$REGION" --project "$PROJECT_ID" --format 'value(status.url)')

run pnpm --dir "$REPO_ROOT" --filter @tahub/frontend build
run "${WRANGLER[@]}" deploy --name "$WORKER_NAME" --var "API_ORIGIN:$api_url"

# The value goes in on stdin.
show "${WRANGLER[@]}" secret put PROXY_AUTH_SECRET --name "$WORKER_NAME"
if ((!DRY_RUN)); then
  printf '%s' "$(<"$(secret_path proxy_current)")" |
    "${WRANGLER[@]}" secret put PROXY_AUTH_SECRET --name "$WORKER_NAME"
fi
