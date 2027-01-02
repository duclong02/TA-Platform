#!/usr/bin/env bash
# T-059: copies the image that passed staging into the production registry, byte for byte: same
# digest, nothing built. Two commands because each registry has its own identity, and neither
# identity gets a right on the other project:
#
#   promote-image.sh pull DIR   signed in as the staging deploy account: image -> OCI layout in DIR
#   promote-image.sh push DIR   signed in as the production deploy account: DIR -> registry, tag SHA
#
# Settings: SOURCE (<staging repository>@sha256:...), TARGET (<production repository>), SHA.
# The staging registry keeps 3 images; a release already copied needs no staging copy.
# https://docs.cloud.google.com/artifact-registry/docs/docker/authentication#token
set -euo pipefail

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

COMMAND=${1:-}
DIR=${2:-}
[[ -n $DIR ]] || die "usage: promote-image.sh pull|push DIR"
[[ ${SOURCE:-} =~ @sha256:[0-9a-f]{64}$ ]] || die "SOURCE must be <repository>@sha256:<digest>"
[[ $COMMAND != push || -n ${TARGET:-} ]] || die "TARGET is not set"
[[ ${SHA:-} =~ ^[0-9a-f]{40}$ ]] || die "SHA must be a full commit SHA"
DIGEST=${SOURCE##*@}

crane() { node "$(dirname "${BASH_SOURCE[0]}")/crane.mjs" "$@"; }

# login REPOSITORY: the token of the signed-in account, on stdin.
login() {
  gcloud auth print-access-token |
    crane auth login "${1%%/*}" --username oauth2accesstoken --password-stdin
}

case $COMMAND in
  pull)
    login "$SOURCE"
    # crane's own message stays in the log: "gone" and "not allowed" are different faults.
    if crane manifest "$SOURCE" >/dev/null; then
      crane pull --format oci "$SOURCE" "$DIR"
    else
      echo "the staging registry no longer has $DIGEST"
    fi
    ;;
  push)
    login "$TARGET"
    if crane manifest "$TARGET@$DIGEST" >/dev/null 2>&1; then
      crane tag "$TARGET@$DIGEST" "$SHA"
    elif [[ -f $DIR/index.json ]]; then
      crane push "$DIR" "$TARGET:$SHA"
    else
      die "$DIGEST is in neither registry: release a commit that staging still holds"
    fi
    got=$(crane digest "$TARGET:$SHA")
    [[ $got == "$DIGEST" ]] || die "the digest changed on the way: $got, want $DIGEST"
    echo "$TARGET:$SHA is $DIGEST"
    ;;
  *) die "usage: promote-image.sh pull|push DIR" ;;
esac
