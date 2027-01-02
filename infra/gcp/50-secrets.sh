#!/usr/bin/env bash
# T-010: ONE Secret Manager secret per runtime (ADR-0012 round 3, R2-04), a JSON file that the
# runtime mounts, readable by that runtime's account only, with exactly one version alive.
# Values come from files in SECRETS_DIR and reach gcloud on stdin (--data-file=-). A new version is
# added only when the content changed; older ones are then destroyed (ADR-0012). Safe to re-run:
# run it again after a value arrives (T-068 Neon key, T-070 Cloudflare analytics token).
#
# Plus tahub-smoke-<env>: the current proxy key alone, for the smoke step after a deploy (main.yml,
# deploy-production.yml; decision #55), readable by the deploy account only.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID REGION
need_tools gcloud jq openssl

# "key=file" per runtime; a "?" after the key marks a value that may arrive later.
# shellcheck disable=SC2034 # read through a nameref in the loop at the end
{
API_KEYS=(databaseUrl=db_app_url resendApiKey=resend_api_key
  r2AccessKeyId=r2_api_access_key_id r2SecretAccessKey=r2_api_secret_access_key)
WORKER_KEYS=(databaseUrl=db_app_url
  r2AccessKeyId=r2_worker_access_key_id r2SecretAccessKey=r2_worker_secret_access_key)
OPS_KEYS=(databaseUrl=db_ops_url resendApiKey=resend_api_key
  r2AccessKeyId=r2_ops_access_key_id r2SecretAccessKey=r2_ops_secret_access_key
  "neonApiKey?=neon_project_api_key" "cloudflareApiToken?=cf_analytics_token")
BACKUP_KEYS=(databaseUrl=db_backup_url resendApiKey=resend_api_key
  r2AccessKeyId=r2_backup_access_key_id r2SecretAccessKey=r2_backup_secret_access_key
  opsR2AccessKeyId=r2_backup_opsro_access_key_id
  opsR2SecretAccessKey=r2_backup_opsro_secret_access_key)
}

# The hourly ops job of production refuses to start without the Cloudflare token, and its schedule
# is on from the first day there.
if [[ $ENV_NAME == prod ]]; then OPS_KEYS=("${OPS_KEYS[@]/cloudflareApiToken\?=/cloudflareApiToken=}"); fi

# build_json OUT ENTRY...: values are read by jq from the files (--rawfile), never from arguments.
build_json() {
  local out=$1 entry key file optional
  shift
  printf '{}' >"$out"
  for entry in "$@"; do
    key=${entry%%=*}
    file=${entry#*=}
    optional=0
    if [[ $key == *'?' ]]; then
      key=${key%'?'}
      optional=1
    fi
    if ((optional)) && [[ ! -s $(secret_path "$file") ]]; then
      note "$key not provided yet ($(secret_path "$file")): add it later and re-run"
      continue
    fi
    require_secret_file "$file"
    jq -S -c --arg k "$key" --rawfile v "$(secret_path "$file")" \
      '. + {($k): ($v | sub("[\r\n]+$"; ""))}' "$out" >"$out.next"
    mv "$out.next" "$out"
  done
}

# publish SECRET ACCESSOR_ACCOUNT FILE: create, grant, add a version if it differs, keep one.
publish() {
  local secret=$1 account=$2 file=$3 current="" newest="" version
  if ! exists gc secrets describe "$secret"; then
    run_gc secrets create "$secret" --replication-policy user-managed --locations "$REGION"
  fi
  run_gc secrets add-iam-policy-binding "$secret" \
    --member "serviceAccount:$account" --role roles/secretmanager.secretAccessor
  if ((DRY_RUN)); then
    show gcloud secrets versions add "$secret" --data-file=- --project "$PROJECT_ID" --quiet
    note "then: destroy every older version of $secret"
    return 0
  fi
  current=$(gc secrets versions access latest --secret "$secret" 2>/dev/null || true)
  if [[ $current == "$(<"$file")" ]]; then
    note "$secret unchanged"
  else
    show gcloud secrets versions add "$secret" --data-file=- --project "$PROJECT_ID" --quiet
    gc secrets versions add "$secret" --data-file=- <"$file"
  fi
  while IFS= read -r version; do
    [[ -n $version ]] || continue
    version=${version##*/}
    if [[ -z $newest ]]; then
      newest=$version # the list is newest first
    else
      run_gc secrets versions destroy "$version" --secret "$secret" </dev/null
    fi
  done < <(gc secrets versions list "$secret" --filter 'state=ENABLED OR state=DISABLED' \
    --sort-by '~createTime' --format 'value(name)')
}

generate_secret proxy_current

# proxyAuthKeys: current, plus the next one while a rotation is under way (ADR-0008).
proxy_json() {
  local out=$1 next
  next=$(secret_path proxy_next)
  [[ -s $next ]] || next=/dev/null
  jq -S -c --rawfile a "$(secret_path proxy_current)" --rawfile b "$next" \
    '. + {proxyAuthKeys: ([$a, $b] | map(sub("[\r\n]+$"; "")) | map(select(. != "")))}' "$out" >"$out.next"
  mv "$out.next" "$out"
}

for runtime in api worker ops backup; do
  declare -n entries="${runtime^^}_KEYS"
  secret="tahub-$runtime-$ENV_NAME"
  file="$WORK_DIR/$runtime.json"
  names=""
  for entry in "${entries[@]}"; do
    key=${entry%%=*}
    names+=" ${key%'?'}"
  done
  if [[ $runtime == api ]]; then names=" proxyAuthKeys$names"; fi
  note "$secret keys:$names"
  if ((!DRY_RUN)); then
    build_json "$file" "${entries[@]}"
    if [[ $runtime == api ]]; then proxy_json "$file"; fi
  fi
  publish "$secret" "$(sa_email "$runtime")" "$file"
done

smoke="$WORK_DIR/smoke"
if ((!DRY_RUN)); then printf '%s' "$(<"$(secret_path proxy_current)")" >"$smoke"; fi
publish "tahub-smoke-$ENV_NAME" "$(sa_email deploy)" "$smoke"
