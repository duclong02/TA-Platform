# TA Talent Hub — Implementation Plan (Milestone 1)

Owner: Agent 3 (delivery-planner) · Task: P2-003c (G2 round 3, after review 2), tidy-up P2-003d, P2-003e (G2 review 3 fixes); G3M M1.5 documentation follow-up (R1-09, C-2), 2026-12-27 · Date: 2026-12-12, updated 2026-12-27 · Status: G2 passed; updated to the M1.5 build (§0.A) · Contract `contracts/openapi.yaml`: unchanged by this update
Round 2026-12-27 inputs: `docs/plan/CTO-decisions-2026-12-27.md` (#31–#52), `answers-log.md` Q-065–Q-068, `docs/review/G3M-M1.5-review-1.md` (R1-03, R1-09), `-review-2.md` (C-2, C-3), TEST_PLAN rev 10 §5.2.1, and the merged code (`apps/backend/Dockerfile`, `infra/gcp/*`, migrations 0008–0013).
Inputs: `docs/requirements/{REQUIREMENTS,backend,frontend,interactions}.md` (interactions round 4), `flows.yaml`, `answers-log.md` (Q-001…Q-058), `CONTEXT.md`, `docs/WORKFLOW-GRAPH.md`, `G2-review-1.md`, `G2-review-2.md`, `G2-review-3.md`, `docs/plan/CTO-decisions-2026-12-12.md` (Default (CTO) items #12, #15–#21), `docs/test/TEST_PLAN.md` (**revision 5**, TC-001…TC-151).
Outputs that go with this plan: `docs/adr/0001…0017` (all Accepted), `contracts/openapi.yaml` (1.0.0-draft), `docs/requirements/flows.planned.yaml` (flows.yaml with operationIds; round 3: unchanged by me — the CTO set `ambient: true` on INT-010.1, which `listPositions` already names in `x-flow-steps`).
Test plan: `docs/test/TEST_PLAN.md` (Agent 4). This plan does not repeat it. **Exit criteria per sub-milestone are written once, in TEST_PLAN §5.2** (rev 5); §3 below points to it and does not copy the TC list. Every task names real TC IDs from TEST_PLAN rev 5. The round-3 requests `S-01…S-05` of §12.1 are now TC-147…TC-151 (P2-003d).

## 0. Change log

| Version | Date | Change | Affected tasks |
|---|---|---|---|
| 1.0.0-draft | 2026-12-11 | First plan + contract | all |
| 1.0.0-draft (round 2) | 2026-12-12 | G2 review 1 fixes (below); user decisions Q-046…Q-053 applied; ADR-0008…0017 Accepted (Q-046); 15 new tasks T-061…T-075; TC placeholders replaced by real TC IDs | see tables |
| 1.0.0-draft (round 3) | 2026-12-12 | G2 review 2 fixes (§0.0); Q-054…Q-058 and the CTO defaults (#15–#20) applied; contract: `ParseItem.pagesRead`/`totalPages`, `Retry-After: 60`, 400 `VALIDATION_FAILED` for a bad merge target, `ErrorDetailsPhoto` on `IMAGE_TOO_LARGE`/`UPLOAD_UNREADABLE`, Q-054 text, `runMaintenance` without the Neon/alert work; new Cloud Run job `tahub-ops`, ops bucket, one secret set per runtime; TEST_PLAN rev 4 IDs (TC-136…TC-146) in every Verify line | T-005, T-009, T-010, T-011, T-014, T-025, T-029, T-031, T-035, T-036, T-037, T-039, T-040, T-041, T-044, T-045, T-046, T-053, T-054, T-059, T-061, T-066, T-068, T-069, T-070 |
| 1.0.0-draft (round 3, tidy-up P2-003d) | 2026-12-12 | Before G2 review round 3; contract unchanged. (1) BE-045 AC4 strict boundary (CTO decision #21): after a successful post-deletion dump every dump **7 days old or older** is deleted, never more than 7 dump files, a failed forced dump deletes nothing and alerts (ADR-0012, T-053, §1.3, §7.4, D-25). (2) ADR-0017: `maintenance-hourly` no longer reads the Neon API (that is `ops-hourly` → `tahub-ops`); staging has four Scheduler jobs. (3) T-054: `db_quota_suspended`/`db_unavailable` are metrics only, no Admin-channel policy carries them; each Admin gets exactly one email from `tahub-ops` (TC-136). (4) TEST_PLAN rev 5 §11.3 item 11 test hooks: per-runtime probe jobs / impersonation (T-010), disposable Neon project with its own project-scoped key (T-068), `spawnIsolated()` stub-tool seam and canary secret mount (T-036, T-069), scannable `pg_dump` stub and `BACKUP_DATE_OVERRIDE` (T-053), call-recording Cloud Monitoring stub (T-054, T-070). (5) S-01…S-05 replaced by TC-147…TC-151 in Verify lines | T-010, T-036, T-037, T-048, T-053, T-054, T-059, T-068, T-069, T-070 |
| 1.0.0-draft (round 4, P2-003e) | 2026-12-12 | G2 review 3 fixes (§0.00). (1) R3-01: R2 lifecycle backstop on `daily/` of the backups bucket is **45 days** (was 10), set by T-010/T-059 from `infra/r2/backups-lifecycle.json` and checked against the live bucket in T-053/T-059 (ADR-0012). (2) R3-02: `tahub-ops` is two job definitions with a fixed mode: `tahub-ops` (`--mode=hourly`, Scheduler only, DB only in the 02:00 ICT window) and `tahub-ops-refresh` (`--mode=refresh`, started by the API after a user change, reads the DB once); the API's `run.invoker` moves to `tahub-ops-refresh`; the invoker accounts `tahub-scheduler-<env>` and `tahub-tasks-<env>` are in the ADR-0012 rights table and in `pnpm iam:check` (TC-148). (3) R3-03: contract `ParseItemSummary.required` now lists `pagesRead` and `totalPages` (nullable); `info.version` stays 1.0.0-draft. (4) R3-04: ADR-0012's outage banner quotes FE-020 AC7. §12.2 items 15–16 list the TEST_PLAN changes for Agent 4 | T-010, T-014, T-039, T-046, T-053, T-059, T-070 |
| M1.5 documentation follow-up | 2026-12-27 | G3M M1.5 review 1 R1-03, R1-09 and review 2 C-2: the plan, ADR-0011 (round 4) and ADR-0012 (round 4) follow the CTO decisions #32–#52, Q-068 and the M1.5 build (§0.A). M1.5 is DONE locally with staging exit items (#51, #52). No requirement, TC or contract change | T-010, T-036, T-049, T-050, T-051, T-052, T-053, T-054, T-065, T-070, §1, §3, §6, §7 |

### 0.A G3M M1.5 follow-ups (R1-03, R1-09, C-2): each change and its source

| Item | Change | Source | Where |
|---|---|---|---|
| R1-09 (a) | Backend image on Debian 13 trixie; PostgreSQL 17 client and server in the one image (backup and restore-test jobs); no separate `postgres:17` backup image | #32; Dockerfile | ADR-0011 round 4, ADR-0012 round 4, T-036, T-053 |
| R1-09 (a) | Per-child memory limits as built; vips combine under the 768 MiB RSS watchdog; `VIPS_BLOCK_UNTRUSTED=1` | #33 | ADR-0011 round 4, T-036 |
| R1-09 (a) | Image scan blocks only fixable High/Critical OS findings; unfixed ones listed and re-checked nightly; npm advisories always block. Nightly: scan after the benchmark upload | Q-068, #34 | ADR-0011 round 4, T-065, §6 |
| R1-09 (b) | T-049: storage deletes inside the DB transaction, failure → rollback + 503 retryable, no outbox for a talent deletion | #41 | T-049 (INT-009 wording is Agent 1's, §0.3 item 6) |
| R1-09 | Deploy account `run.developer` on the two ops jobs (the one overrides exception); `tahub-smoke-<env>` secret; no pepper; api max instances 3, both services gen2; UTC sessions (migration 0011, pool `-c TimeZone=UTC`) | #35, #36, #37, #38, #39 | ADR-0012 round 4, T-010, §1.1, §6 |
| R1-09 | `backup_runs` columns, restore check "every table count equal and ≥ 1 user", backup jobs without retries; stale Neon reading alerted, guard arithmetic unchanged | #42, #46 | ADR-0012 round 4, T-053 |
| R1-09 | Outage start (3 distinct minutes within 10, or at once on quota) and end (24 h without a 503 signal); a database outage does not fail `tahub-ops` or `tahub-ops-refresh`; Cloudflare/Monitoring read failures mailed once a day | #43, #45, #47, #49 | ADR-0012 round 4, T-070 |
| R1-09 | Eight alert policies incl. `ops-failed`, `ops-silent`, `neon-usage-stale`, `storage-drift` (max(1 MiB, 0.5%) on two ICT days); 5xx excludes 503; migrations 0012 (`backup_runs`), 0013 (`storage_drift_bytes`) | #44, #46, #48 | ADR-0012 round 4, T-051, T-054 |
| R1-09 | Usage page `/admin/usage`; delete confirmation phrase chosen by the frontend and shown in the dialog | #40 | T-050, T-052 |
| R1-03, C-2 | M1.5 DONE locally; the staging-only evidence is the staging exit list of TEST_PLAN §5.2.1; the T-053 forced-dump failure cases are proven by the local/CI job specs, not on staging | #51, #52 | §3, T-053, T-054, T-070, M1.5 Done when, §7.2 |
| R1-09 | Verify lines changed to commands that exist (image build from the repository root, `image-check.sh`, `96-observability-check.sh`, `test:jobs`, runbook commands) | code | T-010, T-036, T-053, T-054, T-070 |

### 0.00 G2 review 3 (round 4): each finding and how it was fixed

| Finding | Fix | Where |
|---|---|---|
| R3-01 MAJOR 10-day backstop deletes the Q-057 kept dumps | Backstop `daily/` expiry set to **45 days** (> 31-day Neon period + 7 kept dumps + R2's 24 h removal lag, with margin); it is only for a job that has stopped working, the job's own rules stay the only normal deletion path, and BE-014 AC1 does not rely on it. Set by T-010 (staging) and T-059 (production) from `infra/r2/backups-lifecycle.json`; T-053 Done-when and T-059 Verify read the live configuration with `aws s3api get-bucket-lifecycle-configuration`. Removing the rule was rejected (a broken job would keep deleted data forever) | ADR-0012, T-010, T-053, T-059, §7.2, §12.2 #15 |
| R3-02 MINOR `tahub-ops` cannot tell an API start from the hourly run | Mode fixed by the job definition, not by the caller: `tahub-ops` (`--mode=hourly`, started only by Scheduler `ops-hourly` as `tahub-scheduler-<env>`, opens the DB only in the 02:00 ICT window) and `tahub-ops-refresh` (`--mode=refresh`, started only by the API after a user change, reads the DB once, no Neon read, no usage emails). No caller has an overrides right; a run with no or another mode exits 2. Invoker accounts `tahub-scheduler-<env>` (run.invoker on the worker and the `tahub-ops`, `tahub-backup`, `tahub-restore-test` jobs) and `tahub-tasks-<env>` (run.invoker on the worker) added to the ADR-0012 table and to the `iam:check` expected-rights file (TC-148 scope) | ADR-0012, ADR-0009, ADR-0017, §1, T-010, T-014, T-059, T-070, §12.2 #16 |
| R3-03 MINOR `ParseItemSummary` page fields optional | `ParseItemSummary.required: [id, status, createdAt, uploadedBy, version, pagesRead, totalPages]`; types stay `[integer, 'null']`. Examples and Spectral re-run | contract |
| R3-04 MINOR (Agent 3 part) banner text | ADR-0012 outage bullet now quotes FE-020 AC7 "Service temporarily unavailable, please try again in a minute" (same as the contract and TC-145). Part (1) is Agent 4's | ADR-0012 |

### 0.0 G2 review 2 (round 3): each finding and how it was fixed

| Finding | Fix | Where |
|---|---|---|
| R2-01 `listPositions` not ambient | CTO set `ambient: true` on INT-010.1 (flows.yaml, flows.planned.yaml). Contract `listPositions` already lists `x-flow-steps: [INT-010.1]`; its description now says it is ambient. T-031 loads it once per app session with INT-010.0. Other pickers checked: the owner picker (`listUsers`, INT-004.5) stays lazy, opened only by the user (TC-133); `listTalentHistory` only on the History tab | contract, T-031 |
| R2-02 FE defaults without contract/task/TC | Contract: `ParseItem.pagesRead` and `totalPages` (required, nullable; also on `ParseItemSummary`; names as in TC-141/TC-146), `Retry-After` required with value 60 on every 503, 400 `VALIDATION_FAILED` (`merge_target_missing`, `merge_target_not_a_match`) on `createTalent`/`approveParseItem`/`resolveParseItemManually` plus an example. Tasks: T-035/T-037 store the page counts in the result transaction, T-039 returns them, T-046 shows FE-021 AC4 (TC-146), T-040 covers FE-020 AC4 (503 does not pause the 2-minute limit), AC6 (thumbnails stay, pre-upload pixel check, `photoIndex`) and AC7 (banner, one retry after 60 s, "Try again"; TC-145); T-025/T-044/T-045 implement the merge-target rule (TC-135) | contract, T-025, T-035, T-037, T-039, T-040, T-044, T-045, T-046 |
| R2-03 deletion vs skipped backups | User decision **Q-058** (deletion wins) and CTO default **BE-045 AC4**: ADR-0012 "Round 3 — deletion wins" (pending-deletion test, forced dump up to 100%, date-based deletion of every dump older than 7 days after a successful post-deletion dump, nothing deleted when the forced dump fails); T-053 Covers BE-045 AC3/AC4 | ADR-0012, T-053 |
| R2-04 secrets in untrusted-input services | (a) one secret set per runtime and env: `api`, `worker`, `ops`, `backup` (8 versions, ≈ $0.12/month); (b) recipient cache and alert state moved to a new bucket `tahub-<env>-ops`; only the backup jobs hold backups-bucket tokens; (c) new Cloud Run job **`tahub-ops`** (Scheduler `ops-hourly`; started by the API after a user change) does the Neon usage read, 70/90% alerts, outage email, recipient refresh, channel sync and the Workers-requests check; the worker keeps only DB app role + CV bucket; budget and policies use fixed channel slots so no runtime needs billing rights; (d) every child process starts with an empty environment plus an allow-list, secrets come as a mounted file, and T-036 spikes network-less children and a separate uid; (e) R-012 restated: Neon has no read-only key; a **project-scoped** key (Editor, cannot delete the project) is held only by `tahub-ops` | ADR-0009/0011/0012/0017, §1, T-010, T-014, T-036, T-041, T-054, T-068, T-070, §8 |
| R2-05 stale text | D-12/D-23/D-24 recorded as settled (Q-054…Q-057) in §9, ADR-0011, ADR-0012 and the contract; every "TC needed (N-0x)" replaced by TC-136…TC-143 (§12.1 keeps the mapping); TEST_PLAN rev 4 cited; INT-013 added to the Covers of T-005, T-010, T-011; §3 no longer copies the exit TCs | §3, §4, §9, §11, §12 |
| R2-06 R-004 0.5 GB | Agent 1 (CTO did: 1 GB configurable). Plan already used 1 GB | — |
| R2-07 `prlimit --as` kills valid files | T-036 measures peak VSZ/RSS for a 40 MP HEIC, a 10-photo capture, a large DOCX and a 20-page scan; rule and fallback (`vips` CLI, `MALLOC_ARENA_MAX=2`, RSS watchdog) in ADR-0011; T-069/T-037 use the chosen variant | ADR-0011, T-036, T-037, T-069 |
| R2-08 CI pulls from Artifact Registry | CI uses the GitHub Actions layer cache (`buildx type=gha`); Artifact Registry only for deploys; CI guard against registry pulls; cost ≈ US$1.5/month, minutes ≈ 1,780 of 2,000 | ADR-0017, T-009, §6 |
| R2-09 T-066 file owner | Script moved to `tests/tools/guard-repo/` (Agent 4's area); root script `pnpm guard:repo` calls it | §2, T-066 |
| R2-10 which photo was too large | `ErrorDetailsPhoto {photoIndex, megapixels}` required on `IMAGE_TOO_LARGE`, optional `{photoIndex}` on `UPLOAD_UNREADABLE`, if/then rules and examples (22 examples valid, 9 negatives rejected) | contract, T-069, T-040 |
| §3 stale exit subset | §3 now says "TEST_PLAN §5.2 row M1.n" for every slice | §3 |

### 0.1 G2 review 1: each finding and how it was fixed

| Finding | Fix | Where |
|---|---|---|
| **G2-01** BLOCKER: two milestone schemes, risks tested late | One scheme, **M1.0–M1.6**, used for E2E tags (`@M1.n`), graph run IDs (`--run M1.n`) and exit tables; TEST_PLAN rev 2 already adopted it (§5.2 is the single exit table). Risk smokes pulled forward: TC-121 proxy (M1.0, T-067), TC-019 sign-in on real phones (M1.1, T-071, with T-058 started in M1.0), TC-104/TC-102 at 20,000 talents (M1.2, T-072), TC-068/TC-070 parse latency and TC-019 upload/photo part (M1.3, T-073), TC-063 real-CV sample A (M1.3, T-060). Full runs stay in M1.6 (T-055, T-057, T-074) | §3, §4 |
| **G2-02** BLOCKER: FE operations in no flow | Checked the CTO's new steps against the contract: INT-004.4 `listTalentHistory`, INT-004.5 `listUsers`, INT-010.0 `listValueLists` + `extraOperationIds: [listProvinces]`, INT-012.1 `getCurrentSession`, INT-013.1 `getHealth`, INT-014.1 `runMaintenance`, INT-006.5 `runParseJob` all exist with those operationIds; `x-contract-only` removed; every operation now has `x-flow-steps`, and every flow step's operation lists that step (script check, §0.3). `flows.planned.yaml` needs no change. Changes still needed in interactions.md/flows.yaml are in §0.3 | contract, §0.3 |
| **G2-03** MAJOR: `Error.details` `oneOf` breaks ajv | `details` is now `anyOf` (for generated types) plus `allOf` if/then rules keyed on `code`: `VALIDATION_FAILED`, `VERSION_CONFLICT`, `DUPLICATE_DECISION_REQUIRED` and `SERVICE_UNAVAILABLE` must carry their typed `details`. `Error.examples` holds one valid example per `ErrorCode` (20). Checked with a 2020-12 validator: all 20 examples valid, the round-1 failing case now valid, 5 negative cases rejected. The self-test is part of T-003 (TC-096) | contract, T-003 |
| **G2-04** MAJOR: Neon hard limits, no metric source, ADR-0009/0010 contradiction | Q-047 applied: compressed nightly dumps; alert at **70% of egress (5 GB) and CU-hours (100)** to every active Admin (Q-049); the user upgrades Neon before suspension. Metric source named: Neon API `GET /projects/{id}` (`data_transfer_bytes`, `compute_time_seconds`), verified by spike T-068, fallback weekly console check. Dumps skipped on unchanged days (server-side copy, no Neon egress); fail-safe skip at 90% with urgent alert. SQLSTATE 53000 behaviour documented (503 `SERVICE_UNAVAILABLE`, banner, alert from an R2 recipient cache, recovery runbook). Contradiction fixed: hourly maintenance is R2/Neon-API only, the database part runs once a day with the backup; CU-hour cost computed (≈ 10.6 CU-h/month hourly vs ≈ 1 CU-h daily; total ≈ 56 of 100 at a fixed 0.25 CU). G4 check: 20k projection below 70% or upgrade done | ADR-0004/0009/0010/0012, T-041, T-053, T-054, T-068, T-070, §7 |
| **G2-05** MAJOR: search text in request logs | Search moved to `POST /talents/search` (operationId stays `listTalents`, so flows do not change); the Worker never logs URLs/bodies; FE keeps search text out of the page URL; TC-113 extended to staging platform logs (TC-126 for the POST) | contract, ADR-0008/0014, T-008, T-024, T-027, T-056 |
| **G2-06** MAJOR: untrusted photos decoded in the API | The user kept combining in the API with SHA-256 of the combined PDF (Q-050). Fix: header check (≤ 40 MP per photo, the approved ADR-0011 cap) before any decode; decode + combine in a child process under `prlimit` (768 MB, 20 s CPU), 25 s wall timeout, process-group kill; one combine at a time per API instance (503 after 20 s wait); API memory 2 GiB; deterministic PDF. New codes `IMAGE_TOO_LARGE`, `UPLOAD_UNREADABLE`, `SERVICE_UNAVAILABLE`. TC-073 (pixel bomb) can only reach the child process | ADR-0010/0011, contract, new T-069 |
| **G2-07** MAJOR: test hooks without tasks | New tasks: T-061 injectable clock + config overrides (Resend/storage/queue/Neon endpoints, rate limits, parse timeout and budget, signed-URL TTLs, upload expiry, free limits) with a guard that refuses test hooks outside local/CI; T-062 hang/crash/fixed parsers + fault-injecting queue; T-063 synthetic data generator `tests/tools/synthdata/`; T-064 500-CV labelled synthetic benchmark + baseline (TC-060); T-065 dependency and image vulnerability scan (TC-112); T-066 aggregate-schema and PII repo guard (TC-120) | §4 |
| **G2-08** MAJOR: CI minutes | PR = lint/typecheck/unit/integration/contract + `@smoke` E2E (desktop) only; image built only when `apps/backend/**` changed; full E2E (3 projects), benchmark and image scan on main/nightly (nightly only when `main` changed). Estimate ≈ 1,690 of 2,000 minutes/month with a 1st/20th-of-month check. Staging maintenance cadence: hourly via Cloud Scheduler (no Actions minutes; ≈ $0.30/month, within Q-048) | ADR-0017, §6 |
| **G2-09** MAJOR: authorisation tags and proxy TC | `x-roles` on **all 30** operations (`PUBLIC`, `ADMIN, RECRUITER`, `ADMIN`, `INTERNAL`) with a Spectral rule `x-roles-required` (lint run: 0 errors). Q-051: `listUsers` readable by Recruiters with full fields; `inviteUser`/`updateUser` Admin-only. `getHealth`: **no session, no data (status + git SHA only), no DB call, but still only via the Worker** (direct `run.app` → 403). Proxy-secret control: task T-067, TC-121 | contract, ADR-0008, T-067 |
| G2-10 MINOR: scheduler only in prod | Staging gets its own 3 Cloud Scheduler jobs (≈ $0.30/month, Q-048), so the scheduler is observed firing in staging (TC-132 staging part) and again in production before go-live | ADR-0010/0012/0017, T-010, T-041, T-053 |
| G2-11 MINOR: Resend domain late | T-058 moved to **M1.0** (request to company IT on day 1); until verified, demos and TC-019 use the Resend account owner's mailbox; TC-013 must pass before M1.6 exit | §3, T-058 |
| G2-12 MINOR: hidden GCP costs | Egress estimate (≈ 2–3 GB/month) in ADR-0002/0012; Q-048: costs accepted, **budget alert at US$5/month**; "$0"/"$1" triggers replaced | ADR-0002, §7.1, T-010, T-054 |
| G2-13 MINOR: 0.5 vs 1 GB | Q-053: limits are configuration, default 1 GB (Neon) and 10 GB (R2) | T-051, §7.1 |
| G2-14 MINOR: parse tight vs 60 s | Queue starts at 3 dispatches/3 worker instances, then sized from T-036/T-073 measurements; page-aware time budget `min(30 s + 6 s × pages, 110 s)`; OCR at 200 dpi, 300 dpi only for low-confidence pages; OCR stops at the budget and drafts from pages read; limit hits → `FILE_UNREADABLE` (no retry) | ADR-0009/0011, T-035, T-037, T-073 |
| G2-15 MINOR: new behaviours | Q-052: PDF > 20 pages → `FAILED/FILE_TOO_LONG` (BE-032 AC4; enum added); Q-053 confirmed D-19/21/22. The remaining Agent-3 limits (DOCX bomb limits, pixel caps, limit-hit reason) are listed in §9 for confirmation | contract, ADR-0011, §9 |
| G2-16 MINOR: benchmark paths | Adopted TEST_PLAN §7.6: `tests/benchmarks/real-cv/`, result `docs/test/benchmark-results/real-cv-<yyyy-mm-dd>.json` (schema-checked, TC-120), sample A (M1.3, information) and sample B = "the 300" of BE-031 AC1 (gate, M1.6); the CTO reads only the JSON | T-042, T-060, T-074 |
| G2-17 MINOR: Verify lines | Every Verify line is a command; root scripts added to §2 (`benchmark:*`, `perf:*`, `synthdata`, `guard:repo`, `scan:*`, `hooks:selftest`, `smoke:proxy`, `neon:usage`); T-004 runs the generator twice with `--out`; T-009 uses `gh run list` | §2, §4 |
| G2-18 MINOR: names | Security scheme renamed `googleOidc` (callers: Cloud Tasks, Cloud Scheduler, CI via WIF). `deactivated`, `ADMIN_BOOTSTRAP_EMAIL`, `X-Client-IP` are the contract/ADR names (Agent 4 aligned them) | contract |
| G2-19 MINOR: upload quirks | `image/heif` allowed; empty `File.type` sent as `""` and mapped from the extension; `Content-Length` documented as browser-set; type/size/page codes are normative (no schema enum/max that pre-empts them) | contract, ADR-0010, T-034, T-040 |

### 0.2 User decisions applied (answers-log, batch 8)
Q-046 ADR-0008…0017 Accepted · Q-047 Neon quota rules (ADR-0012) · Q-048 small GCP costs, US$5 budget alert · Q-049 alerts to every active Admin · Q-050 combine photos in the API, SHA-256 of the combined PDF (ADR-0011 isolation) · Q-051 Recruiters read the full user list · Q-052 PDF > 20 pages → `FILE_TOO_LONG` · Q-053 configurable limits; approval defaults (position/channel optional, status `NEW`); no duplicate check on edit; D-19/D-21/D-22 settled; P-01…P-17 approved.
Batch 9–10 (round 3): Q-054 multi-match → merge into the one talent TA picks (D-12) · Q-055 keep the 40 MP photo cap (D-23a) · Q-056 limit hit → `FILE_UNREADABLE` without retry; OCR out of time drafts from the pages read (D-23b/c) · Q-057 skip the dump above 90% egress with an urgent alert, keep the last 7 (D-24) · Q-058 after a deletion the next dumps run unless above 100% (BE-045 AC3). CTO defaults: FE-020 AC4 (503 does not pause the 2-minute limit), AC6, AC7; FE-021 AC4; BE-035 AC1 (400 for a bad merge target); BE-045 AC4.

### 0.3 Changes needed in files I do not own (for the CTO)
For **Agent 1** (`interactions.md`, `flows.yaml`):
1. **INT-013.1** says `getHealth` returns 200 "when the backend and database are reachable (used by uptime checks and the proxy)". The contract deliberately does **no database call** (an uptime check must not wake Neon, ADR-0004/0009), and the Worker does not call it. Proposed text: "Monitor → BE `getHealth()` → 200 when the backend is reachable; no database call; used by deploy smoke tests and the FE health page."
2. **INT-014.1**: add "hourly; the database part runs once a day; alerts go to every active Admin (Q-049)". Optional wording fix, no step change.
3. **INT-006.6** `repeat: true`: already present in flows.yaml and flows.planned.yaml (added by the CTO during this round). No action.
4. **Ambient calls**: `getCurrentSession` (INT-012.1, once per app load) and `listValueLists`/`listProvinces` (INT-010.0, when a form opens) are also observed inside other flows' steps (for example INT-004.2 when the profile page loads). Unless the generator treats them as allowed cross-flow calls, they show as DEVIATED. Proposal: an `ambient: true` marker on INT-012.1 and INT-010.0 in flows.yaml, and a generator rule (Agent 4) that does not count an ambient step's operations as "extra" in other steps. The FE caches both for the app session to keep the calls rare.
No change is needed in `flows.planned.yaml` (I left it untouched; the CTO's quoting of `action` values and `repeat: true` were made in parallel): all 30 operationIds kept their names (`listTalents` moved from `GET /talents` to `POST /talents/search` but kept its ID).

5. **Round 3, INT-014.1** (R2-04): the usage alerts no longer run inside `runMaintenance`; they run in the Cloud Run job `tahub-ops` (Scheduler `ops-hourly`), which has no HTTP operation. Proposed text: "SCHEDULER → BE `runMaintenance()` hourly: delete abandoned incoming uploads; the database part once a day. Usage alerts to all active Admins are sent by the scheduled ops job (ADR-0012), not by this call." No step or operationId change; if Agent 1 wants the ops job in the graph, it would be a new `external: true` step with no operationId (generator support needed, Agent 4).

6. **G3M M1.5 R1-09 (b), INT-009** (CTO decision #41): the deletion now deletes the storage objects inside the database transaction, before the rows, and commits only after every object is gone; a storage failure rolls back with 503 retryable. INT-009 should say that the commit follows the storage deletes. No step or operationId change.

For **Agent 4** (`TEST_PLAN.md`): see §12 (value changes: staging Scheduler, photo cap rejects at completion with 400 instead of FAILED, reason code for limit hits, `FILE_TOO_LONG` in the benchmark aggregate schema).

---

## 1. Architecture overview

### 1.1 Components
```mermaid
flowchart LR
  subgraph Browser[TA browser - desktop / iPhone Safari / Android Chrome]
    SPA[Next.js static app]
  end
  subgraph CF[Cloudflare free]
    W[Worker tahub-env.workers.dev<br/>static assets + /api/* forwarder<br/>no URL/body logging]
    R2[(R2 private buckets<br/>tahub-env-cv: incoming/, cv/<br/>tahub-env-backups: daily/<br/>tahub-env-ops: alert-recipients, alert-state, neon-usage)]
  end
  subgraph GCP[Google Cloud - asia-southeast1]
    API[Cloud Run tahub-api<br/>NestJS ROLE=api, 2 GiB<br/>+ isolated combine child]
    WK[Cloud Run tahub-worker<br/>NestJS ROLE=worker, IAM only<br/>DB app role + CV bucket only]
    CT[[Cloud Tasks queue parse-cv]]
    SCH[[Cloud Scheduler per env<br/>maintenance-hourly, ops-hourly, backup-daily, restore-test-monthly]]
    JOB[Cloud Run Jobs<br/>tahub-backup, tahub-restore-test]
    OPS[Cloud Run Job tahub-ops<br/>Neon usage, alerts, channel sync]
    SM[(Secret Manager<br/>one secret per runtime)]
    MON[[Cloud Monitoring + Billing budget US$5]]
  end
  NEON[(Neon Postgres<br/>Singapore, 0.25 CU)]
  NAPI[Neon API<br/>usage numbers]
  RS[Resend<br/>company domain]

  SPA -- same origin /api/* + cookie --> W
  SPA -- presigned PUT/GET --> R2
  W -- X-Proxy-Auth, X-Client-IP --> API
  API --> NEON
  API --> R2
  API --> CT
  API --> RS
  CT -- OIDC --> WK
  SCH -- OIDC --> WK
  SCH --> JOB
  SCH --> OPS
  API -- run tahub-ops-refresh after user change --> OPS
  WK --> NEON
  WK --> R2
  OPS --> NAPI
  OPS -- read-only role --> NEON
  OPS --> R2
  OPS --> RS
  OPS -- channel slots --> MON
  JOB --> NEON
  JOB --> R2
  JOB --> RS
  MON -- email --> U2[Admins]
```
Decisions: ADR-0001…0017, all Accepted (ADR-0008…0017 by Q-046).
Runtime identities (ADR-0012 round 3, R2-04): each runtime has its own service account and one secret (mounted as a file): `tahub-api` (DB app role, CV bucket, Resend, proxy secrets; no pepper, CTO #37; enqueue tasks; may start `tahub-ops-refresh` only), `tahub-worker` (DB app role, CV bucket — nothing else), `tahub-ops` (Neon project-scoped key, DB read-only role, ops bucket, Resend, Cloudflare analytics token; Cloud Monitoring channel editor + viewer; no billing role), `tahub-backup`/`tahub-restore-test` (DB backup role, backups bucket, ops bucket read-only, Resend). Invoker accounts without secrets (review 3): `tahub-scheduler-<env>` (the four Scheduler jobs) and `tahub-tasks-<env>` (the `parse-cv` queue). The CI deploy account `tahub-deploy-<env>` is not a runtime; its `run.developer` on `tahub-ops` and `tahub-ops-refresh` is the one allowed overrides right (CTO #35), and it alone reads `tahub-smoke-<env>` (current proxy key only, for the staging smoke; CTO #36). Database sessions run in UTC (migration 0011 and the pool's `-c TimeZone=UTC`, CTO #39). Child processes (soffice, tesseract, vips, combine) start with an empty environment plus an allow-list (ADR-0011).

### 1.2 Data flow and data model (BE-010, BR-010, data-discovery §4)
Tables (Prisma, ADR-0013): `users`, `sessions`, `sign_in_links`, `rate_limit_events`, `audit_log` (append-only trigger), `talents` (incl. `search_name` generated column, `review_status`, `consent_status`, `owner_id`, `version`, `provenance jsonb`), `talent_contacts` (`normalized_value`), `talent_experiences`, `talent_educations`, `talent_skills`, `talent_items`, `consents`, `applications`, `positions`, `position_levels`, `position_departments`, `value_lists` + `value_list_items`, `provinces`, `talent_history` (field-level old/new), `uploads`, `upload_parts`, `cv_files` (sha256 unique, storage key, pdf rendition key, pages, text-layer flag, bytes), `parse_items` (status, reasons, draft jsonb, consent_default, version, attempt, processing_started_at, `total_pages`, `pages_read`), `storage_delete_outbox`, `backup_runs` (kind: `dump`, `copy_unchanged`, `skipped_quota`, `restore_test`; `forced`, `result`; `raw_bytes`, `kept_bytes`, `write_marker`, `table_rows`, CTO #42, migration 0012), `db_write_marker`, `usage_counters` (incl. `storage_drift_bytes`, migration 0013, CTO #48). Round 3: the alert state (last level sent per metric and period) lives in the ops bucket (`ops/alert-state.json`), so the hourly ops job never opens a database connection. Database roles: `tahub_app` (runtime DML), `tahub_ops_ro` (`SELECT` on `users`, `usage_counters`), `tahub_backup` (read for `pg_dump`, `INSERT` on `backup_runs`); DDL only through the CI migration URL.
No columns for hobbies, bank, social-insurance or health (NFR-005, BE-010 AC2).

### 1.3 Sequences for the async and cross-system flows

**Sign-in (INT-001, INT-012, ADR-0015)**
```mermaid
sequenceDiagram
  participant U as User
  participant FE as SPA
  participant W as Worker
  participant API
  participant DB as Neon
  participant EM as Resend
  FE->>W: GET /api/v1/auth/sessions/current (app load, INT-012.1)
  W->>API: forward
  API-->>FE: 401 -> sign-in page (INT-012.1x)
  U->>FE: email
  FE->>W: POST /api/v1/auth/sign-in-links
  W->>API: + X-Client-IP, X-Proxy-Auth
  API->>DB: user active? rate limits (5/email/h, 20/IP/h)
  opt allowed
    API->>DB: insert sign_in_links(token_hash, +1h)
    API->>EM: send link https://<fe>/sign-in/confirm#t=<token>
  end
  API-->>FE: 202 (always identical)
  U->>FE: open link, press "Sign in"
  FE->>W: POST /api/v1/auth/sessions {token}
  W->>API: forward
  API->>DB: consume token (single use), create session
  API-->>FE: 200 + Set-Cookie __Host-tahub_session (first-party)
```

**Upload → combine (photos) → background parse → poll (INT-006, ADR-0009/0010/0011)**
```mermaid
sequenceDiagram
  participant FE as SPA
  participant W as Worker
  participant API as tahub-api
  participant CH as combine child (prlimit)
  participant R2
  participant CT as Cloud Tasks
  participant WK as tahub-worker
  participant DB as Neon
  FE->>W: POST /cv-uploads {kind, files[], consentSource}
  W->>API: forward
  API->>DB: insert upload (+24h)
  API-->>FE: 201 targets[] (presigned PUT, 10 min, signed Content-Type/Length)
  FE->>R2: PUT bytes -> incoming/<uploadId>/<i>
  FE->>W: POST /cv-uploads/{id}/complete
  W->>API: forward
  API->>R2: HEAD (size<=10MB), GET first bytes (magic)
  alt images (photo capture or single image)
    API->>API: wait for the instance's combine slot (<=20 s, else 503)
    API->>CH: header check (<=40 MP/photo) then decode+combine (768 MB, 25 s)
    CH-->>API: deterministic PDF | IMAGE_TOO_LARGE | UPLOAD_UNREADABLE
  end
  API->>API: SHA-256 (file or combined PDF)
  alt rejected
    API->>R2: delete incoming parts
    API-->>FE: 400
  else same SHA-256
    API->>R2: delete incoming parts
    API-->>FE: 200 DUPLICATE_FILE (existing item/talent)
  else new
    API->>R2: copy -> cv/<sha256>, delete incoming
    API->>DB: tx insert cv_file + parse_item PROCESSING
    API->>CT: createTask(parseItemId)
    API-->>FE: 202 parseItemId
  end
  CT->>WK: POST /internal/parse-jobs (OIDC)
  WK->>DB: claim (attempt+1, still PROCESSING, <5 min)
  WK->>R2: GET file
  WK->>WK: pages>20 -> FILE_TOO_LONG; convert (soffice, isolated) / OCR 200 dpi within budget / rules / normalise / duplicate check
  WK->>DB: tx: PARSED + draft | FAILED + reasons
  WK-->>CT: 200 (limit hit -> FILE_UNREADABLE, no retry; other error -> 500 retry, max 3 attempts, then PARSER_ERROR)
  loop every 3 s, max 2 min
    FE->>W: GET /parse-items/{id}
    W->>API: forward (read-time sweep: PROCESSING > 5 min -> FAILED/PARSER_ERROR)
  end
```

**Approve / resolve with duplicate decision (INT-007, INT-008)**
```mermaid
sequenceDiagram
  participant FE as SPA
  participant API
  participant DB as Neon
  FE->>API: POST /parse-items/{id}/approve {version, talent, consent, application, duplicateDecision?}
  API->>DB: BEGIN; lock parse_item; version matches & status PARSED?
  alt stale / already approved
    API-->>FE: 409 VERSION_CONFLICT (details.current.updatedBy)
  else matches not acknowledged
    API-->>FE: 409 DUPLICATE_DECISION_REQUIRED (details.matches)
  else ok
    API->>DB: create or merge talent (checked), consent given, application(cv_file; position/channel optional, status NEW), history, audit; item APPROVED; COMMIT
    API-->>FE: 200 {talentId, merged}
  end
```

**Maintenance, ops job, backup, restore test (INT-014, ADR-0009/0010/0012 round 3)**
```mermaid
sequenceDiagram
  participant S as Cloud Scheduler
  participant WK as tahub-worker
  participant OPS as tahub-ops job
  participant J as tahub-backup job
  participant R2
  participant NA as Neon API
  participant CM as Cloud Monitoring
  participant DB as Neon
  participant EM as Resend
  S->>WK: hourly POST /internal/maintenance (OIDC)
  WK->>R2: list incoming/ (CV bucket), delete objects older than 24 h
  opt 02:00 ICT window (or scope=full)
    WK->>DB: stale PROCESSING -> FAILED/PARSER_ERROR; purge sessions/links/rate events; retry outbox deletes; record sizes
  end
  S->>OPS: hourly run of tahub-ops (--mode=hourly); after a user change the API starts tahub-ops-refresh (--mode=refresh), which does only the opt block below
  OPS->>NA: GET project usage (project-scoped key, no compute wake)
  OPS->>R2: write ops/neon-usage.json
  OPS->>CM: read db_quota_suspended / db_unavailable metric (last hour)
  opt first run at/after 02:00 ICT (hourly mode) or any refresh-mode run
    OPS->>DB: read active Admins + usage_counters (read-only role)
    OPS->>R2: write ops/alert-recipients.json
    OPS->>CM: set emails of channel slots tahub-admin-01..10
  end
  opt a level crossed (70/90% egress or CU-h, 80% storage) or an outage seen, once per level/period (ops/alert-state.json)
    OPS->>EM: email every active Admin (from the ops-bucket cache)
  end
  S->>J: 02:00 ICT run tahub-backup
  J->>R2: read ops/neon-usage.json (read-only token)
  J->>DB: writes since last dump? deletion pending? (backup role)
  alt no writes since last dump
    J->>R2: CopyObject previous dump -> daily/YYYY-MM-DD.dump
  else projected <= 90%, or deletion pending and <= 100% (Q-058)
    J->>DB: pg_dump -Fc --compress=9 (direct URL)
    J->>R2: put daily/YYYY-MM-DD.dump
  else
    J->>EM: urgent alert to every Admin; no dump; nothing deleted
  end
  J->>R2: retention: keep 7 newest; if a deletion is pending, delete every dump 7 days old or older, never more than 7 files (BE-045 AC4); a failed forced dump deletes nothing and alerts
  J->>DB: insert backup_runs
  S->>J: 1st of month run tahub-restore-test
  J->>R2: get newest dump
  J->>J: pg_restore into throw-away local Postgres, sanity checks
  J->>DB: insert backup_runs(kind=restore_test, result)
```
On SQLSTATE 53000 (Neon suspended) every API call that needs the database returns 503 `SERVICE_UNAVAILABLE` (`details.reason=DATABASE_QUOTA`); see ADR-0012 for the full behaviour and the recovery runbook.

---

## 2. Repo layout and tooling (ADR-0001, ADR-0017)

```
/                       pnpm-workspace.yaml, package.json (scripts below), .nvmrc (24), .editorconfig
apps/backend/           @tahub/backend — NestJS; prisma/; src/{auth,users,talents,positions,lists,uploads(+combine/),parsing,parse-items,files,admin,maintenance,quota,common(clock,config,i18n,logging)}; jobs/{backup,restore-test}; Dockerfile
apps/frontend/          @tahub/frontend — Next.js (output: export); src/app/**; messages/{vi,en}.json; edge/worker.ts; wrangler.jsonc
contracts/              openapi.yaml; .spectral.yaml; generated/ (@tahub/contracts: openapi-typescript types)
tests/e2e/              @tahub/e2e — Playwright (desktop + mobile projects), fixtures (synthetic only)
tests/tools/workflow-graph/   @tahub/workflow-graph — generator + flowStep helper (Agent 4)
tests/tools/synthdata/  @tahub/synthdata — synthetic data generator (Agent 4, TEST_PLAN §7.2)
tests/perf/             k6 scripts (search, parse) + seed loader
tests/benchmarks/       synthetic/ (TC-060, baseline.synthetic.json) and real-cv/ (run.ts, aggregate.schema.json; local only)
tests/security/         authz matrix, proxy bypass, upload abuse, log canary scan
tests/smoke/            real-device checklist, staging smoke scripts
docs/test/benchmark-results/  real-cv-<yyyy-mm-dd>.json only (schema-checked by TC-120)
infra/                  docker-compose.yml (postgres:17, minio, mailpit), gcp/*.sh (idempotent gcloud scripts), r2/*.json (CORS, lifecycle), gcp/monitoring/*.json
tests/tools/guard-repo/ @tahub/guard-repo — repository guard (Agent 4, T-066)
scripts/                hooks-selftest.sh (backend-engineer, T-002)
.github/workflows/      ci.yml (fast + full PR jobs), main.yml (build + staging deploy), nightly.yml, deploy-production.yml
```
Tooling: pnpm workspaces; TypeScript strict; ESLint (flat config) + Prettier; husky + lint-staged pre-commit (lint, format, typecheck of touched packages, gitleaks, repo guard); Jest (backend, Nest default) and Vitest + Testing Library (frontend), `@cloudflare/vitest-pool-workers` (edge Worker); Playwright (E2E); k6 (load); Spectral (contract lint, incl. `x-roles-required` and `x-flow-steps-required`); openapi-typescript + openapi-fetch (typed FE client); MSW (FE mocks typed from the contract); ajv (2020-12) response validator compiled from `openapi.yaml` in backend integration tests; Trivy (image scan).

Root scripts (used by every Verify line):
| Script | Does |
|---|---|
| `pnpm db:up` / `pnpm db:down` | docker-compose Postgres 17 + MinIO + Mailpit |
| `pnpm -r lint` · `pnpm -r typecheck` | all packages |
| `pnpm contract:lint` | Spectral on `contracts/openapi.yaml` with `contracts/.spectral.yaml` |
| `pnpm contract:selftest` | validates every `Error.examples` entry (and the negative cases) against `Error` with ajv 2020-12 |
| `pnpm contract:gen` | regenerate `contracts/generated`; CI fails on diff |
| `pnpm --filter @tahub/backend test -- <pattern>` | backend unit |
| `pnpm --filter @tahub/backend test:int -- <pattern>` | backend integration (real Postgres + MinIO, migrations applied, responses validated against the contract) |
| `pnpm --filter @tahub/frontend test -- <pattern>` | frontend unit/component |
| `pnpm --filter @tahub/frontend test:edge` | Worker proxy tests |
| `pnpm stack:up` | full local stack: compose + api + worker + `wrangler dev` (one origin at http://localhost:8787), test hooks on |
| `pnpm e2e -- --grep <tag>` | Playwright against `pnpm stack:up` (or `E2E_BASE_URL`) |
| `pnpm --filter @tahub/workflow-graph test` | generator unit tests (TC-118) |
| `pnpm workflow-graph -- --run <M1.n\|release> [--out <dir>] [--mode consistency\|status]` | graph generator (WORKFLOW-GRAPH.md); default `--out docs/reports/workflow-graph/<run>` |
| `pnpm synthdata -- <talents\|cvs\|photos\|edge-files\|users> …` | synthetic data (TEST_PLAN §7.2) |
| `pnpm fixtures:verify` | manifest SHA-256 check + "SYNTHETIC TEST DATA" marker on every committed fixture |
| `pnpm guard:repo` | runs `tests/tools/guard-repo` (TC-120): aggregate-schema check of `docs/test/benchmark-results/`, PII patterns, unlisted documents |
| `pnpm hooks:selftest` | in a temporary clone: a commit with a lint error and a commit with a fake secret are both refused |
| `pnpm scan:deps` | `pnpm audit --audit-level high` (exceptions file `security/audit-exceptions.json`) |
| `pnpm scan:image -- <image>` | Trivy, fail on High/Critical without a recorded exception |
| `pnpm smoke:proxy -- --env stg` | TC-121 staging part (direct `run.app` calls, spoofed headers) |
| `pnpm neon:usage -- --env stg` | prints Neon API usage fields next to the expected console values (T-068; uses the project-scoped key from the `ops` secret) |
| `pnpm iam:check -- --env stg` | compares every runtime's and invoker account's (`tahub-scheduler`, `tahub-tasks`) service-account roles, secret access and R2 token scopes with the ADR-0012 table; exits 1 on any extra or missing right (T-010) |
| `pnpm perf:seed -- --env stg --count <n>` | loads `synthdata talents` into staging Neon, then `ANALYZE` |
| `pnpm perf:search -- --env stg [--duration 2m\|5m]` | k6 TC-104 profile; prints p95/p99 and errors |
| `pnpm perf:db-size -- --env stg` | TC-102 sizes and projection |
| `pnpm perf:parse -- --env stg --n <n> [--burst 10] [--idle]` | TC-068 profile; p95 from `completeCvUpload` response to terminal status |
| `pnpm benchmark:synthetic` | TC-060 on the 500-CV labelled set; compares with `tests/benchmarks/synthetic/baseline.synthetic.json` |
| `pnpm benchmark:real-cv -- --dir <local path> --sample <A\|B> --seed <n>` | TEST_PLAN §7.6; refuses to run when `CI` is set or in a cloud sandbox; writes only `docs/test/benchmark-results/real-cv-<date>.json` |

Branches: trunk-based, `t/T-NNN-slug`, squash merge, Conventional Commits; BE and FE work in separate worktrees after the contract freeze (CLAUDE.md).

---

## 3. Milestone M1 as thin vertical slices (one scheme: M1.0–M1.6)

M1 = the whole of REQUIREMENTS §1 "Milestone 1", split into sub-milestones, each usable by TA on its own and each ending in a G3M check. **Exit criteria are TEST_PLAN §5.2** (single source). Every slice's exit also includes the common criteria there, among them "graph all green": `pnpm workflow-graph -- --run M1.n --mode status` on the nightly/main full E2E output, **all VERIFIED, zero DEVIATED, earlier flows still VERIFIED**. E2E tags are `@M1.n` (+ `@smoke`), graph run IDs `M1.n`.

| Sub-milestone | TA can… | Flows | Exit | Early risk smokes in this slice (task) |
|---|---|---|---|---|
| **M1.0 Walking skeleton** | open the staging URL on a phone and see the app shell served through one origin, backend health shown | INT-013 | TEST_PLAN §5.2 row M1.0 + common criteria | proxy bypass (T-067); Neon usage source spike (T-068); runtime identity check `pnpm iam:check` (T-010); Resend domain request sent to IT (T-058 started) |
| **M1.1 Sign-in & users** | be invited, sign in by magic link, switch language, Admin manages users | INT-001, INT-002, INT-003, INT-011.1, INT-012 | TEST_PLAN §5.2 row M1.1 + common criteria | **real iPhone and Android sign-in** (T-071) |
| **M1.2 Talents** | create, find (with/without diacritics), view, edit talents; duplicates on manual create; positions and lists | INT-004, INT-005, INT-010 | TEST_PLAN §5.2 row M1.2 + common criteria | **search p95 and DB size at 20,000 talents** on staging (T-072) |
| **M1.3 Upload & parse** | upload a CV or take photos and see Parsed / Failed within 60 s | INT-006, INT-014 | TEST_PLAN §5.2 row M1.3 + common criteria | **memory measurement of the child processes** (T-036, before T-069/T-037 close); **parse latency, real-device upload** (T-073); **real-CV sample A** (T-060, information) |
| **M1.4 Review & resolve** | approve drafts (merge/keep separate) and resolve FAILED items by hand | INT-007, INT-008 | TEST_PLAN §5.2 row M1.4 + common criteria | — |
| **M1.5 Admin & operations** | Admin deletes a talent permanently, sees usage; daily backups run; Admins get alerts | INT-009, INT-011.2 | TEST_PLAN §5.2 row M1.5 + common criteria on local/CI evidence; the staging-only items, including the rollback rehearsal (T-059 staging part), are the staging exit items of TEST_PLAN §5.2.1, closed before G4 (CTO #51, #52) | Neon 70% alerts to all Admins from `tahub-ops` (T-070) |
| **M1.6 Hardening & release** | use it on their own phones in production (free tier) | all | TEST_PLAN §5.2 row M1.6 and §5.3; release checklist §7.2; `/workflow-graph release` all green with no stub badges | — |

Parallelism: within each slice, after the test-planner's "tests first" task, the backend and frontend tasks run in parallel against the frozen contract (FE against MSW mocks typed from the contract). Tasks marked **HITL** need a human (user, company IT, or CTO); all others are **AFK**.

---

## 4. Tasks

Format per task: Owner · Covers · Depends on · Deliverable · Done when · Verify (+ TCs) · HITL/AFK.
Common Done-when for every task (not repeated): lint + typecheck green, no real personal data in code/fixtures/logs (CLAUDE.md rule 6), contract unchanged unless a change request was approved.

### M1.0 Walking skeleton

**T-001 Monorepo scaffold**
- Owner: backend-engineer · AFK
- Covers: NFR-001, NFR-002
- Depends on: —
- Deliverable: pnpm workspace with `apps/backend` (Nest new), `apps/frontend` (Next.js, `output: 'export'`), `contracts/`, `tests/` packages named as in §2; TS strict base config; ESLint/Prettier; `.nvmrc` 24; every root script of §2 present (stubs that exit 1 with "not implemented" allowed until their task).
- Done when: `pnpm install && pnpm -r build` works from a clean clone; both apps build independently; no import crosses `apps/backend` ↔ `apps/frontend`.
- Verify: `pnpm install --frozen-lockfile && pnpm -r lint && pnpm -r typecheck && pnpm -r build` · TCs: TC-100

**T-002 Pre-commit hooks (setup-pre-commit)**
- Owner: backend-engineer · AFK
- Covers: NFR-001, NFR-002, NFR-005
- Depends on: T-001, T-066
- Deliverable: husky + lint-staged running format, lint and typecheck of touched packages; gitleaks on staged files; `pnpm guard:repo` on staged files; `scripts/hooks-selftest.sh`.
- Done when: a commit with a lint error and a commit with a fake secret are both refused; a staged file with a Vietnamese mobile number outside the fixture allowlist is refused.
- Verify: `pnpm hooks:selftest` (exits 0 only if all three bad commits were refused) · TCs: TC-111, TC-120

**T-003 Contract tooling**
- Owner: backend-engineer · AFK
- Covers: BE-041, NFR-001
- Depends on: T-001
- Deliverable: `contracts/.spectral.yaml` (operationId required, `x-requirements`, `x-roles-required` with allowed values `PUBLIC|ADMIN|RECRUITER|INTERNAL`, `x-flow-steps-required`, error responses use `Error`); `pnpm contract:selftest` (every `Error.examples` entry valid; negative cases: `VALIDATION_FAILED` without details, `VERSION_CONFLICT` with validation details, empty `matches` are rejected); `pnpm contract:gen` (openapi-typescript → `contracts/generated`), CI diff check; ajv 2020-12 validator helper for backend integration tests; MSW handler typing for FE.
- Done when: `contracts/openapi.yaml` lints with 0 errors; self-test passes; generated types compile in both apps.
- Verify: `pnpm contract:lint && pnpm contract:selftest && pnpm contract:gen && git diff --exit-code contracts/generated` · TCs: TC-096, TC-097, TC-119

**T-004 Workflow-graph generator and `flowStep` helper**
- Owner: test-planner · AFK
- Covers: BE-041, NFR-001, INT-001…INT-014 (one graph per flow)
- Depends on: T-001, T-003 (reads `openapi.yaml`)
- Deliverable: `tests/tools/workflow-graph/` per `docs/WORKFLOW-GRAPH.md` §2–§6 and TEST_PLAN §10: generator (Mermaid files, `deviations.md`, `summary.json`, self-contained `index.html`), modes `consistency` (PR) and `status` (gates), `flowStep(stepId, fn)` Playwright helper mapping method+path → operationId, support for `extraOperationIds`, `repeat: true` and (if Agent 1 adds it) `ambient: true`; unit tests with fixtures for every status, a deviation, a branch and an untested requirement; fails on flows.yaml ↔ interactions.md mismatch, duplicate step IDs, unknown operationId, empty operationId.
- Done when: fixture run is byte-identical across two runs; unit tests green; real run on current flows produces all-UNTESTED graphs.
- Verify: `pnpm --filter @tahub/workflow-graph test && pnpm workflow-graph -- --run M1.0 --out /tmp/wg-a && pnpm workflow-graph -- --run M1.0 --out /tmp/wg-b && diff -r /tmp/wg-a /tmp/wg-b` · TCs: TC-118, TC-119

**T-005 Backend skeleton**
- Owner: backend-engineer · AFK
- Covers: BE-041, NFR-001, NFR-005, NFR-008, BE-043 (never log CV content), INT-013 (`getHealth`)
- Depends on: T-001, T-003, T-061
- Deliverable: Nest app with config validation, `ROLE=api|worker` module wiring, global exception filter producing `Error {code, message_vi, message_en, details, requestId}` from a VI/EN catalogue (unit test: every `ErrorCode` and `FailedReasonCode` has both languages), DB-unavailable mapping to 503 `SERVICE_UNAVAILABLE` (`details.reason`, `Retry-After: 60` on every 503), secrets read once from the mounted secret file (never from environment variables), `X-Request-Id` propagation, JSON logging with redaction (emails, phones, tokens, file contents, the `q` search field), `X-Proxy-Auth` guard (constant-time, dual-key window, runs before routing on every `/api/*` path incl. `getHealth`), `Origin` check on non-GET, `x-roles` guard reading the same role table as the contract, `getHealth` with no DB call.
- Done when: health responds `{status, version}` only; request without proxy secret → 403 on every route; logs contain no email/phone/search text in the redaction test; a simulated SQLSTATE 53000 returns 503 with `DATABASE_QUOTA`.
- Verify: `pnpm --filter @tahub/backend test -- common health proxy-guard redaction db-unavailable` · TCs: TC-096, TC-113, TC-074, TC-121, TC-130, TC-136 (503 mapping part)

**T-006 Database baseline and local stack**
- Owner: backend-engineer · AFK
- Covers: BE-040, BE-001, NFR-009, BE-013 (extensions)
- Depends on: T-005
- Deliverable: Prisma setup (pooled/direct URLs), migration 0001: extensions `unaccent`, `pg_trgm`, `f_unaccent()` immutable wrapper; `users`, `sessions`, `sign_in_links`, `rate_limit_events`, `audit_log` with trigger rejecting UPDATE/DELETE, `db_write_marker` with its statement-level trigger function; `infra/docker-compose.yml` (postgres:17, minio, mailpit); `pnpm db:up`.
- Done when: `prisma migrate deploy` on an empty DB works; `SELECT f_unaccent('Đức')` = `Duc`; UPDATE on audit_log raises.
- Verify: `pnpm db:up && pnpm --filter @tahub/backend test:int -- db-baseline` · TCs: TC-094

**T-007 Frontend skeleton**
- Owner: frontend-engineer · AFK
- Covers: NFR-007, FE-002 AC4 (sign-out slot on every page), frontend.md "every screen has loading, empty, error and permission-denied states"
- Depends on: T-001, T-003
- Deliverable: App shell (layout, nav, header with language + sign-out slots), shared state components (Loading, Empty, Error with `message_vi/en`, PermissionDenied, the 503 "temporarily unavailable" banner), typed `apiClient` (openapi-fetch, base `/api/v1`, credentials same-origin, 401 → sign-in redirect), MSW mocks, query-param routing convention (ADR-0003; never put search text or personal data in the page URL), health page showing backend `version`.
- Done when: `next build` produces `out/` with no unsupported static-export feature; component tests for the four states and the banner.
- Verify: `pnpm --filter @tahub/frontend build && pnpm --filter @tahub/frontend test -- shell states` · TCs: TC-105, TC-097

**T-008 One-origin edge Worker (ADR-0008)**
- Owner: frontend-engineer · AFK
- Covers: NFR-008, NFR-007, NFR-005, BE-002 (client IP for rate limits)
- Depends on: T-007
- Deliverable: `apps/frontend/edge/worker.ts` + `wrangler.jsonc` (assets `out/`, SPA not-found handling, `run_worker_first: ["/api/*"]`); forwarding with header strip/set (`X-Client-IP` from `CF-Connecting-IP`, `X-Request-Id`, `X-Proxy-Auth`; strips `X-Client-IP`, `X-Proxy-Auth`, `X-Real-IP`, `X-Forwarded-For` from the browser), `Cache-Control: no-store`, `redirect: manual`, `Set-Cookie` passthrough; logging limited to method, route template, status, duration, request id (no URL, query, headers or body).
- Done when: tests prove spoofed headers from the browser are replaced; static paths never invoke the script; cookie passes through unchanged; a log assertion shows no URL/body is logged.
- Verify: `pnpm --filter @tahub/frontend test:edge` · TCs: TC-121, TC-011 (IP source), TC-018 (one origin), TC-113

**T-009 CI pipeline**
- Owner: backend-engineer · AFK
- Covers: NFR-001, BE-041, NFR-005
- Depends on: T-001…T-008, T-065, T-066
- Deliverable: workflows per ADR-0017 round 2: `ci.yml` (fast job on every push; full job on the latest push with integration, contract, FE export, `@smoke` E2E desktop on the compose stack, graph consistency mode; `concurrency: cancel-in-progress`; image build only if `apps/backend/**` changed; label `full-e2e`), `main.yml` (image build with `docker buildx` and `cache-to: type=gha,mode=max,scope=backend`, push to Artifact Registry for deploys only + Trivy + staging deploy + staging smoke), `nightly.yml` (only if `main` changed: full E2E on 3 projects, TC-060, security TCs, graph status mode artifact); PR full and nightly jobs build the backend image with `--cache-from type=gha,scope=backend --load` and **never pull from Artifact Registry** (ADR-0017 round 3, R2-08; a step fails the job on `docker pull *.pkg.dev/*`); the migration URL is a GitHub Environment secret used only by the migrate step; path filters; caching; branch protection settings documented for the CTO.
- Done when: a PR shows the fast and full jobs green; a failing unit test blocks merge; the nightly skips when `main` did not change; a PR full job log shows the image restored from the `gha` cache and no Artifact Registry pull.
- Verify: `gh run list --workflow ci.yml --branch main -L1 --json conclusion -q '.[0].conclusion'` → `success`; `gh run list --workflow nightly.yml -L2 --json conclusion,displayTitle` shows one run and one skip; `gh run view <PR full run id> --log | grep -c 'pkg.dev'` → 0 · TCs: TC-119 (runs in CI), TC-120, TC-112

**T-010 Staging infrastructure and walking-skeleton deploy**
- Owner: backend-engineer · **HITL** (user creates GCP billing account/project, Cloudflare account and R2 enablement, Neon account; provides tokens to the CTO)
- Covers: NFR-003, NFR-009, NFR-008, NFR-005 (private buckets, least privilege), INT-013 (health through the Worker)
- Depends on: T-009
- Deliverable: idempotent scripts `infra/gcp/*.sh`: Artifact Registry (asia-southeast1, cleanup keep 3), Cloud Run `tahub-api-stg` (public, startup CPU boost, min 0, **max 3** instances (CTO #38), 1 vCPU / 2 GiB, concurrency 40) and `tahub-worker-stg` (no-allow-unauthenticated, concurrency 1, 2 vCPU / 2 GiB, timeout 180 s, max instances 3), both on the **gen2** execution environment (#38; jobs are gen2 only), **one service account and one Secret Manager secret per runtime** (`api`, `worker`, `ops`, `backup`; mounted as a file; rights exactly as the ADR-0012 round-3 table, R2-04; the `api` secret holds no pepper, #37), plus `tahub-smoke-<env>` (the current proxy key only, readable by the deploy account only, for the smoke step of `main.yml`; #36); the deploy account `tahub-deploy-<env>` gets `run.developer` on the two services and on the two ops jobs, the latter being the one overrides exception that `iam:check` accepts (#35); database sessions in UTC: migration 0011 (role and database defaults) and `-c TimeZone=UTC` on the app pool (#39); Cloud Run jobs `tahub-ops-stg` (args `--mode=hourly`) and `tahub-ops-refresh-stg` (args `--mode=refresh`), both 1 vCPU / 512 MiB, timeout 120 s, same `ops` service account and secret (ADR-0012 review 3, R3-02); invoker service accounts `tahub-scheduler-stg` (`run.invoker` on the worker service and the `tahub-ops`, `tahub-backup`, `tahub-restore-test` jobs; used by all four Scheduler jobs) and `tahub-tasks-stg` (`run.invoker` on the worker; the `parse-cv` queue's OIDC identity), neither with an overrides right, Cloud Tasks queue `parse-cv` (ADR-0009 start values), **Cloud Scheduler staging jobs** (maintenance hourly → worker, ops hourly → `tahub-ops`, backup daily 02:00 ICT, restore test monthly; 4 per env; as built, the ops, backup and restore-test schedules stay paused until listed in `ENABLED_SCHEDULES` after their staging proof, `85-scheduler.sh`), Workload Identity Federation for GitHub, **budget alert at US$5/month** (Q-048) with notification channel slots `tahub-admin-01…05` attached (slots `-01…10` created here, HITL: the user as billing admin; no runtime gets a billing role); Neon project `tahub-stg` (Singapore, fixed 0.25 CU) in the user's Neon organisation; R2 buckets `tahub-stg-cv` (CORS, lifecycle `incoming/` 2 days), `tahub-stg-backups` (lifecycle backstop `daily/` expire **45 days**, `infra/r2/backups-lifecycle.json`, ADR-0012 R3-01) and `tahub-stg-ops`, with one bucket-scoped token per runtime; Worker `tahub-stg` with secrets; deploy step in `main.yml`; `pnpm iam:check`. **Test hook for the identity probes (TEST_PLAN §11.3 item 11; TC-148, TC-149):** one staging-only probe Cloud Run job per runtime, `tahub-probe-<runtime>-stg` (`api`, `worker`, `ops`, `backup`), running under that runtime's service account with that runtime's secret mounted as a file and the probe entry point of the backend image (probe code in tests/smoke/iam-probe/, Agent 4), no Scheduler trigger, executable only by the CTO's staging identity; and, for API-only checks, `roles/iam.serviceAccountTokenCreator` for the CTO's staging identity on the five runtime accounts (staging only, never production). The probe jobs are listed in the `iam:check` expected-rights table as staging-only entries, so they do not count as drift.
- Done when: staging URL on a phone shows the health page via the Worker; direct `run.app` call without secret → 403; worker URL unauthenticated → 403 (IAM); budget exists at 5 USD; 4 Scheduler jobs exist, the three job schedules paused until proven; the worker probe job passes (TC-149); `pnpm iam:check` passes (the worker's account has no Neon key, no monitoring/billing role and no ops/backups token; only `tahub-ops` can edit channels; only the backup jobs can write backups; the API can start only `tahub-ops-refresh` and the Scheduler account only its four targets, neither with overrides); the backups bucket's lifecycle has exactly one expiry rule, `daily/` 45 days.
- Verify (local, no cloud): `pnpm infra:test` (scripts and expected rights, incl. the #35 exception and the alert policies). Staging (`docs/runbooks/staging-setup.md` §9; `P=<project-id>`, `R=asia-southeast1`, `BILLING`, `WEB`, `API`, `WORKER`, `R2_S3` set as there): `curl -s $WEB/api/v1/health` → `{"status":"ok","version":…}`; `curl -s -o /dev/null -w '%{http_code}\n' $API/api/v1/health` → 403; `curl -s -o /dev/null -w '%{http_code}\n' -X POST $WORKER/internal/maintenance` → 403; `gcloud billing budgets list --billing-account=$BILLING --billing-project=$P --format='value(amount.specifiedAmount.units)'` → 5; `gcloud scheduler jobs list --project $P --location $R --filter='name~stg'` → 4 jobs, 3 paused; `pnpm iam:check -- --env stg` exits 0; `aws s3api get-bucket-lifecycle-configuration --bucket tahub-stg-backups --endpoint-url $R2_S3 | jq -e '[.Rules[] | select(.Expiration.Days != null)] | length == 1 and (.[0].Filter.Prefix // .[0].Prefix) == "daily/" and .[0].Expiration.Days == 45'` exits 0 (with a temporary Admin Read only R2 token, runbook §9); `gcloud run jobs execute tahub-probe-worker-stg --project $P --region $R --wait` (worker boundary probe; exit 0 = every forbidden call refused and every positive control passed) · TCs: TC-101, TC-121 (staging), TC-130, TC-148, TC-149 (the `tahub-probe-ops-stg` boundary check runs in M1.5 with T-070; the live TC-148/TC-149/TC-150 runs are M1.5 staging exit items, TEST_PLAN §5.2.1, CTO #51)

**T-011 E2E harness**
- Owner: test-planner · AFK
- Covers: NFR-008, FE-002 AC5, BE-041, INT-013 (health smoke)
- Depends on: T-004, T-008, T-063
- Deliverable: `tests/e2e` Playwright config with projects `desktop-chrome`, `mobile-safari` (WebKit iPhone, third-party cookies blocked), `mobile-chrome` (Pixel); base URL = Worker origin; data from `@tahub/synthdata`; mail capture reader (Mailpit API); `flowStep` wired; tags `@M1.n @INT-0nn @smoke`; clock control through the T-061 test hook.
- Done when: a smoke test opens the health page in all three projects through `wrangler dev`.
- Verify: `pnpm stack:up && pnpm e2e -- --grep @smoke` · TCs: TC-018 (harness part), TC-130

**T-012 i18n foundation (ADR-0016 spike + setup)**
- Owner: frontend-engineer · AFK
- Covers: BR-005, FE-001
- Depends on: T-007
- Deliverable: `NextIntlClientProvider` client-only in the static export (fallback react-i18next if the spike fails — report which), `messages/vi.json`/`en.json`, locale resolution (account → localStorage → `vi`), key-parity check script in CI.
- Done when: `out/` build switches VI↔EN without reload; parity check fails on a missing key.
- Verify: `pnpm --filter @tahub/frontend test -- i18n && pnpm --filter @tahub/frontend i18n:check` · TCs: TC-020, TC-021 (partial)

**T-058 Resend company domain verification and delivery test** (moved from M1.6, G2-11)
- Owner: backend-engineer · **HITL** (company IT adds DNS records; R-005). The request to IT is sent in the first week of M1.0; the task stays open until verified.
- Covers: BE-002 (AC7), R-005
- Depends on: T-016 (delivery test only), T-010
- Deliverable: DNS record list for IT (SPF/DKIM from the Resend dashboard), domain verified in Resend, sender configured per environment, delivery test to an invited address that is not the Resend account owner. Until verified, staging sends only to the Resend account owner's mailbox (demos, TC-019 sign-in part).
- Done when: BE-002 AC7 evidence (Resend domain status + received email headers, no personal data committed). Must be done before the M1.6 exit (TEST_PLAN §5.2); blocks go-live.
- Verify: `curl -s -H "Authorization: Bearer $RESEND_API_KEY" https://api.resend.com/domains | jq -r '.data[] | "\(.name) \(.status)"'` → `<company domain> verified` · TCs: TC-013

**T-061 Injectable clock, configuration overrides and test-hook guard** (new, G2-07)
- Owner: backend-engineer · AFK
- Covers: BE-041, NFR-005, BE-002, BE-030, BE-032, BE-045 (testability of their time rules)
- Depends on: T-001
- Deliverable: `Clock` provider used by every time rule (link expiry, session cut-off, 5-min stuck rule, 24 h upload expiry, backup retention, signed-URL TTL, alert periods); a test-only `TestClockController` (`POST /__test/clock`, mounted only when `ENABLE_TEST_HOOKS=true`) shared by api, worker and jobs; config keys with validation: `RESEND_BASE_URL`, `STORAGE_ENDPOINT`, `QUEUE_ADAPTER`, `NEON_API_BASE_URL`, `RATE_LIMIT_EMAIL_PER_HOUR`, `RATE_LIMIT_IP_PER_HOUR`, `PARSE_STUCK_TIMEOUT_MS`, `PARSE_BUDGET_BASE_MS`/`_PER_PAGE_MS`/`_MAX_MS`, `SIGNED_PUT_TTL_S`, `SIGNED_GET_TTL_S`, `UPLOAD_EXPIRY_H`, `FREE_DB_LIMIT_BYTES`, `FREE_STORAGE_LIMIT_BYTES`, `NEON_EGRESS_LIMIT_BYTES`, `NEON_CU_HOURS_LIMIT`, `ALERT_LEVELS`, `MAINTENANCE_DB_HOUR`, `PHOTO_MAX_MEGAPIXELS`, `PAGE_MAX_MEGAPIXELS`, `PDF_MAX_PAGES`; **guard: the process refuses to start when `ENABLE_TEST_HOOKS=true` and `APP_ENV` is `staging` or `production`**.
- Done when: unit tests show each rule follows the injected clock; the guard test fails startup in staging/production mode.
- Verify: `pnpm --filter @tahub/backend test -- clock config test-hooks-guard` · TCs: TC-143; enables TC-009, TC-010, TC-052, TC-067, TC-084, TC-098

**T-063 Synthetic data generator** (new, G2-07)
- Owner: test-planner · AFK
- Covers: NFR-005, BE-010, BE-011, BE-013, BE-031 (test data for their TCs)
- Depends on: T-001
- Deliverable: `tests/tools/synthdata/` per TEST_PLAN §7.1–§7.5, §7.7: `talents` (SQL `COPY`/JSON, 20,000 with children and history), `cvs` (labelled PDF/DOC/DOCX, layouts, `truth.json`, `manifest.json`), `photos` (phone-photo simulation, EXIF orientations, HEIC), `edge-files` (corrupt, encrypted, oversized, macro, zip bomb, polyglot, pixel bomb, 21-page and 5,000-page PDFs), `users`; canaries; "SYNTHETIC TEST DATA" marker; seeded determinism.
- Done when: two runs with the same seed are byte-identical; generated values never match the TC-120 real-data patterns except the allowlisted synthetic shapes.
- Verify: `pnpm --filter @tahub/synthdata test && pnpm synthdata -- cvs --count 20 --seed 1 --out /tmp/sd-a && pnpm synthdata -- cvs --count 20 --seed 1 --out /tmp/sd-b && diff -r /tmp/sd-a /tmp/sd-b && pnpm fixtures:verify` · TCs: TC-120 (generator side); data for TC-022…TC-120

**T-065 Dependency and image vulnerability scan** (new, G2-07)
- Owner: backend-engineer · AFK
- Covers: NFR-005
- Depends on: T-001
- Deliverable: `pnpm scan:deps` in the PR fast job; `pnpm scan:image` (Trivy) in `main.yml` after each image build and in the nightly; exceptions file with owner and expiry date; report attached as an artifact. Rule (user answer Q-068): the image scan blocks on any High/Critical that has a fixed version; OS findings with no fix are listed as `UNFIXED` in every report and re-checked by the nightly scan; npm dependency advisories block either way. In the nightly the image scan runs after the E2E run and the benchmark upload (CTO #34).
- Done when: a known-vulnerable test dependency in a throw-away branch fails the job; exceptions are honoured only before their expiry.
- Verify: `pnpm scan:deps && pnpm scan:image -- tahub-backend:local` · TCs: TC-112

**T-066 Repository guard: aggregate schema and personal-data patterns** (new, G2-07, G2-16)
- Owner: test-planner · AFK
- Covers: NFR-005, BE-031 (benchmark output)
- Depends on: T-001
- Deliverable: `tests/tools/guard-repo/` (package `@tahub/guard-repo`, inside Agent 4's `tests/` area; CLAUDE.md rule 3; root script `pnpm guard:repo` calls it): validates every file in `docs/test/benchmark-results/` against `tests/benchmarks/real-cv/aggregate.schema.json` (`additionalProperties: false`), scans the repository (outside the synthetic-fixture allowlist with its marker) for Vietnamese mobile numbers, emails outside `example.test`/`example.com`/`.invalid`, national-ID-like numbers and unlisted PDF/DOC/image files; checks that the real-CV folder pattern is in `.gitignore`. Used by T-002 (pre-commit) and T-009 (CI).
- Done when: planted violations of each kind fail; the clean repository passes.
- Verify: `pnpm guard:repo && pnpm --filter @tahub/guard-repo test` · TCs: TC-120

**T-067 Proxy-secret and header-spoofing tests** (new, G2-09)
- Owner: test-planner · AFK
- Covers: NFR-008, NFR-005, BE-002 (IP source), BE-003
- Depends on: T-005, T-008, T-010
- Deliverable: `tests/security/proxy-bypass.*`: locally and on staging (`pnpm smoke:proxy -- --env stg`), every `/api` operation called directly on the backend URL without `X-Proxy-Auth`, and with a wrong one → 403 and no side effect (no email, no session, no row); spoofed `X-Client-IP`/`X-Forwarded-For`/`X-Real-IP`/`X-Proxy-Auth` from the browser are replaced by the Worker; rate limit keyed only on the Worker-set IP; dual-key rotation window accepts old+new, then only new.
- Done when: all cases pass locally and on staging; the operation list is generated from the contract so a new operation is covered automatically.
- Verify: `pnpm e2e -- --grep @proxy && pnpm smoke:proxy -- --env stg` · TCs: TC-121, TC-011

**T-068 Neon usage source spike** (new, G2-04)
- Owner: backend-engineer · **HITL** (the user, as admin of the Neon organisation, creates one **project-scoped** API key per project; CTO compares with the Neon console)
- Covers: BE-044, BE-045, NFR-004, R-006
- Depends on: T-010
- Deliverable: the project-scoped key stored only in the `ops` secret (ADR-0012 round 3: Neon has no read-only key; project-scoped = Editor on one project, cannot delete it); `pnpm neon:usage -- --env stg` reading `GET /api/v2/projects/{id}` (`data_transfer_bytes`, `compute_time_seconds`, `active_time_seconds`, `consumption_period_start/end`) on the **Free** staging project; one week of daily readings compared with the Neon console Projects page; result (numbers only) appended to ADR-0012 by the CTO; if the fields are missing or off by more than 5%, the fallback of ADR-0012 (own count + weekly manual console check) becomes the plan of record. **Test hook (TEST_PLAN §11.3 item 11; TC-150 (a)):** the user also creates a **disposable Neon project** `tahub-probe` in the same organisation with **its own project-scoped key**, never `tahub-stg` or production; that key lives only in a staging-only secret `probe-neon` readable by the CTO's staging identity alone, never in a runtime secret and never granted to a runtime account (so TC-148 sees no extra right or key name); the disposable-project checks of TC-150 (a) test the key type, not the runtime, and run under the CTO's staging identity; the user deletes the project and the key after the TC-150 run.
- Done when: the comparison table exists for 7 days; decision "API source" or "fallback" recorded; the disposable probe project and its key exist and are absent from every runtime secret.
- Verify: `pnpm neon:usage -- --env stg` (prints the fields and the period); `pnpm neon:usage -- --project probe` (reads the disposable project with its own key); evidence table in the report · TCs: TC-047 (Neon egress and CU-hours part); the probe project is a prerequisite of the M1.5 boundary check in T-070

**M1.0 Done when:** TEST_PLAN §5.2 row M1.0 green; staging deployed; T-058 request sent to IT. **Demo for TA:** open the staging URL on a phone, see the app shell and the health page with the deployed version.

### M1.1 Sign-in and users

**T-013 M1.1 acceptance/E2E tests first**
- Owner: test-planner · AFK
- Covers: INT-001, INT-002, INT-003, INT-011 (step 1), INT-012, FE-001, FE-002, FE-003
- Depends on: T-011
- Deliverable: Playwright specs for INT-001 (incl. 5x), INT-002, INT-003 (incl. 4x), INT-011.1, INT-012 (incl. 1x), wrapped in `flowStep`; failing run recorded.
- Done when: specs fail for the right reason (endpoints missing), as shown in the report.
- Verify: `pnpm e2e -- --grep @M1.1` (expected red before T-014…T-020) · TCs: TC-015, TC-016, TC-017, TC-021, TC-129 (written red)

**T-014 Users: bootstrap Admin, invite, list, update**
- Owner: backend-engineer · AFK
- Covers: BR-001, BR-002, BE-001 (AC1–AC5), BE-003 (AC1), INT-003 (steps 1, 2, 4, 4x), INT-004.5
- Depends on: T-006
- Deliverable: `listUsers` (readable by Admin and Recruiter, full fields, Q-051), `inviteUser`, `updateUser` per contract (Admin only); `ADMIN_BOOTSTRAP_EMAIL`; `LAST_ADMIN` rule inside a transaction (row lock); role guard from `x-roles`; audit entries; after every committed user change, start the **`tahub-ops-refresh`** job (Cloud Run Admin API `jobs.run`, no overrides; `run.invoker` on that job is the API's only Run right, ADR-0012 review 3) so the recipient cache and channel slots follow at once (T-070, T-054); a failed start is logged and the daily ops run catches up.
- Done when: BE-001 AC1–AC5, BE-003 AC1 for these ops.
- Verify: `pnpm --filter @tahub/backend test:int -- users` · TCs: TC-001, TC-002, TC-003, TC-004, TC-005, TC-127, TC-140 (trigger part)

**T-015 Magic-link sign-in, sessions, sign-out (ADR-0015)**
- Owner: backend-engineer · AFK
- Covers: BR-004, BE-002 (AC1–AC6), BE-001 AC3, INT-001 (2, 5, 5x), INT-002, INT-012
- Depends on: T-014, T-016, T-061
- Deliverable: `requestSignInLink`, `confirmSignInLink`, `getCurrentSession`, `signOut`; hashed tokens, 1 h single use consumed only on POST; rate limits 5/email/h and 20/IP/h (IP from `X-Client-IP`, values from config); session expiry min(23:59:59 Asia/Ho_Chi_Minh, +12 h); `__Host-` cookie; invited → active on first sign-in.
- Done when: BE-002 AC1–AC6 pass with the injected clock.
- Verify: `pnpm --filter @tahub/backend test:int -- auth` · TCs: TC-003, TC-006, TC-007, TC-008, TC-009, TC-010, TC-011, TC-012, TC-107, TC-109, TC-129

**T-016 Email sender (Resend + capture) and templates**
- Owner: backend-engineer · AFK
- Covers: BE-002 AC1/AC7 (sender), INT-001.3, INT-003.3
- Depends on: T-005
- Deliverable: `EmailSender` interface; `ResendEmailSender` (company-domain sender from config, base URL overridable), `CaptureEmailSender` (Mailpit SMTP for local/CI); bilingual sign-in, invitation and **system-alert** templates (alert template used by T-054/T-070); failures logged as metric `email_send_failed` without addresses.
- Done when: integration test sends via capture adapter; Resend adapter unit-tested with a mocked HTTP client.
- Verify: `pnpm --filter @tahub/backend test -- email && pnpm --filter @tahub/backend test:int -- email-capture` · TCs: TC-006, TC-014; TC-013 (real send, T-058)

**T-017 Audit log writer**
- Owner: backend-engineer · AFK
- Covers: BE-040 (AC1), BR-003 (edit history foundations)
- Depends on: T-006
- Deliverable: `AuditService.record(action, actorId, subjectType, subjectId, meta)` used by sign-in, sign-out, user changes (later: talent create/edit/merge/delete, approvals, resolutions); no API to read/edit/delete in M1 (BE-003).
- Done when: no route can mutate `audit_log`; DB trigger test.
- Verify: `pnpm --filter @tahub/backend test:int -- audit` · TCs: TC-094, TC-095 (events of this slice)

**T-018 FE sign-in, confirm, sign-out, session bootstrap**
- Owner: frontend-engineer · AFK
- Covers: FE-002 (AC1–AC5), BR-004, INT-001 (1, 4, 5x), INT-002, INT-012, NFR-008
- Depends on: T-012, T-008
- Deliverable: `/sign-in` (always the same message, FE-002 AC1), `/sign-in/confirm` (reads `#t=`, shows "Sign in" button, posts on press), invalid-link page with "send a new link", session bootstrap via `getCurrentSession` **once per app load** (cached; not on every route change), sign-out in header on every page, 401 handling.
- Done when: FE-002 AC1–AC4 component tests; E2E `@INT-001 @INT-002 @INT-012` green incl. mobile projects (AC5 in emulation; real devices in T-071/T-057).
- Verify: `pnpm --filter @tahub/frontend test -- sign-in && pnpm e2e -- --grep "@INT-001|@INT-002|@INT-012"` · TCs: TC-015, TC-016, TC-018, TC-129

**T-019 FE user management (Admin)**
- Owner: frontend-engineer · AFK
- Covers: FE-003 (AC1–AC3), BR-001, INT-003
- Depends on: T-018
- Deliverable: `/admin/users` list, invite dialog, role/status change, `LAST_ADMIN` error display; menu hidden for Recruiters; direct URL → permission-denied.
- Done when: FE-003 AC1–AC3.
- Verify: `pnpm --filter @tahub/frontend test -- users && pnpm e2e -- --grep @INT-003` · TCs: TC-017

**T-020 Language preference (BE + FE)**
- Owner: backend-engineer (endpoint) then frontend-engineer (switch) — two PRs, same operationId `updateMyPreferences`
- Covers: FE-001 (AC1), BR-005, INT-011.1
- Depends on: T-015, T-012
- Deliverable: BE `updateMyPreferences` storing `users.language`; FE switch in header, applies immediately, persists, follows to another device.
- Done when: FE-001 AC1 (incl. "follows them to other devices": sign in on a second browser context shows English).
- Verify: `pnpm --filter @tahub/backend test:int -- preferences && pnpm e2e -- --grep @INT-011` · TCs: TC-020, TC-021

**T-071 Real-device sign-in smoke** (new, G2-01)
- Owner: test-planner · **HITL** (a TA user with an iPhone and one with an Android phone; until T-058 is verified, the invited user is the Resend account owner's mailbox)
- Covers: NFR-008, FE-002 (AC5)
- Depends on: T-018, T-010
- Deliverable: checklist `tests/smoke/real-device.md` (sign-in part): request link, open from the mail app and the in-app browser, press Sign in, see the app, reload (session kept), sign out; device/OS/browser versions recorded in `docs/test/evidence/` (no personal data).
- Done when: both phones pass all sign-in steps on staging.
- Verify: `test -s docs/test/evidence/real-device-M1.1.md && grep -c "PASS" docs/test/evidence/real-device-M1.1.md` (≥ the number of steps × 2) · TCs: TC-019 (sign-in part)

**M1.1 Done when:** TEST_PLAN §5.2 row M1.1 green (incl. T-071); `pnpm workflow-graph -- --run M1.1 --mode status` all VERIFIED; staging deployed. **Demo for TA:** Admin invites a recruiter → recruiter signs in from a phone with the emailed link (Resend account owner's mailbox until T-058 is verified) → switches to English → signs out.

### M1.2 Talents

**T-021 M1.2 acceptance/E2E tests first**
- Owner: test-planner · AFK
- Covers: INT-004, INT-005, INT-010, FE-010, FE-011, FE-012, FE-030, FE-040 (AC1)
- Depends on: T-013
- Deliverable: specs for INT-004 (incl. 3x, 4, 5), INT-005 (incl. 1d → 2), INT-010 (incl. 0); Vietnamese search fixtures (`nguyen van a`, `duc`) from synthdata.
- Done when: red for the right reason.
- Verify: `pnpm e2e -- --grep @M1.2` (red first) · TCs: TC-037, TC-038, TC-039, TC-045, TC-133, TC-134 (written red)

**T-022 Talent schema, seeds (positions, value lists, provinces)**
- Owner: backend-engineer · AFK
- Covers: BR-010, BR-011, BR-012, BR-015, BE-010 (AC1–AC3, AC5), BE-020 (AC1), NFR-005
- Depends on: T-006
- Deliverable: migration for talents and all related tables (§1.2) incl. `search_name` generated column + GIN trigram index, contacts normalised index, `version`, history, `db_write_marker` triggers on these tables; seeds: position levels/departments exactly as answers-log Q-011, value lists exactly as Q-043 (VI/EN labels), provinces from the official post-2025 list (source cited in the seed file header; data only, no personal data).
- Done when: seed test compares codes/meanings to Q-011 and lists to Q-043; schema has no hobby/bank/insurance/health columns.
- Verify: `pnpm --filter @tahub/backend test:int -- schema seeds` · TCs: TC-022, TC-023, TC-025, TC-026, TC-028, TC-043, TC-103 (data minimisation part)

**T-023 Normalisers (phone, email, text)**
- Owner: backend-engineer · AFK
- Covers: BE-011 (AC1–AC3), BE-013 (TS side of unaccent)
- Depends on: T-001
- Deliverable: pure functions `normalizePhoneVN` (spaces/dots/`'`, lost leading 0, +84, all 2018 legacy prefix remaps of TEST_PLAN §7.4), `normalizeEmail`, `toNFC`, `searchKey` (NFC → lower → strip marks → đ→d); golden file shared with a SQL test of `f_unaccent`.
- Done when: BE-011 AC1–AC3; TS and SQL produce identical keys on the golden file.
- Verify: `pnpm --filter @tahub/backend test -- normalize && pnpm --filter @tahub/backend test:int -- search-key-parity` · TCs: TC-029, TC-030

**T-024 Talent read APIs: search/list, get, history**
- Owner: backend-engineer · AFK
- Covers: BE-013 (AC1, AC2), BE-012, BR-003, NFR-005, INT-004 (1, 2, 4)
- Depends on: T-022, T-023
- Deliverable: `listTalents` as **`POST /talents/search`** (body `{q, reviewStatus, page, pageSize}`; ADR-0014 search, review-status filter, `updatedAt` desc, pagination; `q` redacted in logs), `getTalent`, `listTalentHistory`.
- Done when: BE-013 AC1–AC2; responses validate against the contract; no `GET /talents` route exists; a request-log assertion shows no search text.
- Verify: `pnpm --filter @tahub/backend test:int -- talents-read` · TCs: TC-035, TC-036, TC-031 (history read), TC-110, TC-126, TC-133

**T-025 Duplicate service and talent write APIs (create, update)**
- Owner: backend-engineer · AFK
- Covers: BE-012 (AC1–AC4), BE-035 (AC1 incl. the Default (CTO) 400 rule, AC2), BE-010 consent rules (AC4), BR-003, BR-008, BR-012, INT-004 (3, 3x), INT-005
- Depends on: T-024, T-017
- Deliverable: `DuplicateService.findMatches(contacts)` (normalised phone/email, all matches), decision validation (`acknowledgedMatchIds` = current set), merge into the one talent TA picks (Q-054: `mergeIntoTalentId` must be one of the current matches; the other matches are not changed; add applications/CVs, apply `takeFields`, history `merge`); a MERGE without `mergeIntoTalentId` or with a non-matching one → 400 `VALIDATION_FAILED` (`merge_target_missing` / `merge_target_not_a_match`, BE-035 AC1 Default (CTO)), shared with T-044/T-045; `createTalent` (consent `given`, owner = caller), `updateTalent` (version check, field-level history incl. owner change, consent withdrawal → `withdrawn` + kept history; **no duplicate check on edit**, Q-053); audit.
- Done when: BE-012 AC1–AC4, BE-035 AC1–AC2, BE-010 AC4.
- Verify: `pnpm --filter @tahub/backend test:int -- talents-write duplicates` · TCs: TC-024, TC-027, TC-031, TC-032, TC-033, TC-034, TC-080 (service part), TC-135

**T-026 Positions, value lists, provinces APIs**
- Owner: backend-engineer · AFK
- Covers: BE-020 (AC2), BE-010 (AC5), BR-011, BR-015, BE-003, INT-010
- Depends on: T-022
- Deliverable: `listPositions`, `upsertPosition` (Admin; null department allowed), `listValueLists`, `updateValueList` (Admin; `VALUE_IN_USE` when an in-use code is removed; rename/hide allowed), `listProvinces`.
- Done when: BE-020 AC2, BE-010 AC5, Recruiter → 403 on Admin ops.
- Verify: `pnpm --filter @tahub/backend test:int -- positions lists` · TCs: TC-025, TC-026, TC-044, TC-134

**T-027 FE talent list and search**
- Owner: frontend-engineer · AFK
- Covers: FE-010 (AC1, AC2), INT-004.1, NFR-005
- Depends on: T-018 (shell/auth), contract freeze
- Deliverable: `/talents` table with the FE-010 columns, one search box (text kept in component state, never in the page URL; sent as the POST body), review-status filter, pagination, all four states.
- Done when: FE-010 AC1–AC2.
- Verify: `pnpm --filter @tahub/frontend test -- talent-list && pnpm e2e -- --grep "@INT-004"` · TCs: TC-037, TC-126

**T-028 FE talent profile view/edit, history, owner picker, consent withdrawal, conflict**
- Owner: frontend-engineer · AFK
- Covers: FE-011 (AC1, AC2, AC3, AC5, AC6), INT-004 (2, 3, 3x, 4, 5)
- Depends on: T-027, T-031 (pickers)
- Deliverable: `/talents/view?id=` grouped sections, repeating-group editors, owner reassignment (user picker from `listUsers`, Q-051), History tab (`listTalentHistory`), "consent withdrawn" banner + withdrawal form, conflict message "changed by <user>. Reload…".
- Done when: FE-011 AC1–AC3, AC5, AC6.
- Verify: `pnpm --filter @tahub/frontend test -- talent-profile && pnpm e2e -- --grep "@INT-004"` · TCs: TC-037, TC-038, TC-024 (banner), TC-133, TC-127 (picker)

**T-029 FE create talent + reusable duplicate panel**
- Owner: frontend-engineer · AFK
- Covers: FE-012 (AC1, AC2), FE-021 (AC3 component), INT-005
- Depends on: T-028
- Deliverable: `/talents/new` (same form), `DuplicatePanel` (lists all matches, Merge requires picking exactly one target among them (Q-054) plus the field picker / Keep separate, resubmits with `duplicateDecision`; shows a 400 `VALIDATION_FAILED` on `duplicateDecision.mergeIntoTalentId` as a panel message), consent source default "Job portal".
- Done when: FE-012 AC1–AC2; panel component tests cover 1 and 2 matches.
- Verify: `pnpm --filter @tahub/frontend test -- create-talent duplicate-panel && pnpm e2e -- --grep "@INT-005"` · TCs: TC-039, TC-034 (UI part), TC-027, TC-135 (UI part)

**T-030 FE Admin: positions and value lists**
- Owner: frontend-engineer · AFK
- Covers: FE-030 (AC1, Admin part), FE-040 (AC1), INT-010 (2, 3)
- Depends on: T-018
- Deliverable: `/admin/positions` (add/edit incl. no-department), `/admin/lists` (VI/EN label per value, hide, in-use values not deletable).
- Done when: FE-030 AC1 (Admin), FE-040 AC1.
- Verify: `pnpm --filter @tahub/frontend test -- admin-positions admin-lists && pnpm e2e -- --grep "@INT-010"` · TCs: TC-045

**T-031 FE pickers: position, status, channel, province**
- Owner: frontend-engineer · AFK
- Covers: FE-030 (AC1, picking), BR-015, INT-010 (0, 1)
- Depends on: T-018
- Deliverable: reusable pickers backed by `listPositions`, `listValueLists`, `listProvinces` (loaded once per app session; INT-010.0 and INT-010.1 are both `ambient`, R2-01; the owner picker's `listUsers` stays lazy, on open only), hidden values not offered for new choices.
- Done when: component tests; used by T-028/T-029.
- Verify: `pnpm --filter @tahub/frontend test -- pickers` · TCs: TC-134, TC-026 (UI part), TC-025 (hidden values)

**T-072 Search p95 smoke and database size at 20,000 talents on staging** (new, G2-01)
- Owner: test-planner · AFK
- Covers: BE-013 (AC3), NFR-004, NFR-006, R-004, R-006
- Depends on: T-024, T-063, T-010
- Deliverable: seed 20,000 synthetic talents into staging Neon (0.25 CU), run the TC-104 profile for 2 minutes (warm and after idle), measure DB size, index size, rows; project Neon storage, dump bytes (egress) and CU-hours at 10,000 and 20,000 against the Free limits; report raw numbers; replace the ADR-0012 egress estimate with the measured value (via the CTO).
- Done when: list/search p95 < 1 s (or a finding raised with the query plan); projection table produced.
- Verify: `pnpm perf:seed -- --env stg --count 20000 && pnpm perf:search -- --env stg --duration 2m && pnpm perf:db-size -- --env stg` · TCs: TC-104 (smoke), TC-102

**M1.2 Done when:** TEST_PLAN §5.2 row M1.2 green (incl. T-072); `pnpm workflow-graph -- --run M1.2 --mode status` all VERIFIED incl. M1.1 flows. **Demo:** create a talent, search `nguyen van a` and `duc`, edit from two browsers to show the conflict, try a duplicate phone → merge.

### M1.3 Upload, combine and background parse

**T-032 M1.3 tests first + synthetic CV fixtures**
- Owner: test-planner · AFK (photo set: **HITL**, see T-060)
- Covers: INT-006, INT-014, FE-020, BE-030, BE-031, BE-032, BE-043, BR-014
- Depends on: T-021, T-063
- Deliverable: E2E specs for INT-006 (2x, 4r, 4s, 5p, 5f, 6) and integration specs for INT-014; fixtures from `pnpm synthdata -- cvs|photos|edge-files`: text-layer PDF (VI and EN, one- and two-column), scanned PDF, DOC, DOCX, DOCX with macro (marker-file payload), password PDF, zip bomb DOCX, oversized file (> 10 MB), renamed EXE as PDF, 3 JPEG/HEIC photos, a HEIC with `image/heif` and with empty type, a 60,000 × 60,000 px PNG, a 21-page and a 5,000-page PDF, CV without contacts, CV without name.
- Done when: red for the right reason; fixtures contain only synthetic data.
- Verify: `pnpm e2e -- --grep @M1.3 ; pnpm fixtures:verify` (E2E red first, fixtures check green) · TCs: TC-082…TC-085 (written red)

**T-033 Storage adapter + R2 presign spike**
- Owner: backend-engineer · AFK
- Covers: BE-030 (AC2, AC3), NFR-008, NFR-005
- Depends on: T-005, T-010
- Deliverable: `ObjectStorage` (R2 in staging/prod, MinIO locally): presign PUT (signed Content-Type + Content-Length, TTL from config), presign GET (TTL from config, inline), head, range-get, copy, delete, list prefix. Spike against staging R2 recording whether a PUT with a body larger/smaller than the signed Content-Length is rejected; result appended to ADR-0010 "Consequences" via the CTO.
- Done when: adapter integration tests on MinIO; spike result reported with commands and HTTP codes.
- Verify: `pnpm --filter @tahub/backend test:int -- storage && node apps/backend/scripts/r2-presign-spike.mjs --env stg` · TCs: TC-049, TC-092, TC-108

**T-069 Isolated photo combine in the API** (new, G2-06, Q-050)
- Owner: backend-engineer · AFK
- Covers: BE-030 (AC1, AC4), BE-043, BR-014, NFR-006
- Depends on: T-033, T-036, T-061
- Deliverable: `apps/backend/src/uploads/combine/` per ADR-0011 round 2: header check in a child process (≤ 40 MP per photo, ≤ 10 photos; values from config); `combine-child.js` (or the `vips` CLI directly, if T-036's measurement chose the fallback) started through `spawnIsolated()` (empty environment plus the ADR-0011 allow-list, no secret reachable from the environment) under `prlimit --as=768M --cpu=20 --nofile=64 --fsize=64M` **or** the RSS watchdog of ADR-0011 round 3 (as T-036 decides), 25 s wall timeout, process-group `SIGKILL`, private temp dir, `VIPS_CONCURRENCY=1`, `MALLOC_ARENA_MAX=2`; `vips thumbnail` (EXIF orientation applied, metadata incl. GPS stripped, long side ≤ 3,508 px, JPEG q80); deterministic PDF (fixed metadata, no dates or random IDs); per-instance semaphore with 20 s wait → 503 `SERVICE_UNAVAILABLE`; outcome codes `IMAGE_TOO_LARGE` with `details.photoIndex`/`megapixels` and `UPLOAD_UNREADABLE` (with `details.photoIndex` when one photo failed to decode; R2-10); 503 always with `Retry-After: 60`; metrics (duration, pages, outcome). Test hooks: the combine child is started only through `spawnIsolated()`, so the T-036 stub-tool seam and canary secret mount apply to it (TC-147); the combine stub that can hold the slot (TC-139).
- Done when: 3 photos in order 2,1,3 give one 3-page PDF in that order; the same photos twice give the same SHA-256; the pixel bomb is refused by header without decoding; a valid 40 MP HEIC and a 10-photo capture are **not** killed by the memory limit; the over-cap photo's index is in the error; the child's environment contains only the allow-listed keys; a child killed by memory or time returns `UPLOAD_UNREADABLE`; **while 5 hostile captures run, concurrent `getHealth` and `listTalents` calls on the same instance succeed and the instance does not restart**.
- Verify: `pnpm --filter @tahub/backend test:int -- combine` (inside the image: `docker compose run --rm api pnpm test:int -- combine`) · TCs: TC-053, TC-054, TC-073, TC-123, TC-128, TC-139, TC-144 (API part), TC-147 (combine child)

**T-034 Upload APIs: createCvUpload, completeCvUpload**
- Owner: backend-engineer · AFK
- Covers: BE-030 (AC1, AC3, AC4, AC5 for reject/duplicate), BE-043 (magic bytes), BR-006, BR-012, BR-014, NFR-006 (10 MB), INT-006 (2, 2x, 4, 4r, 4s)
- Depends on: T-033, T-035 (enqueue interface), T-069
- Deliverable: per ADR-0010 and contract: normative codes (`UPLOAD_TYPE_NOT_ALLOWED`, `UPLOAD_TOO_LARGE`, `TOO_MANY_PAGES`; `VALIDATION_FAILED` only for structure); `image/heif` and empty type mapped by extension; images through T-069; `cv_files` keyed by SHA-256 (combined PDF for images, Q-050); idempotent completion; incoming deletion on reject/duplicate; enqueue failure → item FAILED/PARSER_ERROR.
- Done when: BE-030 AC1, AC3, AC4; reject/duplicate leave no incoming object (part of AC5); the codes above are returned exactly.
- Verify: `pnpm --filter @tahub/backend test:int -- uploads` · TCs: TC-048, TC-050, TC-051, TC-052 (reject/duplicate part), TC-055

**T-035 Task queue adapter + worker endpoint + retries + read-time sweep**
- Owner: backend-engineer · AFK
- Covers: BE-042 (AC1 mechanism), BE-032 (AC3), INT-006.5
- Depends on: T-005, T-010, T-061
- Deliverable: `TaskQueue` (`CloudTasksQueue`, `InlineHttpQueue`), `runParseJob` (claim, 3 attempts, final → FAILED/PARSER_ERROR, limit hits → FILE_UNREADABLE without retry, idempotent), read-time sweep helper used by parse-item reads; the result transaction also writes `parse_items.total_pages` and `pages_read` (R2-02, FE-021 AC4; `pages_read = total_pages` unless OCR stopped at the budget); parse duration/outcome/pages-read metrics; queue start values of ADR-0009.
- Done when: integration tests: worker killed mid-job → retry; three failures → FAILED/PARSER_ERROR; item older than 5 min → FAILED/PARSER_ERROR on read; late result ignored; nothing partial stored; `total_pages`/`pages_read` are written in the same transaction as the status.
- Verify: `pnpm --filter @tahub/backend test:int -- queue parse-job sweep` · TCs: TC-067, TC-069, TC-071, TC-141 (storage part)

**T-062 Test parser implementations and queue fault fake** (new, G2-07)
- Owner: backend-engineer · AFK
- Covers: BE-031 (AC3), BE-032 (AC3), BE-042
- Depends on: T-035, T-038
- Deliverable: `PARSER_IMPL=hang|crash|fixed` test implementations (allowed only with `ENABLE_TEST_HOOKS=true`); `FaultyQueue` adapter that can redeliver, delay and crash on attempt N; documented in `apps/backend/test/README.md`.
- Done when: TC-067 and TC-069 can select them by config only; selecting them in staging/production mode fails startup.
- Verify: `pnpm --filter @tahub/backend test:int -- parser-select faulty-queue` · TCs: TC-061, TC-067, TC-069

**T-036 Backend image (Tesseract vie+eng, LibreOffice, poppler, libvips, libheif) and two services**
- Owner: backend-engineer · AFK
- Covers: BE-031, BE-043, NFR-006, NFR-003, NFR-005 (child isolation)
- Depends on: T-005
- Deliverable: multi-stage `apps/backend/Dockerfile` per ADR-0011 (as built, ADR-0011 round 4: base `node:24-trixie-slim`, CTO #32; Debian's PostgreSQL 17 client and server for the backup and restore-test jobs of T-053, which run from this same image; build context = repository root), non-root, `ROLE` switch; measured image size, cold-start time of api and worker on staging (startup CPU boost on), per-page OCR time at 200 and 300 dpi, recorded in the report (inputs for the ADR-0009 queue sizing); Artifact Registry cleanup policy. **Round 3 (R2-07): memory measurement** inside the image: peak VSZ and RSS (`VmPeak`/`VmHWM` of the process group, 50 ms sampling) for a 40 MP HEIC, a 40 MP JPEG, a 10-photo capture, a ≈ 9 MB 20-page DOCX through `soffice`, a 20-page scan through `pdftoppm` + `tesseract` at 200/300 dpi, each with and without `MALLOC_ARENA_MAX=2`; decision per child (`prlimit --as` kept if valid peaks stay below 70% of the limit, else the ADR-0011 fallback: `vips` CLI, `MALLOC_ARENA_MAX=2`, RSS watchdog), recorded in ADR-0011 via the CTO. As built (CTO #33, ADR-0011 round 4): the `vips` combine and the Node header child run under the RSS watchdog (768 MiB and 128 MiB; a valid 40 MP HEIC peaked at 79% of `--as=768M` on bookworm), `soffice`, `pdftoppm`, `tesseract` and the poppler read tools keep `prlimit --as`; every isolated child gets `VIPS_BLOCK_UNTRUSTED=1`, so the untrusted libvips loaders (ImageMagick and others) are unreachable from uploads. The memory table is produced by `image-check.sh measure` (CI artifact `measure-children`). **Round 3 (R2-04 d):** `spawnIsolated()` helper (empty environment + allow-list, own process group, private cwd, no inherited descriptors); spike on staging Cloud Run (gen2) of `unshare --net` (user namespace) and of a separate child uid, result recorded in ADR-0011. **Test hooks (TEST_PLAN §11.3 item 11; TC-147):** a `spawnIsolated()` test seam: in test configuration only (behind the T-061 start guard, TC-143), each tool binary (`soffice`, `pdfinfo`, `pdftoppm`, `tesseract`, `vipsheader`/`heif-info`, `vips`, `node combine-child.js`) can be replaced by a stub tool that writes its environment, command line, working directory, process group, user ID and open descriptors to a file instead of working; the allow-list is one exported constant the tests read; and **canary secrets**: as built, `spawn-isolated.spec.ts` starts the parent with decoy `CANARY-…` variables and checks that none reaches a child (no compose override was needed).
- Done when: `tesseract --list-langs` shows `vie` and `eng`; `soffice --version`, `vips --version`, `heif-info --version`, `prlimit --version` work as non-root and a HEIC decodes with the untrusted loaders blocked; both roles start from the image and the backup and restore-test jobs run from it (`image-check.sh smoke`); both services deploy from one tag (staging); the memory table and the per-child decision are in the report; a test child started by `spawnIsolated()` prints only the allow-listed environment keys and no value from the mounted secret file appears in its environment.
- Verify (local/CI): `docker build -f apps/backend/Dockerfile -t tahub-backend:local .` (context = repository root); `apps/backend/scripts/image-check.sh tools` (tools as uid 1000, `apt-get check`, HEIC with `VIPS_BLOCK_UNTRUSTED=1`); `pnpm db:up && apps/backend/scripts/image-check.sh smoke` (api and worker start and reach Postgres; backup then restore test inside the image); `pnpm --filter @tahub/backend prisma:generate && apps/backend/scripts/image-check.sh test` (TC-147 unit part and the real-tool suites inside the image); `apps/backend/scripts/image-check.sh measure /tmp/measure` (memory table, needs network for the HEVC encoder); `pnpm --filter @tahub/backend test -- spawn-isolated`; `pnpm scan:image -- tahub-backend:local` (Q-068 rule); `docker image inspect tahub-backend:local --format '{{.Size}}'`. Staging (waits for T-010): cold-start times and the `unshare --net` / separate-uid spikes · TCs: TC-058 (OCR available), TC-112 (image scan input), TC-147

**T-037 Conversion and extraction with isolation**
- Owner: backend-engineer · AFK
- Covers: BE-043 (AC1), BE-031 (extraction), BE-032 (FILE_UNREADABLE thresholds, AC4 FILE_TOO_LONG)
- Depends on: T-036
- Deliverable: `convertToPdf` (soffice in fresh profile, macros off, through `spawnIsolated()`, memory limit as decided in T-036, timeout, process-group kill), `extractText` (page count first: > 20 pages → `FILE_TOO_LONG`; text layer; per-page OCR at 200 dpi with 300 dpi retry for low confidence; page-aware budget `min(30 s + 6 s × pages, 110 s)`; stops at the budget and returns `pagesRead` and `totalPages` for T-035 to store; word count + mean confidence), bomb checks (zip ratio/size/entries, 40 MP per rasterised page).
- Done when: macro DOCX converts and the marker file is **not** created; zip bomb → FILE_UNREADABLE; password PDF → FILE_UNREADABLE; 21-page PDF → FILE_TOO_LONG, 20-page passes; OCR < 30 words or confidence < 50 → FILE_UNREADABLE; a killed conversion → FILE_UNREADABLE without retry.
- Verify: `docker compose run --rm worker pnpm test:int -- convert extract` · TCs: TC-059, TC-064, TC-066, TC-072, TC-122, TC-123, TC-141, TC-142, TC-147 (real-tool part)

**T-038 Rules parser behind `CvParser` interface**
- Owner: backend-engineer · AFK
- Covers: BE-031 (AC3, rules), BE-032 (AC2, reasons NAME_MISSING/CONTACT_MISSING), BR-007, BR-009, BE-035 (pre-check for draft)
- Depends on: T-037, T-023, T-025 (DuplicateService)
- Deliverable: `RulesParser` (name, phones, emails, birth date + precision, address/province hint, section splitting: experience/education/skills/certificates; hobbies not extracted), normalisation, per-field provenance, reasons with VI/EN; `PARSER_IMPL` config selects the implementation.
- Done when: BE-031 AC3; BE-032 AC2; synthetic fixtures give the drafts in their `truth.json`.
- Verify: `pnpm --filter @tahub/backend test -- parser && pnpm --filter @tahub/backend test:int -- parser-select` · TCs: TC-057, TC-061, TC-065, TC-075

**T-039 Parse-item read APIs and CV file links**
- Owner: backend-engineer · AFK
- Covers: BE-032, BE-030 (AC2), BE-034 (AC1, AC2 data), BE-035 (matches at read), INT-006.6, INT-007 (1, 2, 3), INT-008 (1, 2)
- Depends on: T-035, T-034
- Deliverable: `getParseItem`, `listParseItems` (status filter, newest first, resolved excluded, sweep; both return `pagesRead` and `totalPages`, R2-02), `getCvFileLink` (PDF rendition when available, `previewable=false` when unreadable).
- Done when: contract-valid responses; Recruiter can read; no link without session.
- Verify: `pnpm --filter @tahub/backend test:int -- parse-items files` · TCs: TC-049, TC-071, TC-076 (draft not talent data), TC-141 (API part)

**T-040 FE upload and photo capture**
- Owner: frontend-engineer · AFK
- Covers: FE-020 (AC1–AC7; AC4, AC6 and AC7 incl. their Default (CTO) parts), BR-006, BR-014, NFR-008, INT-006 (1, 2, 3, 4, 6)
- Depends on: T-018, contract freeze
- Deliverable: `/upload`: file picker + drag-drop (types incl. HEIC as `image/heif` or empty type → send `""`; 10 MB each, client pre-check), "Take photos" (`<input accept="image/*" capture="environment">` repeated, thumbnails, reorder, remove, Done), consent source default "Job portal", PUT to targets with the returned `Content-Type` and the unmodified `File` (browser sets `Content-Length`), complete, poll every 3 s up to 2 min then the "Still processing…" message, duplicate result display. **AC6:** before upload, where the browser can read the size (JPEG/PNG via `createImageBitmap`/`naturalWidth`; HEIC only where the browser decodes it), a photo over 40 MP is flagged on its thumbnail and not sent; after a 400 `IMAGE_TOO_LARGE` the capture's other thumbnails stay on screen, the photo at `details.photoIndex` is marked with the catalogue message (switch the camera to its normal photo mode) and TA retakes only that photo; `UPLOAD_UNREADABLE` with `photoIndex` marks that photo too. **AC7:** on a 503 from `createCvUpload` or `completeCvUpload` show the banner "Service temporarily unavailable, please try again in a minute", wait `Retry-After` (60 s; 60 s when the header is missing), retry once, then show the error with a "Try again" button (no further automatic retry). **AC4:** a 503 while polling `getParseItem` neither stops polling nor pauses the 2-minute limit.
- Done when: FE-020 AC1–AC7 (component + E2E on desktop and mobile projects).
- Verify: `pnpm --filter @tahub/frontend test -- upload && pnpm e2e -- --grep "@INT-006"` · TCs: TC-056, TC-082, TC-083, TC-084, TC-085, TC-018 (upload part), TC-139 (FE retry part), TC-144, TC-145

**T-041 Maintenance endpoint (hourly storage part, daily database part) + scheduler wiring**
- Owner: backend-engineer · AFK
- Covers: BE-030 (AC5 abandoned uploads), BE-032 (AC3 unattended items), BE-002 (purge links/sessions/rate events), BE-014 (outbox retries), BE-044 (sizes recorded), INT-014
- Depends on: T-035, T-033, T-061
- Deliverable: `runMaintenance` per contract (round 3): every run R2 sweep of `incoming/` > 24 h; database part only in the `MAINTENANCE_DB_HOUR` window or `scope=full` (stale sweep, purges, outbox, DB and storage sizes into `usage_counters`). No Neon API call, no alert email, no recipient cache, no Cloud Monitoring call: those are in `tahub-ops` (T-070, T-054), and the worker has no credentials for them; Cloud Scheduler `maintenance-hourly` in staging (T-010) and production (T-059).
- Done when: object older than 24 h deleted and a newer one kept (injected clock, 24 h and 25 h); stale PROCESSING item failed in the daily window; expired sessions purged; **an `auto` run outside the window opens no database connection** (connection counter); the staging Scheduler job is seen firing.
- Verify: `pnpm --filter @tahub/backend test:int -- maintenance && gcloud scheduler jobs describe maintenance-hourly-stg --location asia-southeast1 --format='value(lastAttemptTime,status)'` · TCs: TC-052, TC-131 (incl. no DB connection outside the window), TC-132 (staging part), TC-067 (daily sweep)

**T-042 Real-CV benchmark runner**
- Owner: test-planner · AFK (runner) — the runs are T-060 and T-074 (HITL)
- Covers: BE-031 (AC1, AC2)
- Depends on: T-038, T-066
- Deliverable: `tests/benchmarks/real-cv/run.ts` and `aggregate.schema.json` per TEST_PLAN §7.6 (seeded samples A and B, B = the 300 of BE-031 AC1; validity rules; network-off check; tmpfs; refuses under `CI` or a cloud sandbox; writes only `docs/test/benchmark-results/real-cv-<yyyy-mm-dd>.json`; `failedByReason` includes `FILE_TOO_LONG`).
- Done when: runs on the synthetic fixture folder, writes a schema-valid aggregate, and refuses when `CI=1`.
- Verify: `pnpm benchmark:real-cv -- --dir tests/e2e/fixtures/cv --sample A --seed 1 && pnpm guard:repo && ! CI=1 pnpm benchmark:real-cv -- --dir tests/e2e/fixtures/cv --sample A --seed 1` · TCs: TC-120 (output), TC-063 (tooling)

**T-064 Synthetic labelled benchmark and baseline** (new, G2-07)
- Owner: test-planner · AFK
- Covers: BE-031 (AC1 regression), BR-009
- Depends on: T-038, T-063
- Deliverable: 500 labelled synthetic CVs (layouts, VI/EN, text/scan, photos) generated on demand and cached in CI; `pnpm benchmark:synthetic` reporting per-field precision/recall and the three BE-031 rates; committed `tests/benchmarks/synthetic/baseline.synthetic.json`; nightly gate (P-01: 95/85/12 and no metric drop > 1 point).
- Done when: baseline committed; a deliberately broken parser fails the gate.
- Verify: `pnpm benchmark:synthetic` · TCs: TC-060

**T-060 Real-CV benchmark run on sample A and photo benchmark** (changed: was M1.6)
- Owner: test-planner (runner) with the user · **HITL** (the real CV folder stays on the user's machine; 20 phone photos of printed synthetic CVs taken by a person)
- Covers: BE-031 (AC1, AC2), BR-009
- Depends on: T-042, T-038
- Deliverable: one run on **sample A** (information; drives tuning) started by the user on their machine; result JSON committed by the CTO after reading only the JSON; photo benchmark on 20 printed synthetic CVs.
- Done when: sample A result committed (no gate yet); photos phone-or-email ≥ 80% (BE-031 AC2).
- Verify: (user's machine) `pnpm benchmark:real-cv -- --dir <local real CV folder> --sample A --seed <recorded seed>`; (repo) `pnpm guard:repo` · TCs: TC-063 (sample A), TC-062

**T-073 Parse latency smoke at scale-to-zero, real R2/queue, real-device upload** (new, G2-01, G2-14)
- Owner: test-planner · AFK (real-device part: **HITL**)
- Covers: NFR-006, BE-042 (AC1), BE-032, NFR-008, FE-020 (AC2)
- Depends on: T-034, T-035, T-036, T-038, T-040, T-069, T-010
- Deliverable: on staging after idle: 20 uploads (incl. a 10-upload burst and 3 photo captures), p95 from the `completeCvUpload` response to terminal status, OCR and cold-start cases reported separately; TC-070 repeated 10 times with the page closed; TC-093 real R2 + queue; the TC-019 upload/photo part on the two phones; recommended queue values for ADR-0009 from the numbers.
- Done when: p95 ≤ 60 s (or a finding raised with the numbers); ≥ 95% of the 10 TC-070 runs within 60 s; phones pass the upload steps.
- Verify: `pnpm perf:parse -- --env stg --n 20 --burst 10 --idle` and the evidence file `docs/test/evidence/real-device-M1.3.md` · TCs: TC-068 (smoke), TC-070, TC-093, TC-019 (upload part)

**M1.3 Done when:** TEST_PLAN §5.2 row M1.3 green (incl. T-073, T-060 sample A reported); graph all green (M1.1–M1.3). **Demo:** upload a PDF, a DOCX and three phone photos; see Parsed/Failed with reasons; upload the same PDF again → "already uploaded"; a 25-page PDF → Failed "file too long".

### M1.4 Review and resolve

**T-043 M1.4 tests first**
- Owner: test-planner · AFK
- Covers: INT-007, INT-008, FE-021, FE-022
- Depends on: T-032
- Deliverable: specs for INT-007 (2b, 4d, 4v), INT-008 (3d, 3v) with two browser contexts for conflicts.
- Done when: red for the right reason.
- Verify: `pnpm e2e -- --grep @M1.4` (red first) · TCs: TC-086…TC-091 (written red)

**T-044 approveParseItem**
- Owner: backend-engineer · AFK
- Covers: BE-033 (AC1, AC2), BE-035 (AC1–AC3, incl. the Default (CTO) 400 for a bad merge target), BR-006, BR-008, BR-012, BR-013, BE-010 (AC3), INT-007 (4, 4d, 4v)
- Depends on: T-039, T-025
- Deliverable: per contract and sequence §1.3: version + status check under row lock, duplicate re-check vs acknowledged set, merge-target check (T-025 rule: missing or not a match → 400 `VALIDATION_FAILED`, nothing changes), create/merge talent `checked`, consent `given` (source from request), application linked to CV file (position and channel optional, status `NEW` when omitted, applied date = upload date; Q-053), provenance "CV parse, approved by <user>", history + audit, item APPROVED.
- Done when: BE-033 AC1–AC2, BE-035 AC1–AC3, BE-010 AC3.
- Verify: `pnpm --filter @tahub/backend test:int -- approve` · TCs: TC-076, TC-077, TC-078, TC-079, TC-080, TC-135

**T-045 resolveParseItemManually**
- Owner: backend-engineer · AFK
- Covers: BE-034 (AC1, AC3, AC4), BE-035 (AC1–AC3), BR-007, INT-008 (3, 3d, 3v)
- Depends on: T-044
- Deliverable: same transaction pattern for FAILED items → RESOLVED_MANUALLY; same application defaults and merge-target rule (400 `VALIDATION_FAILED`); second resolver gets 409 with `updatedBy`, nothing created.
- Done when: BE-034 AC1, AC3, AC4.
- Verify: `pnpm --filter @tahub/backend test:int -- resolve` · TCs: TC-081, TC-135 (resolve part)

**T-046 FE review queue and review screen**
- Owner: frontend-engineer · AFK
- Covers: FE-021 (AC1–AC4), BR-006, BR-008, INT-007 (1, 2, 2b, 3, 4, 4d, 4v)
- Depends on: T-029 (DuplicatePanel), T-040
- Deliverable: `/review` (PARSED newest first), `/review/item?id=` with PDF preview (presigned link, iframe/pdf.js), editable fields + consent, Approve and Back, duplicate panel (pick one target, Q-054), conflict message; **FE-021 AC4:** when `pagesRead < totalPages`, a notice "Only pages 1–N were read; check the rest by hand" ("Only page 1 was read; check the rest by hand" when N = 1) in VI/EN, none when all pages were read or the fields are null.
- Done when: FE-021 AC1–AC4.
- Verify: `pnpm --filter @tahub/frontend test -- review && pnpm e2e -- --grep "@INT-007"` · TCs: TC-086, TC-087, TC-088, TC-091, TC-115, TC-146

**T-047 FE failed list and manual entry**
- Owner: frontend-engineer · AFK
- Covers: FE-022 (AC1–AC5), BR-007, INT-008
- Depends on: T-046
- Deliverable: `/failed` (reasons in user's language incl. "file too long", newest first), `/failed/item?id=` preview or "file cannot be previewed" + empty talent form, duplicate panel, "Already resolved by <user>" + list refresh; no discard/retry/replace actions (FE-022 AC3).
- Done when: FE-022 AC1–AC5.
- Verify: `pnpm --filter @tahub/frontend test -- failed && pnpm e2e -- --grep "@INT-008"` · TCs: TC-089, TC-090

**M1.4 Done when:** TEST_PLAN §5.2 row M1.4 green; graph all green (M1.1–M1.4). **Demo:** approve a parsed draft that matches an existing talent (merge), approve another (keep separate), resolve a FAILED photo by hand while a colleague tries the same item.

### M1.5 Admin and operations

**T-048 M1.5 tests first**
- Owner: test-planner · AFK
- Covers: INT-009, INT-011 (step 2), BE-014, BE-044, BE-045, BR-002
- Depends on: T-043
- Deliverable: E2E for INT-009 and INT-011.2; integration specs for backup retention (injected clock, 8 runs → 7 dumps, unchanged-day copy, the Q-058 deletion cases of BE-045 AC3/AC4), restore-test logging, Neon alert levels from `tahub-ops`; the "no export / no auto-delete" check.
- Done when: red for the right reason (TC-114 is green from the start, as it checks absence).
- Verify: `pnpm e2e -- --grep @M1.5` (red first) · TCs: TC-041 (written red), TC-114, TC-151 (integration spec written red)

**T-049 deleteTalent (permanent)**
- Owner: backend-engineer · AFK
- Covers: BE-014 (AC1), BR-002, BE-003, BE-040, INT-009 (1, 2, 3)
- Depends on: T-044, T-033
- Deliverable (CTO #41, replaces the outbox text): Admin-only delete in **one database transaction** that also deletes the storage objects: (1) lock the talent row, then its CV file and parse item rows, and read which objects go (CV files not shared with another talent, their renditions, incoming objects of linked uploads); nothing is written yet; (2) delete those objects in R2 under one shared deadline (20 s, below the 30 s transaction limit); (3) delete the linked uploads and parse items, the talent with its children and history (old/new values), and the CV files no other talent uses; (4) write the audit entry with the talent ID only. Storage goes before the first row write so the `db_write_marker` row lock is not held across network calls (G3M R1-04). Any storage failure, slow storage, transaction timeout (`P2028`) or deadlock (`P2034`) rolls back and returns 503 `SERVICE_UNAVAILABLE` (retryable); the talent is never reported deleted while one of its files remains, deletes are idempotent, so the retry finishes the job. No `storage_delete_outbox` entry for a talent deletion (the outbox stays for the other clean-ups of T-041). Accepted consequence (#41, G3M review 2): if the database fails after step 2, the talent survives without its files.
- Done when: BE-014 AC1 (live DB + storage), Recruiter → 403; a storage failure or a storage slower than the deadline → 503 and the talent survives, the retry completes; other business writes go on while storage is being called.
- Verify: `pnpm --filter @tahub/backend test:int -- delete-talent`; `pnpm e2e -- --grep "@INT-009"` · TCs: TC-040, TC-093 (deletion part; the real-R2 run is a staging item)

**T-050 FE permanent delete**
- Owner: frontend-engineer · AFK
- Covers: FE-011 (AC4), INT-009.1
- Depends on: T-028
- Deliverable: "Delete permanently" for Admins with typed confirmation; the phrase is the frontend's choice and is shown in the dialog (`xóa` / `delete`, CTO #40); back to list; hidden for Recruiters.
- Done when: FE-011 AC4.
- Verify: `pnpm --filter @tahub/frontend test -- delete-talent && pnpm e2e -- --grep "@INT-009"` · TCs: TC-041

**T-051 Usage indicator API**
- Owner: backend-engineer · AFK
- Covers: BE-044 (AC1), BE-045 (backup size counted), NFR-004, R-004
- Depends on: T-034, T-053
- Deliverable: `getUsage`: DB size (`pg_database_size`), storage = Σ `cv_files` bytes (+ renditions) + incoming bytes + the 7 newest `backup_runs` bytes; limits from config (`FREE_DB_LIMIT_BYTES` default 1 GB, `FREE_STORAGE_LIMIT_BYTES` default 10 GB; Q-053); warning at ≥ 80%. Daily cross-check against the R2 bucket listing logged as a metric (drift alert); as built, the daily drift is stored in `usage_counters.storage_drift_bytes` (migration 0013), and `storage_drift_persisting` is logged only when the drift is above max(1 MiB, 0.5% of recorded CV bytes) on two consecutive ICT days (CTO #48), which the policy `tahub-<env>-storage-drift` mails (T-054). A lost CV file is uploaded again from the talent; no manual `cv_files` edit silences the alert (#50, `docs/runbooks/database-backup.md`).
- Done when: BE-044 AC1 numbers and warning flag at 79.9% / 80.0%.
- Verify: `pnpm --filter @tahub/backend test:int -- usage` · TCs: TC-046, TC-047

**T-052 FE usage panel**
- Owner: frontend-engineer · AFK
- Covers: FE-040 (AC2), INT-011.2
- Depends on: T-030
- Deliverable: usage page at `/admin/usage` (CTO #40) with DB, storage and last backup time, warning style at 80%, error state when the provider fails.
- Done when: FE-040 AC2.
- Verify: `pnpm --filter @tahub/frontend test -- usage && pnpm e2e -- --grep "@INT-011"` · TCs: TC-046 (UI part)

**T-053 Daily backup and monthly restore test (ADR-0012)**
- Owner: backend-engineer · AFK
- Covers: BE-045 (AC1–AC4), NFR-006 (backup 7 days), BE-014 (AC1 backup expiry), R-006
- Depends on: T-010, T-061, T-068
- Deliverable: `apps/backend/src/jobs/backup` and `apps/backend/src/jobs/restore-test` per ADR-0012 rounds 2–4, run from the one backend image (`node dist/jobs/backup/main.js`, `node dist/jobs/restore-test/main.js`; PostgreSQL 17 from Debian in that image, no separate backup image, ADR-0011/0012 round 4): role `tahub_backup` (migration), its own secret (backups RW token, ops read-only token, Resend sending key, direct DB URL; no Neon API key); month-to-date egress from `ops/neon-usage.json` (stale > 3 h → reading + real dumps since; a stale or missing reading is logged as `neon_usage_stale`/`neon_usage_missing` and alerted, and the run goes on, CTO #46); unchanged-day `CopyObject`; 90% fail-safe with an urgent alert (Q-057, nothing deleted on a skipped night); **deletion wins (Q-058):** `pending` = a `talent.delete` audit entry newer than the oldest kept dump → dump up to 100% (forced), skip above 100% with an alert that says deleted data stays in older backups (BE-045 AC3); retention: keep the 7 newest, but while `pending`, after a successful (uploaded, non-empty, size and SHA-256 verified) dump or copy **delete every dump that is 7 days old or older** (run date − dump date ≥ 7, ICT calendar dates), so there are **never more than 7 dump files** (BE-045 AC4, CTO decision #21); a failed forced dump deletes nothing (not even dumps 7 days old or older), keeps `pending` and alerts every active Admin; `backup_runs` (migration 0012) with kind, `forced`, result, bytes, `raw_bytes`, `kept_bytes`, `write_marker` and `table_rows` from the dump's exported snapshot (CTO #42); the restore test restores the newest dump into a throw-away PostgreSQL 17 server inside its own container and passes only if **every** table's row count equals `table_rows` and there is at least one user (#42); Cloud Run Jobs with `--max-retries 0` (#42); Scheduler jobs (staging in T-010, production in T-059); runbook "Restore production from a dump" and "Recover from Neon suspension". **Test hooks (TEST_PLAN §11.3 item 11; TC-151):** a `pg_dump` stub (test configuration only, T-061 start guard) that writes a recognisable, canary-scannable custom-format dump of a scratch database and can be told to fail (non-zero exit, upload cut after half the bytes, empty dump); and the `BACKUP_DATE_OVERRIDE` variable (ICT date the run acts as), honoured only when the job is executed with overrides, which only the CTO's staging identity may do (`roles/run.jobsExecutorWithOverrides`; refused for the API, the worker and `tahub-ops`, TC-150 (g)).
- Done when (local/CI, the M1.5 evidence; CTO #51): exactly 7 dumps remain after 8 runs; an unchanged day produces `copy_unchanged` without `pg_dump`; a projection over 90% (91%) produces `skipped_quota` and an alert and deletes nothing; with a deletion pending, 95% → real (forced) dump and 101% → skipped with the deletion wording (BE-045 AC3); after 10 skipped nights, a deletion and a forced dump, no dump 7 days old or older remains and there are never more than 7 dump files (BE-045 AC4); a dump dated exactly 7 days before the run is deleted; **a forced dump that fails (`pg_dump` error, empty dump, cut upload) deletes nothing, keeps `pending` and alerts; the next night deletes** — proven by the job specs with the `pg_dump` stub and the upload fault, which staging refuses by design (TC-151 (d); CTO #51); a restore test run logs success; the backup and restore test also run from the built image (`image-check.sh smoke`).
- Done when (staging exit items, TEST_PLAN §5.2.1; open until their evidence is in STATE.md, closed before G4; CTO #51): the 8-run proof with `BACKUP_DATE_OVERRIDE` on the real bucket, the restore test on staging (TC-099 at 20,000 talents), the staging Scheduler job seen firing (TC-132), the backup identity live (TC-148), and **the live backups bucket's lifecycle has exactly one expiry rule, prefix `daily/`, `Days` = 45 (> 31 + 7, ADR-0012 R3-01), so no skipped stretch can expire the kept dumps** (a rule under 39 days, a second expiry rule or one on another prefix fails; TC-138 (l), (m), TC-151 (j), (k)).
- Verify (local/CI): `pnpm --filter @tahub/backend test -- backup` (policy arithmetic, store); `pnpm --filter @tahub/backend test:int -- backup restore-test session-timezone runtime-roles` (Postgres 17; the `tahub_backup` role cases run when the runtime roles exist, always in CI); `pnpm --filter @tahub/e2e test:jobs` (black-box job specs `tests/e2e/integration/backup.test.ts` and `restore-test.test.ts`, incl. the three "TC-151 a failed forced dump" cases; needs PostgreSQL 17 client tools). Staging (`docs/runbooks/database-backup.md`, "Prove the jobs on staging, then start the schedules"; date overrides need `roles/run.jobsExecutorWithOverrides`, granted to the CTO's staging identity only): `for d in 01 02 03 04 05 06 07 08; do gcloud run jobs execute tahub-backup-stg --project $P --region $R --wait --update-env-vars BACKUP_DATE_OVERRIDE=2020-01-$d; done` → 7 dumps `2020-01-02`…`-08`; `gcloud run jobs execute tahub-restore-test-stg --project $P --region $R --wait` (log line `restore_test` with `"result":"ok"`); `aws s3api get-bucket-lifecycle-configuration --bucket tahub-stg-backups --endpoint-url $R2_S3 | jq -e '[.Rules[] | select(.Expiration.Days != null)] | length == 1 and (.[0].Filter.Prefix // .[0].Prefix) == "daily/" and .[0].Expiration.Days == 45'` (exit 0) · TCs: TC-098, TC-099, TC-042, TC-132 (staging part), TC-137, TC-138, TC-151 (BE-045 AC4), TC-148 (re-run with the backup identity live)

**T-070 `tahub-ops` job: Neon quota guard, alert recipients, outage email** (new, G2-04, Q-047, Q-049; round 3 moved it out of the worker, R2-04)
- Owner: backend-engineer · AFK
- Covers: BE-044, BE-045, NFR-004, NFR-006, R-004, R-006
- Depends on: T-010, T-016, T-068, T-014
- Deliverable: `apps/backend/src/jobs/ops` (`node dist/jobs/ops/main.js --mode=hourly|refresh`; Cloud Run jobs `tahub-ops` and `tahub-ops-refresh`, one image, own service account and secret per ADR-0012 round 3; **mode fixed by each job definition** (ADR-0012 review 3, R3-02): `tahub-ops` = `--mode=hourly`, started only by Scheduler `ops-hourly`; `tahub-ops-refresh` = `--mode=refresh`, started only by the API after a user change; a missing or unknown mode exits 2): hourly Neon usage read with the project-scoped key (API source or fallback per T-068) → `ops/neon-usage.json`; alert levels 70% and 90% for egress (5 GB) and CU-hours (100), 80% for DB storage and R2 (from `usage_counters`, configurable); one email per level and period to **every active Admin** from `ops/alert-recipients.json` (refreshed from the DB with `tahub_ops_ro` by the first hourly run at or after `OPS_DB_HOUR` (02 ICT) whose date has no successful refresh yet (`lastRecipientRefreshDate`), and by every `tahub-ops-refresh` run; conditional `PutObject` with `readAt`, newest read wins; the refresh mode does not read the Neon API, send usage or outage emails or write `alert-state.json`); `ops/alert-state.json` to avoid repeats (the hourly run opens no DB connection); Workers requests ≥ 80,000/day (Cloudflare analytics token); the outage path: 503 mapping (T-005), `db_quota_suspended`/`db_unavailable` log-based metrics read from Cloud Monitoring → **one** email per outage period from the cache. As decided and built: an outage **starts** after `db_unavailable` in 3 distinct minutes within 10, or at once on `db_quota_suspended` (CTO #45), and **ends** after 24 h with no 503 signal (an "unreachable" one also once the database has been read since) (#43); a database outage does not fail the hourly run, it logs `db_unavailable` and the step exits 0 (#47), and the refresh mode does the same (#49); Cloudflare and Cloud Monitoring read failures are mailed once a day (#43); in staging and production a missing Cloudflare token or account fails the hourly start (G3M R1-06), which `tahub-<env>-ops-failed` mails; Admins fill the alert slots from `tahub-admin-01` (#43); both jobs `--max-retries 0`. **Test hooks (TEST_PLAN §11.3 items 1 and 11):** a Neon API stub and a **call-recording Cloud Monitoring stub** (records every channel, policy, metric-read and budget call with method, resource and body, so TC-140 and TC-150 (b) can assert that the sync never creates or deletes a channel and never touches a policy or the budget); the TC-150 boundary probe runs as `tahub-probe-ops-stg` (T-010); its disposable-project part (TC-150 (a)) uses the T-068 probe project and key under the CTO's staging identity.
- Done when (local/CI, the M1.5 evidence; CTO #51): with a stubbed Neon API at 69.9% no email, at 70.0% one email to each active Admin and none to deactivated or Recruiter users, no second email in the same period; an hourly-mode run outside the window opens no DB connection and the window run opens exactly one; a refresh-mode run opens exactly one, writes the recipient cache and syncs the slots, and makes no Neon API call and sends no email; a run without a mode exits 2; with the DB stopped, a 53000 simulation yields 503 on API calls and exactly one alert email from the cache; the job's DB role cannot write (an `INSERT` fails). Outage: two minutes, or three minutes spread over more than ten, do not start an outage; one `db_quota_suspended` starts it at once; after it is closed one more 503 does not start another (#45); an outage in the window does not fail the hourly or the refresh run (#47, #49).
- Done when (staging exit items, TEST_PLAN §5.2.1; CTO #51): the hourly and refresh jobs run on staging and the ops Scheduler job is seen firing (TC-132), the ops boundary probe passes and TC-148 is re-run with the ops identity live (TC-150), one week of Neon figures is compared with the console (TC-047).
- Verify (local/CI): `pnpm --filter @tahub/backend test -- jobs/ops` (modes, window, quota levels, outage start/end, channels, recipients race); `pnpm --filter @tahub/backend test:int -- ops-job` (Postgres 17; the "role of the job cannot write" case, TC-150 (e), runs when the runtime roles exist, always in CI); `pnpm --filter @tahub/e2e test:jobs` (`tests/e2e/integration/ops-alerts.test.ts`, black box). Staging: `gcloud run jobs execute tahub-ops-stg --project $P --region $R --wait`; `gcloud run jobs execute tahub-ops-refresh-stg --project $P --region $R --wait`; `gcloud run jobs describe tahub-ops-refresh-stg --project $P --region $R --format='value(spec.template.spec.template.spec.containers[0].args)'` → `--mode=refresh`; `gcloud run jobs execute tahub-probe-ops-stg --project $P --region $R --wait` (ops boundary probe) · TCs: TC-124, TC-136, TC-150, TC-148 (re-run with the ops identity live)

**T-054 Observability and alert channels**
- Owner: backend-engineer · AFK
- Covers: NFR-006, BE-042, BE-044, BE-045, BE-002 (email failures), R-004, R-006
- Depends on: T-035, T-051, T-053, T-070, T-010
- Deliverable: log-based metrics (parse outcome by reason, parse duration p95, pages read, queue retries, combine outcome/duration, `email_send_failed`, 5xx rate, backup/restore result incl. `skipped_quota`, `db_quota_suspended`, sign-in link requests rate-limited); alert policies: parse p95 > 60 s (1 h window), FAILED rate > 20%/day, any backup failure or skip, 5xx > 1%, Workers requests ≥ 80,000/day (Cloudflare analytics, checked by `tahub-ops`, T-070), **GCP budget US$5/month** (Q-048); email notification channels = every active Admin (Q-049), **synced by `tahub-ops`** (daily and after each user change) with the ops-bucket recipient list using the fixed slots `tahub-admin-01…10` created in T-010: the sync only sets a slot's email or disables it (`roles/monitoring.notificationChannelEditor`), never edits policies or the budget, so no runtime holds a billing role; slots 01–05 are on the budget (if there are more than 5 Admins, the first 5 plus the billing account's admins); more than 10 Admins → email asking to add slots; **the outage signal is not an alert policy:** `db_quota_suspended` and `db_unavailable` are log-based metrics only; no alert policy that has a `tahub-admin-*` channel attached uses them, so each active Admin gets **exactly one** outage email, sent by `tahub-ops` (T-070) from the ops-bucket cache (TC-136); dashboard JSON in `infra/gcp/monitoring/`. **As decided and built (CTO #44, #46, #48; G3M R1-01, R1-05):** metrics and policies come from `infra/gcp/monitoring/{metrics,alert-policies,dashboard}.json`, made by `infra/gcp/95-observability.sh`; eight policies `tahub-<env>-parse-p95` (duration from upload completion to result, #44), `-parse-failed-rate`, `-backup` (failure, skip, cleanup left undone, restore-test failure, crashed or timed-out job execution, #44), `-http-5xx` (over 1 h, 503 excluded, #44), `-ops-failed` (a `tahub-ops`/`tahub-ops-refresh` execution failed), `-ops-silent` (no successful `tahub-ops` in 3 h), `-neon-usage-stale` (#46) and `-storage-drift` (above max(1 MiB, 0.5% of recorded CV bytes) on two consecutive ICT days, #48); "queue retries" = attempt > 1 (#44); extra metrics `backup_problem`, `restore_test`, `neon_usage_stale`, `storage_drift`. Test hook: the call-recording Cloud Monitoring stub of T-070 is used for the sync tests (TC-140, TC-150 (b)).
- Done when (local/CI, the M1.5 evidence; CTO #51): `pnpm infra:test` checks every metric and policy definition, that no policy with a `tahub-admin-*` channel uses `db_quota_suspended` or `db_unavailable` (TC-136), and that 503 is excluded from the 5xx policy; the log lines that feed each metric are asserted in `log-metrics.spec.ts`; the slot sync never touches a policy or the budget (call-recording stub, TC-140, TC-150 (b)).
- Done when (staging exit items, TEST_PLAN §5.2.1; CTO #51, #52): a forced backup failure on staging produces an alert email to each active Admin; deactivating an Admin disables (or re-points) their slot at the next sync; `ops-failed` and `ops-silent` seen firing; `tahub-ops` cannot change the budget (a test call returns 403); the US$5 budget and its test notification (TC-125, #52); the staging part of TC-140 (#52).
- Verify (local/CI): `pnpm infra:test`; `pnpm --filter @tahub/backend test -- log-metrics channels`. Staging: `infra/gcp/95-observability.sh` (project Owner, after `90-budget.sh`), then `infra/gcp/96-observability-check.sh` (read-only; prints the enabled slots' addresses, which must equal the active Admins, so do not keep the output; lists the eight `tahub-` policies; ends with the TC-136 check); fault injection as in `docs/runbooks/staging-setup.md`, "Prove on staging" (`gcloud run jobs execute tahub-backup-stg --project $P --region $R --wait --update-env-vars BACKUP_BUCKET=tahub-stg-no-such-bucket`, then deactivate a test Admin and re-run the check) · TCs: TC-125, TC-124 (channel part), TC-140, TC-136 (no second email via a policy), TC-150 (b) (channel slots, no policy edit)

**M1.5 Done when (CTO #51, #52):** TEST_PLAN §5.2 row M1.5 green on local and CI evidence (E2E `pnpm e2e -- --grep @M1.5`, backend unit and integration, `pnpm --filter @tahub/e2e test:jobs`, `pnpm infra:test`); graph all green (M1.1–M1.5). Status: **DONE locally** (#51). The staging-only evidence is not part of this Done-when: it is the list of **M1.5 staging exit items** in TEST_PLAN §5.2.1 (TC-099 on staging, TC-132, TC-148/TC-149/TC-150 live, TC-138 (l)(m), TC-151 (j)(k), TC-047, TC-125 and the staging part of TC-140 (#52), the T-054 fault injection, the T-059 rollback rehearsal), each open until its evidence is in STATE.md and all closed before G4 (TEST_PLAN §5.3 item 13). The T-053 forced-dump failure cases are proven by the local/CI job specs and are not on that list. **Demo:** Admin deletes a talent (gone from list and storage), opens `/admin/usage` → usage numbers and last backup time (#40); shows an alert email (captured locally now; the staging test email with the T-054 fault injection, a staging exit item).

### M1.6 Hardening and release

**T-055 Performance full runs: 20,000 talents and parse latency**
- Owner: test-planner · AFK
- Covers: NFR-006, NFR-004, BE-013 (AC3), BE-042 (AC1)
- Depends on: T-072, T-073, T-039
- Deliverable: on the release candidate: TC-104 full (10 VU, 5 min after 1 min warm-up, warm and after idle) at 10,000 and 20,000; TC-102 sizes and Neon projection; TC-068 full (100 uploads, P-02 mix); TC-070 repeated; report with raw numbers.
- Done when: list/search p95 < 1 s; parse p95 ≤ 60 s; projection below 70% of every Neon Free limit or the Neon upgrade done (§7.2).
- Verify: `pnpm perf:seed -- --env stg --count 20000 && pnpm perf:search -- --env stg --duration 5m && pnpm perf:db-size -- --env stg && pnpm perf:parse -- --env stg --n 100 --burst 10 --idle` · TCs: TC-104, TC-102, TC-068, TC-070

**T-056 Security suite**
- Owner: test-planner · AFK
- Covers: BE-003 (AC1), BE-043 (AC1), NFR-005, NFR-008, BE-030 (AC2), BE-002 (AC2, AC5)
- Depends on: T-049, T-067
- Deliverable: authz matrix generated from contract `x-roles` (every `ADMIN` op → 403 for Recruiter; every non-`PUBLIC`/non-`INTERNAL` op → 401 without session; `PUBLIC` = `requestSignInLink`, `confirmSignInLink`, `getHealth`; `listUsers` 200 for Recruiter; untagged op fails); proxy-bypass suite (T-067) re-run; cookie flags; upload abuse (type spoof, oversize, bombs, macro, pixel bomb through the photos path); log scan for canaries after a full E2E run **including the staging Cloud Run request logs and Worker logs** (Cloud Logging query); presigned links expire; injection; secrets; dependency and image scan results.
- Done when: all pass on staging.
- Verify: `pnpm e2e -- --grep @security && pnpm --filter @tahub/backend test:int -- security && pnpm smoke:proxy -- --env stg` · TCs: TC-106, TC-107, TC-108, TC-110, TC-111, TC-112, TC-113, TC-121, TC-073

**T-057 Real-device check, full (iPhone Safari, Android Chrome)**
- Owner: test-planner · **HITL** (a TA user with each phone)
- Covers: NFR-008, FE-002 (AC5), FE-020 (AC2)
- Depends on: T-071, T-073, T-058
- Deliverable: scripted manual checklist on the release candidate: sign in from an emailed link (real company sender), upload a file, take 3 photos, reorder, Done, see Parsed/Failed, sign out; results recorded in `docs/test/evidence/`.
- Verify: `test -s docs/test/evidence/real-device-release.md && grep -c "FAIL" docs/test/evidence/real-device-release.md` → 0 · TCs: TC-019 (full)

**T-074 Real-CV benchmark gate on sample B** (new, G2-16)
- Owner: test-planner with the user · **HITL**
- Covers: BE-031 (AC1), BR-009
- Depends on: T-060, T-064
- Deliverable: one run on **sample B** (the 300 of BE-031 AC1) on the user's machine with the release-candidate parser; result JSON committed by the CTO after reading only the JSON; re-run before release if the parser changes afterwards.
- Done when: phone-or-email ≥ 95%, name+contact ≥ 85%, FAILED ≤ 12% (`gate` all true). If missed: the CTO raises it with the user.
- Verify: (user's machine) `pnpm benchmark:real-cv -- --dir <local real CV folder> --sample B --seed <recorded seed>`; (repo) `pnpm guard:repo && jq -e '.gate | all' docs/test/benchmark-results/real-cv-<date>.json` · TCs: TC-063 (gate)

**T-075 Frontend quality: Web Vitals and accessibility** (new; TC-116/TC-117 had no task)
- Owner: frontend-engineer · AFK
- Covers: NFR-007, NFR-008
- Depends on: T-046, T-047
- Deliverable: Lighthouse CI (mobile profile) on the static build for the main pages; axe-core checks in E2E; fixes for findings; touch targets ≥ 44 px on mobile.
- Done when: P-06 (LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1) and P-07 (no critical/serious axe violations) met.
- Verify: `pnpm --filter @tahub/frontend lhci && pnpm e2e -- --grep @a11y` · TCs: TC-116, TC-117

**T-059 Production environment (free tier), release runbook, rollback rehearsal**
- Owner: backend-engineer · **HITL** (user approval of production go-live; R-003 owner named)
- Covers: NFR-003, NFR-009, NFR-006 (backups), BE-045, R-003, R-005
- Depends on: T-053, T-054, T-055, T-056, T-057, T-058, T-070, T-074
- Deliverable: prod resources mirroring T-010 (`-prod` names, Neon fixed 0.25 CU, Scheduler jobs enabled (4) under `tahub-scheduler-prod`, `tahub-tasks-prod`, jobs `tahub-ops-prod` and `tahub-ops-refresh-prod`, backups-bucket lifecycle backstop `daily/` 45 days from `infra/r2/backups-lifecycle.json` (ADR-0012 R3-01), per-runtime service accounts and secrets, `pnpm iam:check -- --env prod` green, budget US$5, channel slots synced), `deploy-production.yml` (approval, same image SHA), release checklist §7 filled, rollback rehearsed on staging (revision traffic shift + Worker rollback + migration expand/contract dry run), restore-from-dump rehearsal, Neon-suspension recovery rehearsal on staging (simulated), production Scheduler jobs observed firing on an empty database before go-live.
- Done when: release checklist all ticked; rehearsal evidence; `/workflow-graph release` all green, no stub badges.
- Verify: `gcloud run services update-traffic tahub-api-stg --to-revisions=<prev>=100 --region asia-southeast1 --project <stg-project>` (rehearsal log); `pnpm --filter @tahub/frontend exec wrangler rollback --name tahub-stg` (log); `gcloud scheduler jobs list --project <prod-project> --location asia-southeast1 --filter='name~prod' --format='value(name,lastAttemptTime)'`; `pnpm workflow-graph -- --run release --mode status`; `pnpm iam:check -- --env prod`; `aws s3api get-bucket-lifecycle-configuration --bucket tahub-prod-backups --endpoint-url $R2_S3_PROD | jq -e '[.Rules[] | select(.Expiration.Days != null)] | length == 1 and (.[0].Filter.Prefix // .[0].Prefix) == "daily/" and .[0].Expiration.Days == 45'` · TCs: TC-132 (production part), TC-099 (first production restore test), TC-013 (precondition), TC-148 (production, read-only)

**M1.6 Done when:** TEST_PLAN §5.2 row M1.6 and §5.3 met; `pnpm workflow-graph -- --run release --mode status` all green with no stub badges; release checklist §7.2 complete; user go-ahead.

### Task summary
75 tasks (T-001…T-075). backend-engineer 39 (incl. T-020, whose FE part is a second PR), frontend-engineer 16 (+ the T-020 FE part), test-planner 20 (T-004, T-011, T-013, T-021, T-032, T-042, T-043, T-048, T-055, T-056, T-057, T-060, T-063, T-064, T-066, T-067, T-071, T-072, T-073, T-074 — T-073 and T-057 include HITL device steps). HITL: T-010, T-058, T-059, T-060, T-068, T-071, T-073 (device part), T-074, T-057, photo set in T-032. All others AFK.

---

## 5. How to verify the result

| Level | How | Where |
|---|---|---|
| Task | The task's Verify commands + listed TCs green; CTO re-runs them (CLAUDE.md verification protocol) | task report → STATE.md |
| Sub-milestone (G3M) | TEST_PLAN §5.2 row for M1.n; `pnpm e2e -- --grep @M1.n` on the compose stack **and** on staging; `pnpm workflow-graph -- --run M1.n --mode status` on the full (main/nightly) run: all VERIFIED, 0 DEVIATED, earlier flows still VERIFIED; TA demo script (above) | CI artifact + `docs/reports/workflow-graph/M1.n/` |
| Release (G4) | TEST_PLAN §5.3; perf (T-055), security (T-056), real devices (T-057), benchmark gate (T-074); `/workflow-graph release` all green, no stub badges; rollback rehearsed | `docs/reports/COMPLETION_REPORT.md` |

How to test: see `docs/test/TEST_PLAN.md` (levels, data, matrix). Every task above names its TCs.

---

## 6. CI/CD (ADR-0017, Accepted)

```
PR push (fast):   install → lint → typecheck → unit (BE, FE, edge) → gitleaks → guard:repo → scan:deps
PR latest (full): integration (Postgres 17 + MinIO; migrations; contract response validation)
                  → contract (Spectral incl. x-roles; error-example self-test; generated types diff; FE client compile)
                  → FE export → E2E @smoke (desktop, compose stack + wrangler dev; backend image from the GitHub Actions layer cache, never pulled from Artifact Registry)
                  → workflow-graph --mode consistency
main:             image build with buildx cache-to gha (only if apps/backend changed; else retag) → Trivy → push to Artifact Registry (deploys only)
                  → staging: prisma migrate deploy (direct URL) → deploy api/worker revisions --no-traffic, update the image of the ops jobs (`run.developer`, CTO #35)
                  → smoke (getHealth, sign-in link request; proxy key from `tahub-smoke-<env>`, CTO #36) → shift traffic 100% → deploy Worker (tahub-stg) → E2E @smoke on staging
nightly (if main changed): image from the gha cache → full E2E (desktop + iPhone-like + Pixel-like) → benchmark:synthetic (TC-060; builds the backend itself) → security TCs → image scan (after the benchmark upload, CTO #34) → workflow-graph --mode status (artifact for G3M/G4)
prod:             workflow_dispatch + GitHub Environment approval → migrate deploy (prod) → deploy same image SHA (no traffic) → smoke → shift → Worker deploy → smoke
scheduled work:   Cloud Scheduler in staging and production (maintenance hourly → worker, ops hourly → tahub-ops, backup daily 02:00 ICT, restore test monthly) — no Actions minutes
```
Required checks on `main`: PR fast + full jobs. Branch protection: no direct pushes; squash merge; linear history. Secrets: GitHub Environments hold only WIF provider + Cloudflare deploy token; runtime secrets in Secret Manager, **one secret per runtime per environment** (`api`, `worker`, `ops`, `backup`; mounted as a file; ADR-0012 round 3), plus `tahub-smoke-<env>` for the smoke step (CTO #36); 10 versions ≈ $0.24/month (ADR-0012 round 4) and Wrangler secrets; the migration URL is a GitHub Environment secret used only by the migrate step. No secrets in the repo (gitleaks pre-commit + CI).
Minutes budget: ≈ 1,780 of ≈ 2,000 included minutes per month (ADR-0017 table, round 3 incl. cache restore); the CTO checks usage on the 1st and the 20th; over 1,600 before the 20th → nightly every second night and `full-e2e` labels paused.

---

## 7. Environments and delivery to production

### 7.1 Environments
| | Local | Staging (free tier) | Production M1 (free tier) | Production premium (later) |
|---|---|---|---|---|
| Frontend | `wrangler dev` (one origin :8787) | Worker `tahub-stg.<acct>.workers.dev` | Worker `tahub.<acct>.workers.dev` | Workers Paid ($5/mo) and/or company custom domain |
| API / worker | docker compose (same image) | Cloud Run `-stg`, min 0 (api 2 GiB) | Cloud Run `-prod`, min 0 (api 2 GiB) | min-instances 1 on api if cold starts hurt |
| DB | postgres:17 container | Neon project `tahub-stg`, fixed 0.25 CU | Neon project `tahub-prod`, fixed 0.25 CU | Neon paid plan (more CU-hours/egress, PITR) |
| Files | MinIO | R2 `tahub-stg-*` | R2 `tahub-prod-*` | R2 paid storage beyond 10 GB |
| Queue | `InlineHttpQueue` / `FaultyQueue` | Cloud Tasks `parse-cv` (stg) | Cloud Tasks `parse-cv` (prod) | same |
| Email | Mailpit | Resend, staging sender (owner mailbox only until T-058) | Resend, `no-reply@<company>` | Resend Pro if > 100/day |
| Scheduler | manual (`scope=full`, `tahub-ops` run by hand) | 4 Cloud Scheduler jobs | 4 Cloud Scheduler jobs | same (8 jobs, 3 free: ≈ $0.50/month in total) |
| Runtimes and secrets | one `.env` per process (local only) | api, worker, `tahub-ops`, backup + restore-test: own service account and secret each | same | same |
| Alerts | — | budget US$5 (shared billing account), channel slots = active Admins (synced by `tahub-ops`) | same | same |

Note: Cloud Run, Cloud Scheduler and Secret Manager free tiers are **per billing account**, so staging and production share them. Expected Google Cloud spend ≈ US$1.5/month (ADR-0017 round 3), below the US$5 alert.

**Upgrade-now triggers** (alerts from T-054/T-070, all emailed to every active Admin, Q-049):
- Neon egress ≥ 70% of 5 GB or CU-hours ≥ 70 of 100 in the current period (Q-047) → upgrade Neon (in place) before suspension;
- Neon storage ≥ 80% of the configured limit (1 GB today, Q-053);
- TC-104 p95 ≥ 1 s at 0.25 CU after query/index fixes → Neon paid plan for a bigger compute;
- R2 ≥ 8 GB; Workers ≥ 80,000 requests/day; Resend ≥ 80 emails/day;
- Google Cloud spend > **US$5 in a month** (budget alert, Q-048; replaces round 1's "$0"/"$1");
- parse p95 > 60 s after cold-start mitigations.
Expected order (ADR-0012 estimate): Neon egress is the first limit reached, at roughly 12,000 talents with daily changes.

**Free → premium move (no data loss):** Neon plan upgrade is in place (same project, no migration). If moving DB provider: freeze writes (maintenance banner), `pg_dump`/`pg_restore`, verify row counts and checksums, switch `DATABASE_URL`, unfreeze; rollback = switch back. R2 stays. Custom domain: add Worker route on the domain; cookies are re-issued (users sign in again).

### 7.2 Release checklist (G4)
- [ ] TEST_PLAN §5.3 exit criteria met; T-055, T-056, T-057, T-074 evidence linked
- [ ] `pnpm workflow-graph -- --run release --mode status`: overview all green, no stub badges, no red requirement
- [ ] All ADRs Accepted (done: Q-046) and still match the build
- [ ] R-005: Resend domain verified (T-058, TC-013)
- [ ] R-003: owner of transfer impact assessment / vendor agreements named
- [ ] R-002 acceptance still current (Q-045)
- [ ] R-006: TC-102 projection at 20,000 below 70% of every Neon Free limit, **or** Neon upgraded (Q-047); Neon usage source confirmed (T-068) or weekly console check assigned to an Admin
- [ ] Production secrets created, one per runtime; `pnpm iam:check -- --env prod` green; bootstrap Admin email set; Scheduler jobs (4) enabled and observed firing (TC-132); budget US$5 + alert channel slots = active Admins (TC-124, TC-125, TC-140)
- [ ] First production backup ran and restore test passed; backups-bucket lifecycle is `daily/` 45 days and nothing else expires there (ADR-0012 R3-01, T-059 Verify)
- [ ] Rollback rehearsed on staging (revision + Worker + restore) and Neon-suspension recovery rehearsed (simulated)
- [ ] Synthetic data absent from production (seed guard)
- [ ] Every M1.5 staging exit item of TEST_PLAN §5.2.1 has recorded evidence in STATE.md (CTO #51, #52)
- [ ] User go-ahead recorded in STATE.md

### 7.3 DB migration policy
Forward-only Prisma migrations, reviewed in PR; expand → deploy code → contract in a later release; `migrate deploy` runs before traffic shift; a migration that cannot run online is a separate maintenance release with a backup taken immediately before.

### 7.4 Backups and monitoring
ADR-0012 (daily compressed dump, 7 kept, unchanged-day copy, 90% fail-safe (Q-057), deletion wins up to 100% with every dump 7 days old or older deleted after a successful post-deletion dump, never more than 7 dump files (Q-058, BE-045 AC3/AC4, CTO decision #21), monthly restore test, an R2 lifecycle backstop of 45 days on `daily/` that never acts on a working job (R3-01), plus Neon's 6-hour instant restore) and its Neon quota guard in `tahub-ops` (70% alerts, SQLSTATE 53000 behaviour; outage start and end of CTO #43/#45; a database outage does not fail the ops jobs, #47/#49). Monitoring/alerts: T-054, T-070; the eight alert policies are listed in ADR-0012 round 4. Zalo token refresh and webhook health: **not in M1** (Zalo is a later milestone; added to the plan when grilled).

### 7.5 Rollback
1. Backend: `gcloud run services update-traffic tahub-api-prod --to-revisions=<previous>=100` (and worker) — seconds; image unchanged in registry (keep 3).
2. Frontend: `wrangler rollback` to the previous Worker version.
3. Database: migrations are backward compatible for one release, so code rollback needs no DB rollback. Data corruption → Neon instant restore (≤ 6 h) or restore from the latest daily dump into a new branch/project, re-apply migrations 0010–0012 for roles, grants and UTC defaults, check them with `infra/neon/check-timezone.sql`, and switch `DATABASE_URL` (`docs/runbooks/database-backup.md`, G3M R1-08, CTO #39).
4. Neon suspended (53000): not a rollback case; follow the recovery runbook of ADR-0012 (upgrade, verify, `scope=full` maintenance, manual backup).

### 7.6 Go-live data import from Google Sheets / folder
Not in M1 (Q-027: scripts after FE + BE work; rules in Q-007, Q-009–Q-015). Planned as a later milestone, gated by **R-001** (written legal/HR confirmation; migrated talents start `unchecked` with consent `unknown`, Q-037/Q-039). M1 keeps the hooks it needs: `review_status`, `consent_status = unknown`, `cv_files` re-readable by a future parser (BE-034). The import will add Neon egress and storage; it is planned against the §7.1 triggers.

---

## 8. Risks and mitigations
| ID | Risk | Linked | Mitigation / gate | Task |
|---|---|---|---|---|
| R-001 | Migrated all-years data without consent step | Q-010, Q-037 | Not in M1; migration milestone gated on written legal/HR confirmation | §7.6 |
| R-002 | FAILED/unapproved files kept indefinitely | Q-038, Q-045 | Accepted by user 2026-12-11; revisit with auto-fill solution; release checklist re-confirms | §7.2 |
| R-003 | Offshore hosting assessment owner not named | Q-042 | Release checklist item; no prod data before named | T-059 |
| R-004 | Free-tier headroom at 20k | NFR-004, BE-044 | Usage indicator + alerts + upgrade triggers; early measurement at M1.2 | T-051, T-054, T-072 |
| R-005 | Resend domain not verified → no sign-in emails | Q-044 | Request to IT in M1.0; owner mailbox meanwhile; go-live blocked until TC-013 | T-058 |
| R-006 | Neon Free limits (egress 5 GB, CU-hours 100, storage 1 GB) suspend the database | BE-045, ADR-0012, Q-047 | Daily DB work only; unchanged-day copy; 70% alerts to all Admins; 90% backup fail-safe; user upgrades before suspension; 53000 → 503 + runbook; G4 projection check | T-041, T-053, T-068, T-070, T-072 |
| R-007 | Cloud Run free tier in Tier-2 Singapore not explicitly documented; egress billed | ADR-0002 | Small charges accepted (Q-048); US$5 budget alert; first invoice reviewed | T-010 |
| R-008 | Parse p95 > 60 s on cold start (LibreOffice/OCR) | NFR-006, BE-042 | Measure early (T-036, T-073); CPU boost; 200 dpi; page-aware budget; queue sized from data; min-instances only with approval | T-036, T-073, T-055 |
| R-009 | R2 signed Content-Length behaviour undocumented | BE-030 AC3 | Authoritative check at completion; spike | T-033 |
| R-010 | Workers free 100k requests/day (polling) | NFR-007, ADR-0008 | Poll only while a parse is open (≤ 40/upload); lists/session cached per app load; alert at 80k | T-054 |
| R-011 | Neon CU-hours exhausted by frequent wake-ups | ADR-0004, ADR-0009 | No DB timers; `getHealth` no DB; maintenance DB part once a day; fixed 0.25 CU; CU alert at 70% | T-041, T-070 |
| R-012 | Macro/bomb documents or hostile photos compromise a child process of the worker or the API | BE-043, ADR-0011/0012 round 3 | Isolation + limits; children start with an empty environment plus an allow-list and secrets are a mounted file, never environment variables; network-less children and a separate uid if the T-036 spike shows Cloud Run supports them. A compromised child can still act as its service's identity, so that identity is minimal: the **worker** holds only the DB app role (no DDL) and a CV-bucket token — no Neon API key, no monitoring/billing/Run-admin role, no ops or backups token, no Resend key; the **API** in addition only Resend, the proxy secrets, enqueue and `jobs.run` on `tahub-ops-refresh` (ADR-0012 review 3). Neon has **no read-only API key** (personal, organisation and project-scoped keys can all modify resources); the one key used is **project-scoped** (one project, cannot delete it or mint keys), created by the user as Neon organisation admin and held only by the `tahub-ops` job, which reads no user-supplied files. Hostile fixtures; `pnpm iam:check` | T-010, T-036, T-037, T-056, T-068, T-069, T-070 |
| R-013 | next-intl not working in static export | ADR-0016 | Spike first with react-i18next fallback | T-012 |
| R-014 | Free-tier counts shared across staging + prod (Scheduler 3 jobs, Secret Manager 6 versions) | ADR-0012, ADR-0017 | 8 Scheduler jobs (≈ $0.50/month) and 8 secret versions (≈ $0.12/month) accepted as small costs (Q-048); old secret versions destroyed after rotation | T-010, T-053 |
| R-015 (new) | Untrusted photos decoded in the public API (Q-050) | BE-043, ADR-0011 | Header cap before decode; child process with prlimit/timeout; one combine per instance; 2 GiB; TC-073/TC-123 prove the API stays up | T-069 |
| R-016 (new) | GitHub Actions minutes run out and block G3 evidence | ADR-0017 | PR/nightly split; Scheduler instead of CI cron; usage checked 1st/20th; user decision only if still over | T-009 |
| R-017 (new) | Neon usage API numbers are "not for billing" and may be missing on Free | ADR-0012 | Spike T-068; fallback own count + weekly console check | T-068 |
| R-018 (round 3) | `prlimit --as` (virtual memory) kills valid photos/documents | ADR-0011, R2-07 | Measure VSZ/RSS in T-036 before T-069/T-037 close; fallback `vips` CLI, `MALLOC_ARENA_MAX=2`, RSS watchdog | T-036, T-037, T-069 |
| R-019 (round 3) | CI image pulls from Artifact Registry cost US$3.6–7/month and trip the US$5 alert | ADR-0017, R2-08 | GitHub Actions layer cache; registry only for deploys; CI guard against registry pulls | T-009 |
| R-020 (round 3) | A deletion near the egress limit: forced dumps stop at 100%, then deleted data can stay in older backups beyond 7 days | BE-045 AC3, Q-058 | Accepted by Q-058 / BE-045 AC3; the urgent alert says so; the 70% alert should lead to the upgrade long before | T-053 |

---

## 9. Decisions

### 9.1 Settled (for traceability)
| ID | Decision | Settled by |
|---|---|---|
| D-01…D-10 | ADR-0008…ADR-0017 as written, with the round-2 fixes | Q-046 |
| D-05 | Backup + Neon quota rules (compressed dumps, 70% alerts, user upgrades before suspension) | Q-047 |
| D-11 | Capture identity = SHA-256 of the combined PDF; combine in the API (with ADR-0011 isolation) | Q-050 |
| D-13 | Recruiters read the full user list (names, emails, roles); management Admin-only | Q-051 |
| D-14 | Contract-only operations added as flow steps (INT-004.4/.5, INT-010.0, INT-012, INT-013, INT-014) | CTO, Agent 1 (round 4) |
| D-15 | Storage limits configurable; Neon 1 GB, R2 10 GB | Q-053 |
| D-16, D-18 | Small Google Cloud charges accepted; US$5 budget alert | Q-048 |
| D-17 (revised) | Staging also gets its own Cloud Scheduler jobs (round 3: 4 per env with `ops-hourly`; ≈ $0.50/month for both envs) instead of CI-triggered runs | Agent 3 round 2, within Q-048's accepted small costs (G2-08, G2-10). The CTO may tell the user |
| D-19 | Application at approval/resolve: position and channel optional, status `NEW`, applied date = upload date | Q-053 |
| D-20 | Alerts to every active Admin | Q-049 |
| D-21 | All "Default (Agent 1)" items confirmed | Q-053 |
| D-22 | No duplicate check on edit | Q-053 |
| — | PDF > 20 pages → FAILED/`FILE_TOO_LONG` | Q-052 |
| D-12 | A draft matching several talents merges into **the one talent TA picks**; the other matches stay separate; a missing or non-matching target → 400 `VALIDATION_FAILED` (CTO default) | Q-054; BE-035 AC1 |
| D-23 | (a) photo cap stays **40 MP** (not raised to 50); (b) a time/memory/bomb limit hit ends `FILE_UNREADABLE`, no retry; (c) OCR out of time drafts from the pages read, shown to TA via `pagesRead`/`totalPages` (FE-021 AC4) | Q-055, Q-056; CTO default FE-021 AC4 |
| D-24 | Skip the nightly dump above 90% of the Neon egress limit, urgent alert, last 7 kept | Q-057 |
| D-25 | After a permanent deletion the dumps run unless above 100% of egress; after a successful post-deletion dump every dump 7 days old or older is deleted (never more than 7 dump files); a failed forced dump deletes nothing and alerts | Q-058; CTO default BE-045 AC4; CTO decision #21 (strict boundary) |
| D-26 | FE behaviour on 503 (banner, one retry after `Retry-After` 60 s, then "Try again"; polling keeps counting the 2 minutes); over-40-MP refusal keeps thumbnails and checks before upload where possible | CTO defaults FE-020 AC4, AC6, AC7 |
| D-27 | Runtime split (`tahub-ops` and `tahub-ops-refresh` jobs (review 3), invoker accounts `tahub-scheduler`/`tahub-tasks`, ops bucket, one secret per runtime; ≈ $0.62/month for Scheduler + Secret Manager beyond the free tiers) | Agent 3 round 3 within Q-048's small costs (R2-04); the CTO may tell the user |

### 9.2 Still needing a user decision
None. (All Default (CTO) items above can be changed by the user at the M1.1 demo, per the CTO note; a change to D-25 or D-27 would touch ADR-0012 and T-010/T-053/T-070.)

---

## 10. Draft issue breakdown (to-issues steps 1–3)
Vertical tracer bullets = the sub-milestones M1.0–M1.6 in §3; each task in §4 is one issue with `blocked-by` = its "Depends on". HITL: T-010, T-058, T-059, T-060, T-068, T-071, T-073 (device part), T-074, T-057, T-032 (photo set). All others AFK. The CTO does steps 4–5 (quiz the user, publish).

---

## 11. Coverage table

### 11.1 Requirement → tasks
| Requirement | Tasks |
|---|---|
| BR-001 | T-014, T-019 |
| BR-002 | T-014, T-048, T-049 |
| BR-003 | T-017, T-024, T-025 |
| BR-004 | T-015, T-018 |
| BR-005 | T-012, T-020 |
| BR-006 | T-034, T-040, T-044, T-046 |
| BR-007 | T-038, T-045, T-047 |
| BR-008 | T-025, T-044, T-046 |
| BR-009 | T-038, T-060, T-064, T-074 |
| BR-010 | T-022 |
| BR-011 | T-022, T-026 |
| BR-012 | T-022, T-025, T-034, T-044 |
| BR-013 | T-044 |
| BR-014 | T-032, T-034, T-040, T-069 |
| BR-015 | T-022, T-026, T-031 |
| NFR-001 | T-001, T-002, T-003, T-004, T-005, T-009 |
| NFR-002 | T-001, T-002 |
| NFR-003 | T-010, T-036, T-059 |
| NFR-004 | T-051, T-055, T-068, T-070, T-072 |
| NFR-005 | T-002, T-005, T-008, T-009, T-010, T-022, T-024, T-027, T-033, T-036, T-056, T-061, T-063, T-065, T-066, T-067 |
| NFR-006 | T-034, T-036, T-053, T-054, T-055, T-059, T-069, T-070, T-072, T-073 |
| NFR-007 | T-007, T-008, T-075 |
| NFR-008 | T-005, T-008, T-010, T-011, T-018, T-033, T-040, T-056, T-057, T-067, T-071, T-073, T-075 |
| NFR-009 | T-006, T-010, T-059 |
| BE-001 | T-006, T-014, T-015 |
| BE-002 | T-008, T-015, T-016, T-041, T-054, T-056, T-058, T-061, T-067 |
| BE-003 | T-014, T-026, T-049, T-056, T-067 |
| BE-010 | T-022, T-025, T-026, T-044, T-063 |
| BE-011 | T-023, T-063 |
| BE-012 | T-024, T-025 |
| BE-013 | T-006, T-023, T-024, T-055, T-063, T-072 |
| BE-014 | T-041, T-048, T-049, T-053 |
| BE-020 | T-022, T-026 |
| BE-030 | T-032, T-033, T-034, T-039, T-041, T-056, T-061, T-069 |
| BE-031 | T-032, T-036, T-037, T-038, T-042, T-060, T-062, T-063, T-064, T-074 |
| BE-032 | T-032, T-035, T-037, T-038, T-039, T-041, T-061, T-062, T-073 |
| BE-033 | T-044 |
| BE-034 | T-039, T-045 |
| BE-035 | T-025, T-029, T-038, T-039, T-044, T-045 |
| BE-040 | T-006, T-017, T-049 |
| BE-041 | T-003, T-004, T-005, T-009, T-011, T-061 |
| BE-042 | T-035, T-054, T-055, T-062, T-073 |
| BE-043 | T-005, T-032, T-034, T-036, T-037, T-056, T-069 |
| BE-044 | T-041, T-048, T-051, T-054, T-068, T-070 |
| BE-045 | T-048, T-051, T-053 (AC1–AC4), T-054, T-059, T-061, T-068, T-070 |
| FE-001 | T-012, T-013, T-020 |
| FE-002 | T-007, T-011, T-013, T-018, T-057, T-071 |
| FE-003 | T-013, T-019 |
| FE-010 | T-021, T-027 |
| FE-011 | T-021, T-028, T-050 |
| FE-012 | T-021, T-029 |
| FE-020 | T-032, T-040 (AC1–AC7), T-057, T-073 |
| FE-021 | T-029, T-043, T-046 (AC1–AC4) |
| FE-022 | T-043, T-047 |
| FE-030 | T-021, T-030, T-031 |
| FE-040 | T-021, T-030, T-052 |
| INT-001 | T-004, T-013, T-015, T-016, T-018 |
| INT-002 | T-004, T-013, T-015, T-018 |
| INT-003 | T-004, T-013, T-014, T-016, T-019 |
| INT-004 | T-004, T-014 (step 5), T-021, T-024, T-025, T-027, T-028 |
| INT-005 | T-004, T-021, T-025, T-029 |
| INT-006 | T-004, T-032, T-034, T-035, T-039, T-040, T-069 |
| INT-007 | T-004, T-039, T-043, T-044, T-046 |
| INT-008 | T-004, T-039, T-043, T-045, T-047 |
| INT-009 | T-004, T-048, T-049, T-050 |
| INT-010 | T-004, T-021, T-026, T-030, T-031 |
| INT-011 | T-004, T-013, T-020, T-048, T-052 |
| INT-012 | T-004, T-013, T-015, T-018 |
| INT-013 | T-004, T-005, T-010, T-011 |
| INT-014 | T-004, T-032, T-041, T-053, T-070 |

Uncovered requirements: **none**.

### 11.2 Task → requirements
Every task T-001…T-075 lists ≥ 1 requirement in its **Covers** line (§4). Tasks that also cover a risk: T-010 (R-007, R-014), T-033 (R-009), T-036 (R-008), T-041 (R-011, R-006), T-051/T-054 (R-004, R-006, R-010), T-053/T-068/T-070/T-072 (R-006, R-017), T-058 (R-005), T-059 (R-003), T-069 (R-015), T-009 (R-016).

### 11.3 Task → TCs (none left as placeholders)
Every task's Verify line names real TC IDs from **TEST_PLAN rev 5** (TC-001…TC-151; the round-2 placeholders N-01…N-09 are now TC-136…TC-143, TC-047, TC-131, TC-130/TC-121, see §12.1). Tasks without a TC by design (tests-first, tooling): T-013, T-021, T-032, T-043 name the TCs they write; T-063 and T-066 are proven by their own unit tests and TC-120. The round-3 requests `S-01…S-05` of §12.1 are closed by TEST_PLAN rev 5 and the Verify lines name TC-147…TC-151 instead (P2-003d).

---

## 12. For Agent 4 (test planner)

### 12.1 TCs requested from Agent 4

Round-2 requests, all closed by TEST_PLAN rev 3/4: N-01 → TC-136 · N-02 → TC-137, TC-138 · N-03 → TC-131 · N-04 → TC-139 · N-05 → TC-047 · N-06 → TC-140 · N-07 → TC-141, TC-142 · N-08 → TC-143 · N-09 → TC-130, TC-121. FE-020 AC7 → TC-145, FE-021 AC4 → TC-146 (rev 4).

New in round 3, **all closed by TEST_PLAN rev 5** (P2-003d): S-01 → TC-147 · S-02 → TC-148 · S-03 → TC-149 · S-04 → TC-150 · S-05 → TC-151 (strict 7-day boundary, CTO decision #21). The test hooks of TEST_PLAN §11.3 item 11 are in T-010, T-068, T-036/T-069, T-053 and T-054/T-070. The table is kept for traceability:
| # | TC needed: description | Task(s) | Requirement / finding |
|---|---|---|---|
| S-01 | **Child processes hold no secrets:** every child started by `spawnIsolated()` (`soffice`, `pdfinfo`, `pdftoppm`, `tesseract`, `vipsheader`/`heif-info`, `vips`/combine child) has exactly the allow-listed environment keys; no secret value (from the mounted secret file) appears in its environment, its command line or its `/proc/self/environ`; the parent's own environment holds no secret either; if the T-036 spike adopted them, a child cannot open a network connection (metadata server, localhost) and cannot read the secret file | T-036, T-037, T-069 | NFR-005, BE-043, R2-04 (d) |
| S-02 | **Per-service identity and secret separation:** `pnpm iam:check` (and the same with `gcloud`) shows each runtime's service account with exactly the rights of the ADR-0012 round-3 table; each Secret Manager secret is readable only by its own runtime's account; each R2 token works only on its bucket(s) with its permission level | T-010, T-059 | NFR-005, R2-04 (a) |
| S-03 | **The worker cannot reach what it must not have:** with the worker's identity and secret, a Neon API call has no key to use, Cloud Monitoring channel/policy edits and budget edits return 403, a write or delete in `tahub-<env>-backups` and any access to `tahub-<env>-ops` fail; the worker's DB role cannot run DDL | T-010, T-041 | NFR-005, R2-04 (b, c) |
| S-04 | **`tahub-ops` rights:** can read the Neon project, update the notification-channel slots and write the ops bucket; cannot edit the budget or billing (403), cannot read or write the CV or backups buckets, its DB role cannot `INSERT`/`UPDATE`/`DELETE`; the API can start it without overrides but cannot start it with overrides | T-010, T-054, T-070 | NFR-005, BE-044, R2-04 (c) |
| S-05 | **BE-045 AC4:** after a deletion and a long skipped stretch (e.g. 10 nights at > 90% with no deletion pending, then a deletion and a forced dump at 95%), every dump dated more than 7 days ago is deleted after the forced dump succeeds and fewer than 7 may remain; a forced dump that fails deletes nothing and alerts every active Admin; the following nights keep the forced-dump rule until the oldest kept dump post-dates the deletion (could extend TC-137/TC-138) | T-053 | BE-045 AC3, AC4, BE-014 AC1, Q-058 |

### 12.2 Changes to existing TCs / TEST_PLAN text so both plans agree
1. **Staging Scheduler (D-17 revised):** staging has its own Cloud Scheduler jobs. TC-099 ("on staging the restore is started from CI"), TC-132, §5.3 item 6 ("Scheduler jobs exist only in production, D-17, so staging cannot show it") and the last paragraph of §6.2 ("triggered from CI at the rate set in ADR-0017") should say: staging Scheduler fires maintenance hourly, backup daily 02:00 ICT and the restore test monthly; TC-132 can observe it in staging at M1.3/M1.5 and again in production before go-live.
2. **Photo pixel cap (TC-073, TC-123, TC-144):** the 40 MP cap is unchanged (Q-055), but in the **API combine step** an over-cap photo is refused at `completeCvUpload` with **400 `IMAGE_TOO_LARGE`** (incoming parts deleted, no CV file, no parse item), and an undecodable photo or a killed combine child with **400 `UPLOAD_UNREADABLE`**; only the worker path (single PDF/DOCX pages) ends `FAILED/FILE_UNREADABLE`. Round 3: `IMAGE_TOO_LARGE` now carries `details.photoIndex` and `details.megapixels` (and `UPLOAD_UNREADABLE` carries `photoIndex` when one photo failed), and the contract's `message_en` already contains the normal-camera-mode advice, so TC-144's note that it does not is out of date.
3. **Reason for limit hits (open point 11.2 #5):** a time- or memory-limit hit in conversion/OCR, or a bomb limit, ends `FILE_UNREADABLE`, not retried; the photo combine in the API answers 400 `UPLOAD_UNREADABLE` instead (no parse item is created). `PARSER_ERROR` stays for unexpected errors after 3 attempts and the 5-minute rule (Q-056).
4. **Benchmark aggregate schema (§7.6):** add `FILE_TOO_LONG` to `failedByReason`.
5. **TC-106:** `PUBLIC` operations are exactly `requestSignInLink`, `confirmSignInLink`, `getHealth`; `INTERNAL` operations (`runParseJob`, `runMaintenance`) are excluded from the browser matrix and checked as "403 without a Google OIDC token" instead; `listUsers` is `[ADMIN, RECRUITER]` (it must be removed from the TC-106 list of Admin-only operations).
6. **TC-050/TC-055/TC-085:** expect the specific codes `UPLOAD_TOO_LARGE`, `UPLOAD_TYPE_NOT_ALLOWED`, `TOO_MANY_PAGES` from `createCvUpload` (the schema no longer pre-empts them with `VALIDATION_FAILED`); new completion codes `IMAGE_TOO_LARGE`, `UPLOAD_UNREADABLE`.
7. **TC-126 / TC-036:** the search operation is `POST /api/v1/talents/search` with body `{q, reviewStatus, page, pageSize}`; `GET /talents` no longer exists.
8. **Hooks of §11.3** now have tasks: clock and config overrides T-061; hang/crash/fixed parsers and a fault-injecting queue T-062; synthdata T-063; workflow graph T-004; CI jobs T-009.
9. **Ambient calls** (§0.3 item 4): `ambient: true` is now on INT-010.0, INT-010.1 and INT-012.1; the generator must not count their operations as extra calls in other steps (TC-134).
10. **Round 3, TC-140 (channel slots):** the sync no longer creates or deletes channels and never edits the budget; it sets the emails of the fixed slots `tahub-admin-01…10` and disables unused ones. "Channels of A2 and A3 are deleted" becomes "their slots are re-pointed or disabled"; "the set of enabled `tahub-admin` channels equals the active Admin set"; the budget still reaches at most 5 slots.
11. **Round 3, TC-136 and TC-124 (who sends):** the alert and outage emails come from the `tahub-ops` job (cache in the ops bucket `tahub-<env>-ops`, no longer the backups bucket); "from the R2 recipient cache" stays true, but the bucket name and sender change. No Cloud Monitoring policy sends the outage signal to the Admin channels, so "exactly one email" holds.
12. **Round 3, TC-135(d):** a MERGE with a missing target or one outside the match set is **400 `VALIDATION_FAILED`** with `details.fields[0].path = duplicateDecision.mergeIntoTalentId` and rule `merge_target_missing` / `merge_target_not_a_match` (contract), not "any 4xx".
13. **Round 3, TC-131:** `runMaintenance` no longer reads the Neon API or sends alerts; its response has no `alertsSent`. The "Neon usage each hour" assertions move to `tahub-ops` (TC-124).
14. **Round 3, TC-145:** `Retry-After` is a required header on every 503 in the contract (value 60), so case (e) "503 without a `Retry-After` header" is a contract violation the FE tolerates (it waits 60 s), not a normal backend answer.
15. **Round 4 (G2 review 3, R3-01), TC-138 (k) and TC-151 (a), plus TC-148 / TC-132 scope:** add a **real-configuration assertion** read from staging (and from production, read-only, at T-059): `aws s3api get-bucket-lifecycle-configuration --bucket tahub-<env>-backups` has exactly one rule with an `Expiration`, on prefix `daily/`, `Status: Enabled`, `Expiration.Days = 45` (the ADR-0012 value; the test fails for any value ≤ 38 = 31-day Neon period + 7 kept dumps, for a second expiry rule, or for an expiry on another prefix); R2's own default multipart-abort rule is ignored. State in TC-151 (a) and TC-138 (k) that the scratch-storage and `BACKUP_DATE_OVERRIDE` runs cannot see R2 lifecycle expiry, which is why this assertion exists. Do **not** count the backstop toward BE-014 AC1 or BE-045 AC4 in any TC (the job's own date rule meets them). TC-148 (c) already asserts that no runtime token can change lifecycle settings; keep it.
16. **Round 4 (G2 review 3, R3-02), `tahub-ops` modes and invoker accounts:**
    - **TC-148:** the expected-rights file and the printed table gain the job `tahub-ops-refresh` (same `ops` account and secret as `tahub-ops`, args `--mode=refresh`) and two accounts without secrets: **`tahub-scheduler-<env>`** = `roles/run.invoker` on exactly the `tahub-worker` service and the `tahub-ops`, `tahub-backup`, `tahub-restore-test` jobs, nothing else (no `run.jobsExecutorWithOverrides`, no `run.developer`, no right on `tahub-ops-refresh`); **`tahub-tasks-<env>`** = `roles/run.invoker` on the `tahub-worker` service only. The `tahub-api` row changes from "`run.invoker` on the `tahub-ops` job only" to "**`run.invoker` on the `tahub-ops-refresh` job only**". Fault fixtures (d) gain: an overrides role on the Scheduler account, `run.invoker` for the API on `tahub-ops`, an extra target for the Scheduler account. (b) gains: `gcloud run jobs describe` shows `--mode=hourly` on `tahub-ops` and `--mode=refresh` on `tahub-ops-refresh`. The deployer's `iam.serviceAccountUser` on the two invoker accounts is listed as a non-runtime "deployer" entry.
    - **TC-150 (g):** the API's identity starts **`tahub-ops-refresh`** without overrides (an execution is created); starting it with overrides answers 403; starting **`tahub-ops`** (the hourly job) answers 403; a user change in the app creates exactly one `tahub-ops-refresh` execution and no `tahub-ops` execution. Add: the Scheduler account can start `tahub-ops` without overrides and gets 403 with overrides and on `tahub-ops-refresh` (positive control and boundary). Title: "the API can start only `tahub-ops-refresh`, only without overrides".
    - **TC-140:** the sync after a user change runs in `tahub-ops-refresh` (not the hourly job); assert with the connection counter that a refresh-mode run opens **exactly one** DB connection and makes no Neon API call and sends no usage email; an hourly-mode run outside the 02:00 ICT window opens **no** DB connection; the first hourly run at or after 02:00 ICT opens exactly one, and a second run the same date opens none (`lastRecipientRefreshDate`); when the window run fails, the next hourly run retries it. Overlap case: a refresh and a window run racing on `ops/alert-recipients.json` end with the newer `readAt` stored and the slots matching it.
    - **TC-149 (e):** add `tahub-ops-refresh` to the jobs the worker cannot start.
    - **TC-132:** a job execution with no `--mode` argument exits 2 (a mis-wired trigger fails visibly); the Scheduler jobs' identity is `tahub-scheduler-<env>` (`gcloud scheduler jobs describe … --format='value(httpTarget.oauthToken.serviceAccountEmail,httpTarget.oidcToken.serviceAccountEmail)'`).
