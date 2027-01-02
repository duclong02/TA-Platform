# shellcheck shell=bash
# Common helpers of the provisioning scripts (T-010). Sourced, never run.
#
# Every script takes:  [--dry-run] [--env-file FILE]
#   --dry-run  prints the commands ("+ ...") and settings ("# ...") and runs nothing. It needs no
#              cloud tool, account or secret file. DRY_RUN_EXISTS=1 shows the re-run (update) path.
# Secrets are read from files in SECRETS_DIR and passed on stdin or through files with mode 600:
# never as command arguments, never printed.

if ((BASH_VERSINFO[0] < 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] < 3))); then
  echo "error: bash 4.3 or newer is needed (macOS ships 3.2: brew install bash)" >&2
  exit 1
fi

set -euo pipefail
set +x # never trace: a value read from a secret file must not reach a log
umask 077

INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$INFRA_DIR")"
DRY_RUN=0
ENV_FILE="$INFRA_DIR/env/stg.env"
WORK_DIR=""

# Only these keys are accepted, so a typo is an error and the file cannot set PATH or the like.
ENV_KEYS="ENV_NAME APP_ENV PROJECT_ID REGION BILLING_ACCOUNT AR_REPOSITORY DEPLOYER_MEMBER
CTO_STAGING_MEMBER NOTIFY_EMAIL_01 NOTIFY_EMAIL_02 NOTIFY_EMAIL_03 NOTIFY_EMAIL_04 NOTIFY_EMAIL_05
GITHUB_REPO CF_ACCOUNT_NAME CF_ACCOUNT_ID CF_WORKERS_SUBDOMAIN CF_ZONE_NAME WORKER_NAME R2_BUCKET_CV
R2_BUCKET_BACKUPS R2_BUCKET_OPS NEON_ORG_ID NEON_PROJECT_NAME NEON_REGION_ID NEON_PROJECT_ID
EMAIL_FROM ADMIN_BOOTSTRAP_NAME IMAGE_TAG ENABLED_SCHEDULES SECRETS_DIR"

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

note() { printf '# %s\n' "$*"; }

cleanup() {
  if [[ -n $WORK_DIR ]]; then rm -rf "$WORK_DIR"; fi
}
trap cleanup EXIT

