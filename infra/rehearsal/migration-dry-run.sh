#!/usr/bin/env bash
# T-059, plan sections 7.3 and 7.5: dry run of an expand/contract migration on a DISPOSABLE copy of
# the staging database (a Neon branch, deleted afterwards). It
#   1. applies the migrations of this checkout (`prisma migrate deploy`),
#   2. applies the expand step and fails if the previous release could no longer run on the result:
#      a column removed or changed, a new column that is NOT NULL without a default, or a new
#      constraint or unique index on an existing table,
#   3. applies the contract step and lists what it takes away (why it waits one release),
#   4. checks that no row was lost.
# The sample steps are in sample/; EXPAND_SQL and CONTRACT_SQL rehearse the files of a real release.
#
# Needs SECRETS_DIR/rehearsal_db_url: the direct connection URL of the disposable database.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
staging_only
need_tools psql pnpm comm
require_secret_file rehearsal_db_url

EXPAND=${EXPAND_SQL:-$INFRA_DIR/rehearsal/sample/expand.sql}
CONTRACT=${CONTRACT_SQL:-$INFRA_DIR/rehearsal/sample/contract.sql}
[[ -f $EXPAND && -f $CONTRACT ]] || die "no such file: $EXPAND or $CONTRACT"
PSQL=(psql -v ON_ERROR_STOP=1 --no-psqlrc -q -At)

if ((!DRY_RUN)); then
  parse_pg_url "$(secret_path rehearsal_db_url)"
  target="$PG_URL_HOST/$PG_URL_DB"
  # A branch has its own host name. The same database as the app's must never be used.
  if [[ -s $(secret_path db_migration_url) ]]; then
    parse_pg_url "$(secret_path db_migration_url)"
    [[ $target != "$PG_URL_HOST/$PG_URL_DB" ]] ||
      die "rehearsal_db_url is the staging database itself: make a branch and use its URL"
    parse_pg_url "$(secret_path rehearsal_db_url)"
  fi
fi

# comm needs byte order, whatever the database collation and the shell locale are.
shape() { with_pg "" "${PSQL[@]}" -f "$INFRA_DIR/rehearsal/schema-shape.sql" | LC_ALL=C sort >"$1"; }
counts() { with_pg "" "${PSQL[@]}" -f "$INFRA_DIR/rehearsal/row-counts.sql"; }
apply() {
  show "${PSQL[@]}" -1 -f "$1"
  if ((!DRY_RUN)); then with_pg "" "${PSQL[@]}" -1 -f "$1"; fi
}
# breaking BEFORE AFTER: what code written for BEFORE cannot live with.
breaking() {
  local tables
  tables=$(awk -F'\t' '$1 == "column" { print $2 }' "$1" | sort -u)
  LC_ALL=C comm -23 "$1" "$2" | sed 's/^/gone or changed: /'
  LC_ALL=C comm -13 "$1" "$2" | awk -F'\t' -v tables="$tables" '
    BEGIN { split(tables, t, "\n"); for (i in t) known[t[i]] = 1 }
    !($2 in known) { next }
    $1 != "column" { print "new " $1 " on " $2 ": " $3 }
    $1 == "column" && / NOT NULL/ && !/ DEFAULT / { print "new required column on " $2 ": " $3 }'
}

note "1. migrations of this checkout"
show pnpm --dir "$REPO_ROOT" --filter @tahub/backend db:migrate
if ((!DRY_RUN)); then
  DATABASE_URL_UNPOOLED=$(<"$(secret_path rehearsal_db_url)") \
    pnpm --dir "$REPO_ROOT" --filter @tahub/backend db:migrate
  shape "$WORK_DIR/before"
  rows=$(counts)
fi

note "2. expand: $EXPAND"
apply "$EXPAND"
if ((!DRY_RUN)); then
  shape "$WORK_DIR/expanded"
  found=$(breaking "$WORK_DIR/before" "$WORK_DIR/expanded")
  [[ -z $found ]] || die "the expand step breaks the previous release:
$found"
  note "the previous release can run on the expanded schema"
fi

note "3. contract: $CONTRACT"
apply "$CONTRACT"
if ((!DRY_RUN)); then
  shape "$WORK_DIR/contracted"
  note "the contract step takes away, so it goes out one release later:"
  breaking "$WORK_DIR/expanded" "$WORK_DIR/contracted" | sed 's/^/#   /'
  [[ $(counts) == "$rows" ]] || die "row counts changed"
fi
note "4. migration dry run passed; delete the disposable database now"
