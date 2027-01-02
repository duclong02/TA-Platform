#!/usr/bin/env bash
# T-059: what may go to production is a commit that main.yml deployed to staging with every step
# green. That run left two artifacts: staging-passed-<sha> (the image digest) and
# frontend-out-<sha> (the static app). Any workflow can upload an artifact of any name, so only
# those of a successful run of main.yml on main of this repository count.
#
#   verify-staging-passed.sh OUT_DIR   -> OUT_DIR/frontend, output digest=sha256:...
#
# Settings: GITHUB_REPOSITORY, SHA; GH_TOKEN with actions: read. Artifacts are kept 30 days.
# https://docs.github.com/en/rest/actions/artifacts#list-artifacts-for-a-repository
set -euo pipefail

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

OUT=${1:-}
[[ -n $OUT ]] || die "usage: verify-staging-passed.sh OUT_DIR"
[[ ${SHA:-} =~ ^[0-9a-f]{40}$ ]] || die "SHA must be a full commit SHA"
REPO=${GITHUB_REPOSITORY:?}
NAME="staging-passed-$SHA"

ids=$(gh api "repos/$REPO/actions/artifacts?name=$NAME&per_page=100" \
  --jq '.artifacts[] | select(.expired | not) | .workflow_run.id')
found=""
for id in $ids; do
  [[ $id =~ ^[0-9]+$ ]] || continue
  if gh api "repos/$REPO/actions/runs/$id" | jq -e --arg repo "$REPO" '
    (.path | split("@")[0]) == ".github/workflows/main.yml" and .head_branch == "main"
    and .head_repository.full_name == $repo and .conclusion == "success"
    and (.event == "workflow_run" or .event == "workflow_dispatch")' >/dev/null; then
    found=$id
    break
  fi
done
[[ -n $found ]] ||
  die "$SHA has not passed staging (no successful run of main.yml holds $NAME; kept 30 days)"

gh run download "$found" --repo "$REPO" --name "$NAME" --dir "$OUT/passed"
gh run download "$found" --repo "$REPO" --name "frontend-out-$SHA" --dir "$OUT/frontend"
file="$OUT/passed/staging-passed.json"
[[ $(jq -r .sha "$file") == "$SHA" ]] || die "$file is for another commit"
digest=$(jq -r .digest "$file")
[[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || die "$file holds no digest"
[[ -f $OUT/frontend/index.html ]] || die "the frontend build of $SHA has no index.html"

echo "$SHA passed staging in run $found with $digest"
if [[ -n ${GITHUB_OUTPUT:-} ]]; then echo "digest=$digest" >>"$GITHUB_OUTPUT"; fi