# init "$@": arguments, env file, temporary directory.
init() {
  while (($#)); do
    case $1 in
      --dry-run) DRY_RUN=1 ;;
      --env-file)
        [[ $# -ge 2 ]] || die "--env-file needs a path"
        ENV_FILE=$2
        shift
        ;;
      *) die "unknown argument: $1 (use [--dry-run] [--env-file FILE])" ;;
    esac
    shift
  done
  load_env
  WORK_DIR="$(mktemp -d)"
}

load_env() {
  [[ -f $ENV_FILE ]] || die "no env file $ENV_FILE (copy infra/env/stg.env.example or prod.env.example)"
  local line key image_tag=${IMAGE_TAG:-}
  for key in $ENV_KEYS; do printf -v "$key" '%s' ''; done
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
    [[ $line =~ ^([A-Z][A-Z0-9_]*)=(.*)$ ]] || die "$ENV_FILE: every line must be KEY=value"
    key=${BASH_REMATCH[1]}
    [[ " ${ENV_KEYS//$'\n'/ } " == *" $key "* ]] || die "$ENV_FILE: unknown key $key"
    printf -v "$key" '%s' "${BASH_REMATCH[2]}"
  done <"$ENV_FILE"
  # IMAGE_TAG=<sha> infra/gcp/70-run.sh
  if [[ -n $image_tag ]]; then IMAGE_TAG=$image_tag; fi
  ENV_NAME=${ENV_NAME:-stg}
  [[ $ENV_NAME == stg || $ENV_NAME == prod ]] || die "ENV_NAME must be stg or prod"
  check_environment
  SECRETS_DIR=${SECRETS_DIR:-$HOME/.tahub-secrets/$ENV_NAME}
  case "$SECRETS_DIR/" in
    "$REPO_ROOT"/*) die "SECRETS_DIR must be outside the repository" ;;
  esac
}

# A settings file copied from the other environment and only partly edited must not create or
# overwrite anything over there (T-059).
check_environment() {
  local app_env=staging other=prod key sibling
  if [[ $ENV_NAME == prod ]]; then app_env=production other=stg; fi
  [[ -z $APP_ENV || $APP_ENV == "$app_env" ]] ||
    die "APP_ENV must be $app_env when ENV_NAME is $ENV_NAME"
  for key in R2_BUCKET_CV R2_BUCKET_BACKUPS R2_BUCKET_OPS WORKER_NAME NEON_PROJECT_NAME; do
    [[ ! ${!key} =~ -$other($|-) ]] || die "$key names the other environment: ${!key}"
  done
  # The queue parse-cv and the channel slots are not named per environment, so each environment
  # has its own project. Compared with the other settings file when it is next to this one.
  sibling="$(dirname "$ENV_FILE")/$other.env"
  if [[ -n $PROJECT_ID && -f $sibling ]] && grep -qxF "PROJECT_ID=$PROJECT_ID" "$sibling"; then
    die "PROJECT_ID is the project of $other.env: production and staging need their own projects"
  fi
}

# require KEY...: fails on an empty setting; a dry run shows <KEY> instead.
require() {
  local key
  for key in "$@"; do
    if [[ -z ${!key:-} ]]; then
      ((DRY_RUN)) || die "$key is empty in $ENV_FILE"
      printf -v "$key" '<%s>' "$key"
    fi
  done
}

need_tools() {
  ((DRY_RUN)) && return 0
  local tool
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed"
  done
}

# Printable form of one argument. Personal identifiers of IAM members are masked.
quote_arg() {
  local a=$1
  if [[ $a =~ ^(.*(user|group):)[^@]+@.+$ ]]; then a="${BASH_REMATCH[1]}***"; fi
  if [[ $a =~ ^[A-Za-z0-9_./:=@,+%\<\>\*-]+$ ]]; then
    printf '%s' "$a"
  else
    printf "'%s'" "${a//\'/\'\\\'\'}"
  fi
}

show() {
  local a out="+"
  for a in "$@"; do out+=" $(quote_arg "$a")"; done
  printf '%s\n' "$out"
}

# run CMD...: print, then execute unless this is a dry run. Standard input is passed through.
run() {
  show "$@"
  if ((!DRY_RUN)); then "$@"; fi
}

# exists CMD...: does the resource exist? (a describe command)
exists() {
  if ((DRY_RUN)); then
    [[ ${DRY_RUN_EXISTS:-0} == 1 ]]
  else
    "$@" >/dev/null 2>&1
  fi
}

# lookup PLACEHOLDER CMD...: the command's output; a dry run gives the placeholder.
lookup() {
  local placeholder=$1
  shift
  if ((DRY_RUN)); then
    printf '%s' "$placeholder"
  else
    "$@"
  fi
}

gc() { gcloud "$@" --project "$PROJECT_ID" --quiet; }

# run_gc ARGS...: the same, printed first.
run_gc() { run gcloud "$@" --project "$PROJECT_ID" --quiet; }

sa_email() { printf 'tahub-%s-%s@%s.iam.gserviceaccount.com' "$1" "$ENV_NAME" "$PROJECT_ID"; }

secret_path() { printf '%s/%s' "$SECRETS_DIR" "$1"; }

require_secret_file() {
  ((DRY_RUN)) && return 0
  [[ -s $(secret_path "$1") ]] || die "missing $(secret_path "$1") (docs/runbooks/staging-setup.md; production: release.md)"
}

# generate_secret FILE SUFFIX: a random value, written once and kept.
generate_secret() {
  local path
  path=$(secret_path "$1")
  if ((DRY_RUN)); then
    note "generate $path (random, kept if present)"
    return 0
  fi
  mkdir -p "$SECRETS_DIR"
  [[ -s $path ]] || printf '%s%s' "$(openssl rand -hex 32)" "${2:-}" >"$path"
}

# write_secret_file NAME VALUE: VALUE stays in this shell (printf is a builtin).
write_secret_file() {
  mkdir -p "$SECRETS_DIR"
  printf '%s' "$2" >"$(secret_path "$1")"
  chmod 600 "$(secret_path "$1")" # umask does not change the mode of an existing file
}

staging_only() {
  [[ $ENV_NAME == stg ]] || die "rehearsals run on staging only, never on $ENV_NAME"
}

# parse_pg_url FILE: postgresql://user:password@host[:port]/database[?sslmode=...] into PG_URL_*,
# to reach libpq through the environment and never through arguments.
parse_pg_url() {
  local url
  url=$(<"$1")
  [[ $url =~ ^postgres(ql)?://([^:@/]+):([^@/]+)@([^:/?]+)(:([0-9]+))?/([^?]+) ]] ||
    die "unexpected form of the connection URL in $1"
  PG_URL_USER=${BASH_REMATCH[2]} PG_URL_PASSWORD=${BASH_REMATCH[3]} PG_URL_HOST=${BASH_REMATCH[4]}
  PG_URL_PORT=${BASH_REMATCH[6]:-5432} PG_URL_DB=${BASH_REMATCH[7]}
  PG_URL_SSLMODE=require
  if [[ $url =~ [?\&]sslmode=([a-z-]+) ]]; then PG_URL_SSLMODE=${BASH_REMATCH[1]}; fi
}

# with_pg DATABASE CMD...: CMD with the parsed connection in its environment ("" = the URL's own
# database). Standard input is passed through.
with_pg() {
  local database=$1
  shift
  PGHOST=$PG_URL_HOST PGPORT=$PG_URL_PORT PGUSER=$PG_URL_USER PGPASSWORD=$PG_URL_PASSWORD \
    PGDATABASE=${database:-$PG_URL_DB} PGSSLMODE=$PG_URL_SSLMODE "$@"
}

# auth_curl TOKEN_FILE_OR_DASH CURL_ARGS...: a bearer token given to curl on stdin (-K -), so it is
# not in the process list. With "-" the token comes from `gcloud auth print-access-token`.
auth_curl() {
  local source=$1 token
  shift
  if ((DRY_RUN)); then
    show curl -sS --fail-with-body -K - "$@"
    return 0
  fi
  show curl -sS --fail-with-body -K - "$@" >&2 # stdout carries the response only
  if [[ $source == - ]]; then
    token=$(gcloud auth print-access-token)
  else
    token=$(<"$source")
  fi
  printf 'header = "Authorization: Bearer %s"\n' "${token//$'\n'/}" | curl -sS --fail-with-body -K - "$@"
}

# list_channels FILE: the notification channels of the project, through the Monitoring API (the
# gcloud command for them is beta only). A person's credentials need a quota project.
list_channels() {
  local url="https://monitoring.googleapis.com/v3/projects/$PROJECT_ID/notificationChannels?pageSize=1000"
  printf '{}' >"$1"
  if ((DRY_RUN)); then
    auth_curl - -H "x-goog-user-project: $PROJECT_ID" "$url"
  else
    auth_curl - -H "x-goog-user-project: $PROJECT_ID" "$url" >"$1"
  fi
}

# check_outage_policies FILE ADMIN_CHANNEL_NAMES_JSON: TC-136 on a list of alert policies.
check_outage_policies() {
  local offending
  offending=$(jq -r --argjson admin "$2" -f "$(dirname "${BASH_SOURCE[0]}")/gcp/monitoring/outage-check.jq" "$1")
  [[ -z $offending ]] ||
    die "TC-136: an Admin channel is on a policy that uses the outage metrics: ${offending//$'\n'/, }"
}
