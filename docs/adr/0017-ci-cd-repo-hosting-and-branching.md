# ADR-0017 Repository hosting, CI/CD and branch strategy

Status: **Accepted** (2026-12-12, Q-046: "Approve all", D-10). Proposed 2026-12-11; round 2 adds the PR/main/nightly split and the minutes budget (G2-08), the vulnerability scan and repo guard (G2-07) and staging Scheduler jobs (G2-10); round 3 (G2 review 2) keeps CI images in the GitHub Actions cache instead of pulling them from Artifact Registry (R2-08) and splits runtime secrets per service (R2-04).
Requirements: NFR-001, NFR-003, NFR-005, BE-041; harness rules (CLAUDE.md: worktrees per engineer, gates G3/G3M/G4, git guardrails).

## Options
| # | Option | Verdict |
|---|---|---|
| A | **Private GitHub repo + GitHub Actions**; deploy to GCP with Workload Identity Federation (no JSON keys); deploy Worker with `wrangler` using a scoped Cloudflare API token | **Accepted**. GitHub Free includes $12 of Actions compute/month (≈ 2,000 Linux minutes at the standard rate) and 500 MB artifact storage for private repos; usage is blocked once the included compute is used up when no payment method is set ([GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)) |
| B | Google Cloud Build + Cloud Source/GitHub mirror | GCP-native, but splits CI from PR checks |
| C | Local markdown issues + no hosted CI | Rejected: no required checks before deploy |

## Decision (A)
- Trunk-based: `main` always deployable; short-lived branches `t/T-NNN-slug` (one per task; BE and FE worktrees), squash-merge via PR; Conventional Commits; tags `v0.<milestone>.<n>`.
- **Round 2 — what runs where (G2-08; same split as TEST_PLAN §6.2):**

| Trigger | Jobs | Notes |
|---|---|---|
| Every push to a PR (fast job) | install (cached) → lint → typecheck → unit (BE, FE, edge) → secret scan (gitleaks) → repo guard (TC-120) → dependency audit (`pnpm audit --audit-level high`, TC-112) | `concurrency: cancel-in-progress` per branch |
| PR, latest push (full job) | integration (Postgres 17 + MinIO services; migrations; contract response validation) → contract (Spectral incl. `x-roles-required`; error-example self-test; generated types diff; FE client compile) → FE static export build → E2E **`@smoke`** (desktop Chromium only, compose stack + `wrangler dev`, backend image **rebuilt from the GitHub Actions layer cache** of the last `main` build, round 3 below) → workflow graph in consistency mode | Backend image is built in the PR **only when `apps/backend/**` changed**; label `full-e2e` adds the full E2E run on request |
| Merge to `main` | build image once (tag = git SHA, only if `apps/backend/**` changed; else retag) + image vulnerability scan (Trivy, TC-112) → `prisma migrate deploy` (staging) → deploy `tahub-api`/`tahub-worker` (staging, no traffic) → smoke (`getHealth`, sign-in link request) → shift traffic → deploy Worker (staging) → E2E `@smoke` on staging | |
| Nightly 01:00 ICT, **only if `main` changed since the last nightly** | full E2E on desktop + iPhone-like + Pixel-like projects; synthetic parser benchmark (TC-060); security TCs; workflow graph in status mode (artifact used by G3M/G4) | |
| Production | manual `workflow_dispatch` with approval (GitHub Environments) promoting the **same image SHA** and FE build artefact | |

