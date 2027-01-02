#!/usr/bin/env bash
# T-059: refuses to go on unless the GitHub environment `production` has a required reviewer. A
# workflow that merely names an environment runs without asking anyone when the environment has no
# rule, or when the plan of a private repository does not offer the rule:
# https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
# Needs GH_TOKEN with actions: read.
# https://docs.github.com/en/rest/deployments/environments#get-an-environment
set -euo pipefail

count=$(gh api "repos/${GITHUB_REPOSITORY:?}/environments/production" \
  --jq '[.protection_rules[]? | select(.type == "required_reviewers") | .reviewers[]?] | length') ||
  count=""
if [[ ! $count =~ ^[1-9][0-9]*$ ]]; then
  echo "error: the environment production has no required reviewer (or cannot be read)." >&2
  echo "Nothing was released. See docs/runbooks/release.md, step 1." >&2
  exit 1
fi
echo "the environment production asks for a required reviewer"
