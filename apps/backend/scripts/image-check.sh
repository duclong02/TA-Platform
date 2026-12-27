#!/usr/bin/env bash
# Checks the BUILT backend image (T-036, ADR-0011), so CI tests what production runs.
#   image-check.sh tools    the tools work as the image's non-root user
#   image-check.sh smoke    ROLE=api and ROLE=worker start from the image and reach Postgres
#   image-check.sh test     the real-tool test suites run inside the image (its Node and tools;
#                           the repository and its dev dependencies are mounted)
#   image-check.sh measure <out dir>   the R2-07 memory table (dist/tools/measure-children.js)
# Needs: docker; for smoke and test a Postgres at INT_DATABASE_ADMIN_URL that the host network
# reaches (and psql for smoke). Image: TAHUB_BACKEND_IMAGE (default tahub-backend:local).
# Synthetic data only; the credentials below are local throw-away values.
set -euo pipefail

IMAGE="${TAHUB_BACKEND_IMAGE:-tahub-backend:local}"
ADMIN_URL="${INT_DATABASE_ADMIN_URL:-postgresql://tahub:tahub@127.0.0.1:5432/postgres}"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# Every container runs as the image's own USER, as production does. Do not pass --user: a uid with
# no passwd entry (a CI runner's) breaks LibreOffice ("User installation could not be completed").
# The mounted repository only has to be readable; the tests write under the container's /tmp.

die() {
  echo "image-check: $*" >&2
  exit 1
}

mode_tools() {
  # No unmet or half-removed packages: later layers must be able to apt-get.
  docker run --rm --network none --user 0 "$IMAGE" sh -c 'apt-get check && test -z "$(dpkg --audit)"'
  # The sample on stdin is a tiny synthetic HEIC (HEVC); the image only decodes HEIC.
  docker run -i --rm --network none "$IMAGE" bash -euo pipefail -c '
    base64 -d >/tmp/sample.heic
    [ "$(id -u)" != 0 ] || { echo "runs as root" >&2; exit 1; }
    id
    langs="$(tesseract --list-langs)"; echo "$langs"
    grep -qx vie <<<"$langs"; grep -qx eng <<<"$langs"
    soffice --version
    vips --version
    heif-info --version
    prlimit --version
    version="$(pdfinfo -v 2>&1)"; head -1 <<<"$version"
    # HEIC really decodes, with the loaders blocked as in the isolated children.
    cd /tmp
    VIPS_BLOCK_UNTRUSTED=1 vips copy sample.heic sample.jpg
    info="$(heif-info sample.heic)"; grep -E "64x48" <<<"$info"
    echo "HEIC decode ok"
    # T-053: pg_dump and pg_restore of the Neon major version, no cluster from the build, and the
    # restore test can start its own server as this user.
    pg=/usr/lib/postgresql/17/bin
    "$pg/pg_dump" --version | grep -E "\(PostgreSQL\) 17\."
    "$pg/pg_restore" --version | grep -E "\(PostgreSQL\) 17\."
    [ ! -e /var/lib/postgresql/17/main ] || { echo "a database cluster is in the image" >&2; exit 1; }
    "$pg/initdb" -D /tmp/pg -U restore --auth-local=trust --auth-host=reject --encoding=UTF8 --locale=C.UTF-8 >/dev/null
    "$pg/pg_ctl" -D /tmp/pg -l /tmp/pg.log -w -o "-c listen_addresses= -c unix_socket_directories=/tmp" start >/dev/null
    "$pg/psql" -h /tmp -U restore -d postgres -v ON_ERROR_STOP=1 -c "CREATE EXTENSION pg_trgm" -c "CREATE EXTENSION unaccent" >/dev/null
    "$pg/pg_ctl" -D /tmp/pg -m immediate -w stop >/dev/null
    echo "throw-away PostgreSQL ok"
  ' <"$ROOT/apps/backend/scripts/heic-sample.b64"
  docker image inspect "$IMAGE" --format 'image size (docker inspect): {{.Size}} bytes'
}

SMOKE_DB=tahub_image_smoke
SMOKE_KEY=image-smoke-proxy-key-000000000000000000
API=tahub-smoke-api
WORKER=tahub-smoke-worker

smoke_cleanup() {
  docker rm -f "$API" "$WORKER" >/dev/null 2>&1 || true
  [ -z "${SMOKE_DIR:-}" ] || rm -rf "$SMOKE_DIR"
}

wait_for() { # <description> <command...>
  local what="$1" i
  shift
  for i in $(seq 1 60); do
    if "$@" >/dev/null 2>&1; then
      echo "$what: ready after ~$((i / 2)) s"
      return 0
    fi
    sleep 0.5
  done
  docker logs "$API" 2>&1 | tail -20 >&2 || true
  docker logs "$WORKER" 2>&1 | tail -20 >&2 || true
  die "$what did not start"
}