- Required checks on PRs: the fast job and the full job. Branch protection: no direct pushes, squash merge, linear history.
- **Staging maintenance cadence (round 2; job list corrected in P2-003d):** Cloud Scheduler in staging, same as production, **four jobs** (as T-010 and ADR-0012): `maintenance-hourly` → worker (R2 sweep each hour; database part once a day at 02:00 ICT; no Neon API call, ADR-0012 round 3), `ops-hourly` → `tahub-ops` (Neon API usage, alerts; recipient refresh and channel sync only in its 02:00 ICT window run, ADR-0012 round 3; after a user change the API starts the separate unscheduled job `tahub-ops-refresh`, ADR-0012 review 3), `backup-daily` 02:00 ICT, `restore-test-monthly` 1st of month 03:00 ICT. Cost: 8 jobs in two environments, 3 free per billing account, so 5 paid ≈ $0.50/month for both (Q-048; ADR-0012). No Actions minutes are spent on scheduled staging work. CI can still trigger a run by hand (`gcloud scheduler jobs run …` via WIF) for tests.
- Secrets: GitHub Environments secrets only for deploy identities; runtime secrets in GCP Secret Manager, **one secret per runtime per environment** (`api`, `worker`, `ops`, `backup`: 8 active versions; 6 free, then $0.06/version/month ≈ $0.12/month — [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing); round 3, R2-04, ADR-0012) mounted as a secret volume, and Wrangler secrets for the Worker. The database migration URL is a GitHub Environment secret used only by the migrate step.

## Round 3 — no image pulls from Artifact Registry in CI (R2-08)
Pulling the ≈ 1 GB backend image from Artifact Registry (Singapore) onto GitHub-hosted runners is Google internet egress at Premium-tier rates with no free tier ([Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing)): ≈ 62 pulls/month (42 PR full jobs + 20 nightlies) × 0.5–1 GB ≈ 30–60 GB ≈ US$3.6–7, enough to trip the US$5 budget alert by itself. Decision:
- `main.yml` builds the image with `docker buildx` and `cache-to: type=gha,mode=max,scope=backend` (layers into the GitHub Actions cache, 10 GB per repository, no GCP traffic) and pushes the result to Artifact Registry **for deploys only** (Cloud Run pulls it inside `asia-southeast1`: free).
- PR full jobs and nightlies run `docker buildx build --cache-from type=gha,scope=backend --load` (a full cache hit when `apps/backend/**` did not change; otherwise only the changed layers build). CI never authenticates to Artifact Registry for reads; a CI guard fails a job that runs `docker pull *.pkg.dev/*`.
- If the cache was evicted (7 days unused), the job rebuilds from scratch (≈ +6 min, rare: `main` builds several times a week).
- Monthly Google Cloud estimate after this change: Cloud Run egress ≈ 2–3 GB (ADR-0002) ≤ US$0.6, Artifact Registry storage ≈ US$0.25, Cloud Scheduler 5 paid jobs US$0.50, Secret Manager 2 paid versions US$0.12, CI pulls **US$0** → **≈ US$1.5/month**, below the US$5 alert (Q-048).

## Round 2 — Actions minutes budget (G2-08)
Estimate per month during M1 build (≈ 28 merged task PRs/month: 73 tasks over ≈ 10 weeks), billed minutes (GitHub rounds each job up to a whole minute):

| Item | Count / month | Minutes each | Minutes |
|---|---|---|---|
| PR fast job | 28 PRs × 2.5 pushes = 70 | 5 | 350 |
| PR full job (cancel-in-progress leaves ≈ 1.5 per PR) | 42 | 12 | 504 |
| Merge to main (image build when backend changed ≈ 60%; deploy; staging smoke) | 28 | ≈ 12 | 336 |
| Nightly full run (≈ 20 nights with changes) | 20 | 25 | 500 |
| Scheduled staging work | 0 (Cloud Scheduler) | — | 0 |
| Round 3: cache restore/export instead of the registry pull (≈ +1 min on PR full, nightly and main) | 90 | 1 | 90 |
| **Total** | | | **≈ 1,780 of ≈ 2,000 (89%)** |

Controls: the CTO checks Settings → Billing → Actions usage on the 1st and the 20th of each month (STATE.md). If usage passes 1,600 minutes before the 20th, the nightly run moves to every second night and `full-e2e` labels are paused. If it is still over budget, that is a user decision: add a payment method (pay-as-you-go), make the repo public, or a self-hosted runner. Not needed on this estimate.

## Consequences
- PRs get fast feedback without the 1 GB image build; the status graph for gates comes from nightly/main full runs (TEST_PLAN §5.2 rule 4).
- A regression that only the full E2E finds is caught on the next nightly, not on the PR; the PR author fixes it first thing (rule in TEST_PLAN §6.2).
