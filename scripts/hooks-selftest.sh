#!/usr/bin/env bash
# T-002 self-test of the pre-commit hook (TC-111, TC-120). Run with `pnpm hooks:selftest`.
#
# Copies the current working tree (tracked + untracked, not ignored) into a throw-away git repository
# under a temp dir, installs the husky hooks there and tries some commits. It never commits to the
# real repository. Exit 0 only if:
#   - a clean change (touching a package, with a synthetic-shape phone) is accepted, and
#   - every bad commit is refused by the expected check:
#       lint error -> ESLint, type error -> tsc, fake secret -> gitleaks,
#       Vietnamese mobile number outside the allowlist -> guard-repo.
# All secrets and numbers below are fake and built at run time, so this file itself stays guard- and
# gitleaks-clean.
set -euo pipefail

SRC="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/tahub-hooks-selftest.XXXXXX")"
KEEP="${HOOKS_SELFTEST_KEEP:-0}"
cleanup() { if [ "$KEEP" = "1" ]; then echo "hooks-selftest: kept $WORK"; else rm -rf "$WORK"; fi; }
trap cleanup EXIT

REPO="$WORK/repo"
LOG="$WORK/log"
mkdir -p "$REPO"

echo "hooks-selftest: copying working tree of $SRC to a temp repository"
(
  cd "$SRC"
  git ls-files -z -co --exclude-standard --deduplicate |
    while IFS= read -r -d '' f; do [ -e "$f" ] && printf '%s\0' "$f"; done |
    tar --null -T - -cf -
) | tar -xf - -C "$REPO"

# Reuse the installed dependencies: link every node_modules of the root and the workspace packages.
(
  cd "$SRC"
  git ls-files -z -co --exclude-standard -- package.json '*/package.json' |
    while IFS= read -r -d '' pkg; do
      d="$(dirname "$pkg")"
      if [ -d "$SRC/$d/node_modules" ] && [ ! -e "$REPO/$d/node_modules" ]; then
        ln -s "$SRC/$d/node_modules" "$REPO/$d/node_modules"
      fi
    done
)
[ -e "$REPO/node_modules/.bin/lint-staged" ] || { echo "hooks-selftest: run pnpm install first" >&2; exit 2; }

cd "$REPO"
git init -q -b selftest
git config user.name "hooks-selftest"
git config user.email "hooks-selftest@example.test"
git config commit.gpgsign false
unset HUSKY
node node_modules/husky/bin.js >/dev/null
[ "$(git config core.hooksPath)" = ".husky/_" ] || { echo "hooks-selftest: husky did not install" >&2; exit 2; }
git add -A
git commit -q --no-verify -m "baseline (hooks-selftest)"
BASE="$(git rev-parse HEAD)"

# Resolve gitleaks up front, so a missing binary is reported as such and not as a refused commit.
if ! node scripts/gitleaks.mjs version >"$LOG" 2>&1; then
  cat "$LOG" >&2
  echo "hooks-selftest: FAIL - gitleaks is not available (see scripts/gitleaks.mjs)" >&2
  exit 1
fi
echo "hooks-selftest: gitleaks $(tail -n 1 "$LOG")"

PASS=0
FAILED=0
pass() { PASS=$((PASS + 1)); echo "  PASS  $1"; }
failc() { FAILED=$((FAILED + 1)); echo "  FAIL  $1" >&2; sed 's/^/        | /' "$LOG" >&2; }

# Undo a case: unstage and remove the files it created (the baseline commit is never changed).
undo() {
  git reset -q
  for f in "$@"; do rm -f -- "$f"; done
}

# expect_accepted <name> <files...>: commit must succeed.
expect_accepted() {
  local name="$1"; shift
  git add -- "$@"
  if git commit -m "selftest: $name" >"$LOG" 2>&1; then
    pass "accepted: $name"
    git show HEAD --format= -- "$@" >>"$LOG"
    git reset -q --soft "$BASE"
  else
    failc "should be accepted: $name"
  fi
  undo "$@"
}

# expect_refused <name> <regex the hook output must contain> <files...>
expect_refused() {
  local name="$1" want="$2"; shift 2
  git add -- "$@"
  if git commit -m "selftest: $name" >"$LOG" 2>&1; then
    failc "should be refused: $name (commit was created)"
    git reset -q --soft "$BASE"
  elif [ "$(git rev-parse HEAD)" != "$BASE" ]; then
    failc "should be refused: $name (HEAD moved)"
  elif ! grep -Eq -- "$want" "$LOG"; then
    failc "refused, but not by the expected check: $name (wanted /$want/)"
  else
    pass "refused: $name"
  fi
  undo "$@"
}

PKG=tests/tools/workflow-graph/src
mkdir -p selftest

# 0. Control: a clean TS change in a package plus a synthetic-shape number (subscriber 000xxxx) is accepted.
SYN_PHONE="090$((0))001234"
cat >"$PKG/selftest-ok.ts" <<EOF
// SYNTHETIC TEST DATA (hooks-selftest)
export const selftestContact   =   "Liên hệ ${SYN_PHONE}"
EOF
expect_accepted "clean change (format + lint + typecheck run, synthetic phone allowed)" "$PKG/selftest-ok.ts"
grep -Fq "+export const selftestContact = 'Liên hệ" "$LOG" ||
  { FAILED=$((FAILED + 1)); echo "  FAIL  prettier did not format the committed file" >&2; }
for step in "exec eslint" "typecheck"; do
  grep -Fq "pnpm --filter ./tests/tools/workflow-graph $step" "$LOG" ||
    { FAILED=$((FAILED + 1)); echo "  FAIL  '$step' of the touched package did not run" >&2; }
done

# 1. Lint error (unused variable) in a package file.
cat >"$PKG/selftest-lint.ts" <<'EOF'
export function selftest(): number {
  const unusedSelftestValue = 1;
  return 2;
}
EOF
expect_refused "lint error" "no-unused-vars" "$PKG/selftest-lint.ts"

# 2. Type error in a package file (lint-clean).
cat >"$PKG/selftest-type.ts" <<'EOF'
export const selftestCount: number = 'not a number';
EOF
expect_refused "type error" "TS2322" "$PKG/selftest-type.ts"

# 3. Fake secret: a GitHub-token-shaped random string, generated now and never stored in the real repo.
FAKE_TOKEN="ghp_$(node -e "const a='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';process.stdout.write(Array.from(require('crypto').randomBytes(36),(b)=>a[b%52]).join(''))")"
cat >selftest/fake-credentials.txt <<EOF
FAKE value generated by scripts/hooks-selftest.sh; it is not a credential.
github_token = ${FAKE_TOKEN}
EOF
expect_refused "fake secret" "leaks found" selftest/fake-credentials.txt

# 4. Real-looking Vietnamese mobile number (not synthetic shape, not allowlisted).
P1=091
P2=2345678
cat >selftest/contact.txt <<EOF
SYNTHETIC hooks-selftest: Liên hệ ${P1}${P2}
EOF
expect_refused "Vietnamese mobile number outside the allowlist" "guard-repo: \[phone\]" selftest/contact.txt

[ "$(git rev-parse HEAD)" = "$BASE" ] || { FAILED=$((FAILED + 1)); echo "  FAIL  baseline changed" >&2; }

echo "hooks-selftest: $PASS passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
