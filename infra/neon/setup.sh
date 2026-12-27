#!/usr/bin/env bash
# T-010: Neon project (Singapore, Postgres 17, fixed 0.25 CU; ADR-0004), its migrations, the
# passwords of the three runtime roles (ADR-0012) and their connection strings. Safe to re-run.
#
# Reads SECRETS_DIR/neon_api_key (an organisation key made for this step, revoked afterwards).
# Writes, mode 600, never printed:
#   db_migration_url  owner, direct   -> GitHub environment secret MIGRATION_DATABASE_URL
#   db_app_url        tahub_app, pooled  -> api and worker secrets
#   db_ops_url        tahub_ops_ro       -> ops secret
#   db_backup_url     tahub_backup, direct -> backup secret
# The roles are made by migration 0010 (SQL), so they are not members of neon_superuser.
# https://neon.com/docs/manage/roles
# https://neon.com/docs/reference/api/projects/create-project
# https://neon.com/docs/reference/api/projects/get-connection-uri
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require NEON_ORG_ID NEON_PROJECT_NAME NEON_REGION_ID
need_tools curl jq psql pnpm openssl

API=https://console.neon.tech/api/v2
KEY_FILE=$(secret_path neon_api_key)
require_secret_file neon_api_key
CU=0.25

# api FILE CURL_ARGS...: response body into FILE (shown only as a command).
api() {
  local out=$1
  shift
  if ((DRY_RUN)); then
    auth_curl "$KEY_FILE" "$@"
  else
    auth_curl "$KEY_FILE" "$@" >"$out"
  fi
}

# 1. Find the project by name; create it only when there is none (the POST is not idempotent).
api "$WORK_DIR/projects.json" "$API/projects?org_id=$NEON_ORG_ID&limit=100"
project_id="<NEON_PROJECT_ID>"
if ((!DRY_RUN)); then
  project_id=$(jq -r --arg n "$NEON_PROJECT_NAME" '[.projects[] | select(.name == $n) | .id][0] // ""' \
    "$WORK_DIR/projects.json")
elif [[ ${DRY_RUN_EXISTS:-0} == 1 ]]; then
  project_id=${NEON_PROJECT_ID:-$project_id}
fi
if ((DRY_RUN && ${DRY_RUN_EXISTS:-0} == 0)) || [[ -z $project_id ]]; then
  body=$(jq -n -c --arg name "$NEON_PROJECT_NAME" --arg region "$NEON_REGION_ID" \
    --arg org "$NEON_ORG_ID" --argjson cu "$CU" \
    '{project: {name: $name, region_id: $region, pg_version: 17, org_id: $org,
      default_endpoint_settings: {autoscaling_limit_min_cu: $cu, autoscaling_limit_max_cu: $cu}}}')
  api "$WORK_DIR/created.json" -X POST -H 'Content-Type: application/json' --data "$body" "$API/projects"
  if ((!DRY_RUN)); then project_id=$(jq -r '.project.id' "$WORK_DIR/created.json"); fi
fi
note "NEON_PROJECT_ID=$project_id  (put it into $ENV_FILE)"

# 2. Fixed 0.25 CU on the read-write endpoint (also repairs a changed setting).
api "$WORK_DIR/endpoints.json" "$API/projects/$project_id/endpoints"
endpoint="<ENDPOINT_ID>"
if ((!DRY_RUN)); then
  endpoint=$(jq -r '[.endpoints[] | select(.type == "read_write") | .id][0]' "$WORK_DIR/endpoints.json")
fi
api "$WORK_DIR/patched.json" -X PATCH -H 'Content-Type: application/json' \
  --data "{\"endpoint\":{\"autoscaling_limit_min_cu\":$CU,\"autoscaling_limit_max_cu\":$CU}}" \
  "$API/projects/$project_id/endpoints/$endpoint"

# 3. The owner's direct URL, then the migrations (0010 creates the roles).
api "$WORK_DIR/uri.json" \
  "$API/projects/$project_id/connection_uri?database_name=neondb&role_name=neondb_owner&pooled=false"
if ((DRY_RUN)); then
  note "write $(secret_path db_migration_url)"
  note "DATABASE_URL_UNPOOLED=<db_migration_url> pnpm --filter @tahub/backend db:migrate"
else
  write_secret_file db_migration_url "$(jq -r '.uri' "$WORK_DIR/uri.json")"
  DATABASE_URL_UNPOOLED=$(<"$(secret_path db_migration_url)") \
    pnpm --dir "$REPO_ROOT" --filter @tahub/backend db:migrate
fi

# 4. Passwords. Neon wants them in clear text and checks their strength.
for role in app ops backup; do generate_secret "db_${role}_password" -Aa; done

sql() {
  # One statement per role; the text holds the password, so it goes to psql on stdin only.
  cat <<SQL
ALTER ROLE tahub_app LOGIN PASSWORD '$1';
ALTER ROLE tahub_ops_ro LOGIN PASSWORD '$2';
ALTER ROLE tahub_backup LOGIN PASSWORD '$3';
SELECT CASE WHEN has_table_privilege('tahub_app', 'public.talents', 'INSERT')
  AND has_table_privilege('tahub_ops_ro', 'public.users', 'SELECT')
  AND has_table_privilege('tahub_backup', 'public.talents', 'SELECT')
  THEN 'grants ok' ELSE (1/0)::text END;
SQL
}

if ((DRY_RUN)); then
  show psql -v ON_ERROR_STOP=1 --no-psqlrc -q -At -f -
  sql '***' '***' '***' | sed 's/^/#   /'
else
  # postgresql://user:password@host[:port]/database?...  -> libpq environment, not arguments.
  url=$(<"$(secret_path db_migration_url)")
  [[ $url =~ ^postgres(ql)?://([^:@/]+):([^@/]+)@([^:/?]+)(:([0-9]+))?/([^?]+) ]] ||
    die "unexpected form of the connection URI"
  owner=${BASH_REMATCH[2]} owner_password=${BASH_REMATCH[3]} host=${BASH_REMATCH[4]}
  port=${BASH_REMATCH[6]:-5432} database=${BASH_REMATCH[7]}
  sql "$(<"$(secret_path db_app_password)")" "$(<"$(secret_path db_ops_password)")" \
    "$(<"$(secret_path db_backup_password)")" |
    PGHOST=$host PGPORT=$port PGUSER=$owner PGPASSWORD=$owner_password PGDATABASE=$database \
      PGSSLMODE=require psql -v ON_ERROR_STOP=1 --no-psqlrc -q -At -f -
fi

# 5. Connection strings. The api and the worker use the pooled host (ADR-0004).
if ((DRY_RUN)); then
  note "write $(secret_path db_app_url) (pooled), db_ops_url, db_backup_url (direct), sslmode=verify-full"
else
  first=${host%%.*}
  pooled="${first%-pooler}-pooler.${host#*.}"
  direct="${first%-pooler}.${host#*.}"
  for spec in "db_app_url tahub_app db_app_password $pooled" \
    "db_ops_url tahub_ops_ro db_ops_password $direct" \
    "db_backup_url tahub_backup db_backup_password $direct"; do
    read -r file user password_file target <<<"$spec"
    write_secret_file "$file" \
      "postgresql://$user:$(<"$(secret_path "$password_file")")@$target:$port/$database?sslmode=verify-full"
  done
fi
