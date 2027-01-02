# Branch protection and GitHub settings (T-009)

Settings for the CTO or the user to apply once the private GitHub repository exists (ADR-0017). Agents
never push and cannot change these settings. Workflows: `.github/workflows/ci.yml`, `main.yml`,
`nightly.yml`.

## 1. Repository settings (Settings → General)

| Setting | Value | Why |
|---|---|---|
| Visibility | Private | ADR-0017 option A |
| Default branch | `main` | trunk-based |
| Pull requests: allow merge commits | off | squash merge only |
| Pull requests: allow squash merging | **on**, default message "Pull request title and description" | Conventional Commit title per task |
| Pull requests: allow rebase merging | off | |
| Always suggest updating pull request branches | on | |
| Automatically delete head branches | on | short-lived `t/T-NNN-slug` branches |

## 2. Ruleset for `main` (Settings → Rules → Rulesets → New branch ruleset)

| Rule | Value |
|---|---|
| Target | default branch (`main`) |
| Enforcement | Active |
| Bypass list | empty (nobody pushes to `main` directly; the CTO merges through PRs) |
| Restrict deletions | on |
| Block force pushes | on |
| Require linear history | on |
| Require a pull request before merging | on; required approvals **0** (one human user; the gates are the review); dismiss stale approvals on; require conversation resolution on |
| Allowed merge methods | Squash |
| Require status checks to pass | on; **Require branches to be up to date before merging: on** |
| Required checks | `fast` and `full`, source **GitHub Actions** |

Notes:

- `fast` and `full` are the job names in `ci.yml`. They run on every PR event and are never skipped by a
  trigger or a path filter, because GitHub counts a skipped required job as passed. Path filters only
  skip steps inside `full` (docs-only PRs skip the image and E2E; backend-input changes run migrations
  and integration tests).
- `full` needs `fast`: if `fast` fails, `full` is skipped, and the failing `fast` still blocks the merge.
  This is how "a failing unit test blocks merge" (T-009 Done when) is enforced.
- "Up to date before merging" makes the tested PR merge commit identical to the squash result on `main`.

## 3. Actions settings (Settings → Actions → General)

| Setting | Value |
|---|---|
| Actions permissions | Allow actions created by GitHub and select non-GitHub actions: `pnpm/action-setup@*`, `dorny/paths-filter@*`, `docker/setup-buildx-action@*`, `docker/build-push-action@*`, `google-github-actions/auth@*`, `google-github-actions/setup-gcloud@*`, `aquasecurity/setup-trivy@*` (all pinned to commit SHAs in the workflows) |
| Require actions to be pinned to a full-length commit SHA | on (if offered) |
| Workflow permissions | **Read repository contents** (each job asks for more only where needed: `pull-requests: read`, `id-token: write`, `actions: write` for the nightly skip) |
| Allow GitHub Actions to create and approve pull requests | off |
| Fork pull request workflows | require approval for all outside collaborators |
| Artifact and log retention | 30 days (artifacts set their own shorter retention where possible; 500 MB storage on the free plan) |

Labels: create `full-e2e` (Issues → Labels). On a PR it makes `full` run all three E2E projects instead
of `@smoke` on desktop. Every label event re-runs CI, so add other labels before opening the PR.

## 4. Environments (Settings → Environments)

### `staging`

| Kind | Name | Value / owner |
|---|---|---|
| Deployment branches | `main` only | |
| Secret | `MIGRATION_DATABASE_URL` | direct (non-pooled) Neon URL of `tahub-stg` for the DDL role; read **only** by the migrate step of `main.yml` (ADR-0017, ADR-0013). T-010 |
| Secret | `CLOUDFLARE_API_TOKEN` | Worker deploy token scoped to the `tahub-stg` Worker. T-010 |

### `production` (used by the production deploy workflow, a later task)

Required reviewers: the user. Deployment branches: `main` only. Production variables and secrets are named `PROD_*` and are set by `infra/github/settings.sh --env-file infra/env/prod.env`; the production identity also requires this environment (decision #58). Works on GitHub Free because the repository is public (Q-069).

## 5. Repository variables (Settings → Secrets and variables → Actions → Variables)

Variables are not secret; they only name things. Until T-010 sets them, `main.yml` builds, scans and
caches the image but does not push or deploy.

| Variable | Example | Used by | Effect when missing |
|---|---|---|---|
| `GCP_WIF_PROVIDER` | `projects/<number>/locations/global/workloadIdentityPools/github/providers/github` | main.yml | image not pushed, no deploy |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | `tahub-deploy-stg@<project>.iam.gserviceaccount.com` | main.yml | |
| `GCP_PROJECT_ID` | `<project id>` | main.yml | |
| `GCP_REGION` | `asia-southeast1` | main.yml | defaults to `asia-southeast1` |
| `GCP_AR_REPOSITORY` | `tahub` | main.yml | defaults to `tahub` |
| `STAGING_DEPLOY_ENABLED` | `true` | main.yml | `deploy-staging` job skipped |
| `STAGING_PROXY_AUTH_SECRET` | Secret Manager secret holding the current `X-Proxy-Auth` value | main.yml smoke | smoke fails (deploy enabled only) |
| `STAGING_BASE_URL` | `https://tahub-stg.<account>.workers.dev` | main.yml E2E | |
| `CLOUDFLARE_ACCOUNT_ID` | `<account id>` | main.yml Worker deploy | |
| `WORKFLOW_GRAPH_RUN` | `M1.0` … `M1.6`, `release` | nightly.yml | defaults to `M1.0` |

## 6. Apply with `gh` (after `gh auth login`; replace `OWNER/REPO`)

```bash
gh repo edit OWNER/REPO --enable-merge-commit=false --enable-rebase-merge=false \
  --enable-squash-merge --delete-branch-on-merge --allow-update-branch
gh label create full-e2e --repo OWNER/REPO --description "Run all E2E projects in the PR full job" --color 5319e7
gh api -X PUT repos/OWNER/REPO/actions/permissions/workflow \
  -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
gh api -X POST repos/OWNER/REPO/rulesets --input - <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": true,
        "allowed_merge_methods": ["squash"] } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [
          { "context": "fast", "integration_id": 15368 },
          { "context": "full", "integration_id": 15368 } ] } }
  ]
}
JSON
gh api repos/OWNER/REPO/environments/staging -X PUT --input - <<'JSON'
{ "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true } }
JSON
gh api -X POST repos/OWNER/REPO/environments/staging/deployment-branch-policies -f name=main -f type=branch
gh secret set MIGRATION_DATABASE_URL --repo OWNER/REPO --env staging   # paste when prompted
```

`integration_id` 15368 is the GitHub Actions app. Check the result with
`gh api repos/OWNER/REPO/rulesets` and `gh api repos/OWNER/REPO/rules/branches/main`.

## 7. Checks after the first runs (T-009 Verify, HITL)

```bash
gh run list --workflow ci.yml --branch main -L1 --json conclusion -q '.[0].conclusion'   # success
gh run list --workflow nightly.yml -L2 --json conclusion,displayTitle                    # one run, one skip (cancelled)
gh run view <PR full run id> --log | grep -c 'pkg.dev'                                   # 0
```

A nightly skip shows conclusion `cancelled` and the step summary "skipped: main unchanged since the last
nightly". Minutes: Settings → Billing → Actions usage on the 1st and the 20th (ADR-0017 round 2).