mode_smoke() {
  local url="${ADMIN_URL%/*}/$SMOKE_DB" f
  trap smoke_cleanup EXIT
  smoke_cleanup
  psql "$ADMIN_URL" -q -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $SMOKE_DB WITH (FORCE)" -c "CREATE DATABASE $SMOKE_DB"
  for f in "$ROOT"/apps/backend/prisma/migrations/*/migration.sql; do
    psql "$url" -q -v ON_ERROR_STOP=1 -1 -f "$f" >/dev/null
  done

  SMOKE_DIR="$(mktemp -d)"
  printf '{"proxyAuthKeys":["%s"],"databaseUrl":"%s"}\n' "$SMOKE_KEY" "$url" >"$SMOKE_DIR/secrets.json"
  chmod 755 "$SMOKE_DIR"
  chmod 644 "$SMOKE_DIR/secrets.json"

  local common=(--network host -e APP_ENV=ci -e SECRETS_FILE=/secrets/secrets.json -v "$SMOKE_DIR:/secrets:ro")
  docker run -d --name "$API" "${common[@]}" -e ROLE=api -e PORT=18090 -e GIT_SHA=image-smoke "$IMAGE" >/dev/null
  docker run -d --name "$WORKER" "${common[@]}" -e ROLE=worker -e PORT=18091 "$IMAGE" >/dev/null

  wait_for api curl -fsS -H "X-Proxy-Auth: $SMOKE_KEY" http://127.0.0.1:18090/api/v1/health
  curl -fsS -H "X-Proxy-Auth: $SMOKE_KEY" http://127.0.0.1:18090/api/v1/health |
    grep -q '"version":"image-smoke"' || die "health does not report GIT_SHA"
  # A database write through the production node_modules (Prisma client).
  local code
  code="$(curl -sS -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:18090/api/v1/auth/sign-in-links \
    -H "X-Proxy-Auth: $SMOKE_KEY" -H 'Origin: http://localhost:8787' -H 'Content-Type: application/json' \
    -d '{"email":"nobody@example.test"}')"
  [ "$code" = 202 ] || { docker logs "$API" 2>&1 | tail -20 >&2; die "sign-in link request answered $code, expected 202"; }
  echo "api: health and a database-backed request ok"

  wait_for worker curl -sS -o /dev/null http://127.0.0.1:18091/
  curl -fsS -X POST http://127.0.0.1:18091/internal/maintenance -H 'Content-Type: application/json' \
    -d '{"scope":"full"}' >/dev/null || { docker logs "$WORKER" 2>&1 | tail -20 >&2; die "worker maintenance failed"; }
  code="$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:18091/api/v1/health)"
  [ "$code" != 200 ] || die "the worker serves the api routes"
  echo "worker: runMaintenance ok, no api routes"

  # T-053: the backup job dumps this database with the image's pg_dump, then the restore test
  # restores that dump into the server it starts in the same container (local storage stand-in).
  psql "$url" -q -v ON_ERROR_STOP=1 -c "INSERT INTO users (email, display_name, role, status)
    VALUES ('smoke.admin@example.test', 'Synthetic Admin', 'ADMIN', 'active')"
  docker run --rm "${common[@]}" -e STORAGE_LOCAL_DIR=/tmp/jobs -e BACKUP_BUCKET=smoke-backups \
    -e OPS_BUCKET=smoke-ops "$IMAGE" \
    sh -ec 'node dist/jobs/backup/main.js && node dist/jobs/restore-test/main.js'
  echo "jobs: backup and restore test ok"
}

mode_test() {
  local jest=(node --experimental-vm-modules ./node_modules/jest/bin/jest.js --runInBand)
  # Console only: the default JUnit report would overwrite the full run's evidence file. jest takes
  # every word after --reporters as a reporter, so it goes LAST.
  local quiet=(--reporters=default)
  local run=(docker run --rm --network host -v "$ROOT:/workspace:ro" -w /workspace/apps/backend
    -e NODE_ENV=test -e PHOTO_TOOLS=vips -e INT_MIGRATOR=sql -e "INT_DATABASE_ADMIN_URL=$ADMIN_URL" "$IMAGE")
  [ -d "$ROOT/apps/backend/src/generated/prisma" ] || die "run: pnpm --filter @tahub/backend prisma:generate"
  # TC-147 (unit part) and the sampler: how children are started and measured, on this image.
  "${run[@]}" "${jest[@]}" isolation/spawn-isolated tools/measure "${quiet[@]}"
  # The suites that run soffice, poppler, tesseract and the photo tools.
  "${run[@]}" "${jest[@]}" -c jest.int.config.mjs \
    parsing/convert-extract parsing/parser.int uploads/combine uploads/uploads.int \
    uploads/upload-to-result files/cv-rendition "${quiet[@]}"
}

MEASURE=tahub-measure

mode_measure() {
  local out="${1:?usage: image-check.sh measure <out dir>}"
  mkdir -p "$out"
  trap 'docker rm -f "$MEASURE" >/dev/null 2>&1 || true' EXIT
  docker rm -f "$MEASURE" >/dev/null 2>&1 || true
  # The 40 MP HEIC input needs an HEVC encoder, which the shipped image does not contain: it is
  # installed in this throw-away container (needs network), then the tool runs as uid 1000.
  # Written inside the container and copied out, so the host directory's owner does not matter.
  docker run --name "$MEASURE" --network host --user 0 -e HTTP_PROXY -e HTTPS_PROXY \
    -e http_proxy -e https_proxy "$IMAGE" sh -ec '
      apt-get update -qq
      apt-get install -y -qq --no-install-recommends libheif-plugin-x265 >/dev/null
      exec setpriv --reuid=1000 --regid=1000 --clear-groups env HOME=/home/node \
        node dist/tools/measure-children.js --out /tmp/measure-children.json
    '
  docker cp "$MEASURE:/tmp/measure-children.json" "$out/measure-children.json"
}

case "${1:-}" in
  tools) mode_tools ;;
  smoke) mode_smoke ;;
  test) mode_test ;;
  measure) mode_measure "${2:-}" ;;
  *) die "usage: image-check.sh tools|smoke|test|measure <out dir>" ;;
esac
