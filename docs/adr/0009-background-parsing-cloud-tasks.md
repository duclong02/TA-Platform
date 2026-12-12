# ADR-0009 Background parsing on scale-to-zero Cloud Run: Cloud Tasks → private worker service

Status: **Accepted** (2026-12-12, Q-046: "Approve all", D-02). Proposed 2026-12-11; round-2 changes (G2-04 item 3, G2-14, Q-052) are marked "Round 2"; round 3 (G2 review 2): the Neon usage read moved to the `tahub-ops` job (R2-04), `pagesRead`/`totalPages` are stored and returned (FE-021 AC4), and the worker's rights are cut to the database and the CV bucket.
Requirements: BE-042 (AC1), BE-032 (AC3: 5-min stuck → FAILED/PARSER_ERROR; AC4: PDF > 20 pages → FAILED/FILE_TOO_LONG), NFR-006 (60 s p95), INT-006 steps 4–6, INT-014, BE-031, BE-043.

## Context
`completeCvUpload` must return quickly, yet the parse must finish with no open browser request, on request-billed, scale-to-zero Cloud Run, where CPU is throttled once a response is sent ([Cloud Run tips](https://docs.cloud.google.com/run/docs/tips/general)). Jobs are idempotent, retried up to 2 times, and anything still `PROCESSING` after 5 minutes becomes `FAILED/PARSER_ERROR`. Neon Free has 100 CU-hours per project per month and suspends the compute until the next billing period when they run out ([Neon Free plan](https://neon.com/docs/introduction/free-plan)), so scheduled work must not wake the database often.

## Options
| # | Option | Latency | Free tier | Verdict |
|---|---|---|---|---|
| A | **Cloud Tasks HTTP task → `tahub-worker` Cloud Run service** (OIDC-authenticated); the worker parses inside the request and returns 2xx when done | Seconds (push) | Cloud Tasks: first 1 M billable operations/month free ([pricing](https://cloud.google.com/tasks/pricing)); worker time comes from the Cloud Run request-based free tier | **Accepted** |
| B | Cloud Run **Job** execution per upload (started by the API via the Run Admin API) | Job start-up adds tens of seconds; 1-minute minimum billing per instance ([Cloud Run pricing](https://cloud.google.com/run/pricing)) | Jobs free tier exists | Slower against the 60 s target; more IAM; better for long batch work (later folder migration, Q-027) |
| C | Postgres-backed queue (pg-boss/graphile-worker) polled by an always-on instance | Seconds | Needs min-instances=1 (instance billing) and keeps Neon awake → exceeds Neon's 100 CU-h | Rejected |
| D | Run the parse in the API after responding | — | CPU throttled after the response | Rejected (documented platform behaviour) |

## Decision (A)
**Queue** `parse-cv` in `asia-southeast1`: `maxAttempts = 3` (first try + 2 retries; Cloud Tasks counts the first attempt, [retry docs](https://docs.cloud.google.com/tasks/docs/configure-retry-task)), `minBackoff 5s`, `maxBackoff 30s`, task `dispatchDeadline = 150s` (HTTP handler timeout default 10 min, max 30 min — [HTTP target tasks](https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks)). Task name = `parse-<parseItemId>-<attemptGeneration>` for de-duplication. Task body = `{ parseItemId }` only (no personal data).

**Round 2 — queue sizing from measurement (G2-14).** Start values: `maxConcurrentDispatches = 3`, worker `max-instances = 3`, worker `concurrency = 1`. They are not final: T-036 measures cold start and per-page parse time, T-073 (TC-068 smoke, 20 uploads incl. a 10-upload burst, and TC-070) measures p95 at M1.3, and the values are then set as `dispatches = ceil(burst size × mean parse seconds / (60 s − p95 dispatch+cold start))`, capped by the Cloud Run free-tier budget (ADR-0011). The measured numbers and the chosen values are written back here by the CTO.

**Worker** `tahub-worker`: same image as the API (ADR-0011), `--no-allow-unauthenticated`, own service account and secret set (database app role + CV bucket only, ADR-0012 round 3); the queue's service account (`tahub-tasks-<env>`, ADR-0012 rights table, review 3) has `roles/run.invoker` on the worker only; `concurrency = 1`, request timeout 180 s. Endpoint `POST /internal/parse-jobs` (operationId `runParseJob`, `x-internal`, `x-roles: [INTERNAL]`, security `googleOidc`). Steps:
1. `UPDATE parse_items SET attempt = attempt+1 WHERE id=$1 AND status='PROCESSING' AND processing_started_at > now() - interval '5 minutes' RETURNING …` — if no row, return 200 (idempotent: already finished, or swept).
2. Run `CvParser.parse()` within a **page-aware time budget** (round 2, G2-14): `budget = min(30 s + 6 s × pages, 110 s)`. Page count is known before OCR (`pdfinfo`; DOC/DOCX after conversion). A PDF over 20 pages ends `FAILED/FILE_TOO_LONG` at once, before rasterising (Q-052, BE-032 AC4). OCR rasterises at **200 dpi** and retries a page at 300 dpi only when its mean confidence is below 60 and the budget allows. When the budget is nearly used, OCR stops and the draft is built from the pages already read (name and contacts are on the first pages of almost every CV); the number of pages read is stored with the result (`parse_items.pages_read`, `total_pages`; returned as `ParseItem.pagesRead` / `totalPages`, round 3) and emitted as a metric; it is a count, not personal data. Settled by the user in Q-056. All writes for the result happen in **one transaction** that also flips the status (`PARSED` + draft, or `FAILED` + reasons). Nothing partial is stored (BE-032 AC3).
3. Failures:
   - a conversion/OCR process killed by its time or memory limit, or a bomb limit (ADR-0011): deterministic, so **no retry**: write `FAILED/FILE_UNREADABLE` and return 200;
   - any other exception: if `X-CloudTasks-TaskRetryCount` ≥ 2 (third attempt), write `FAILED/PARSER_ERROR` and return 200; otherwise return 500 so Cloud Tasks retries. (Headers are informational, never used for auth — the docs warn they are unauthenticated; auth is the OIDC token checked by Cloud Run IAM.)

**5-minute stuck rule** (no polling of Neon on a short timer — ADR-0004):
- *Read-time sweep*: every read of parse items (`getParseItem`, `listParseItems`) first runs `UPDATE parse_items SET status='FAILED', reasons='{PARSER_ERROR}' WHERE status='PROCESSING' AND processing_started_at < now() - interval '5 minutes'` (scoped to the requested id for `getParseItem`). No user ever sees an item stuck past 5 minutes (TC-067).
- The worker's step 1 refuses items older than 5 minutes, so a late retry cannot resurrect a swept item and a late result is ignored.
- *Daily maintenance* (`runMaintenance`, database part) runs the same statement for items nobody looks at, so the stored state is also corrected without anyone reading it.

**Round 2 — maintenance and Neon wake-ups (G2-04 item 3; fixes the contradiction with ADR-0010).** Round 1 said here that the hourly maintenance runs DB statements, while ADR-0010 said the hourly run "does not wake Neon". Both cannot be true. Decision: the hourly Cloud Scheduler call to `runMaintenance` does **R2-only work** (incoming sweep). Round 3 (R2-04): the Neon usage numbers (control-plane API, which does not start the compute), the alerts and the channel sync run in the separate job `tahub-ops` (ADR-0012), so the worker, which runs LibreOffice and Tesseract on untrusted files, holds no Neon API key and no monitoring rights. The **database part runs once a day** in the window `MAINTENANCE_DB_HOUR` (default 02, Asia/Ho_Chi_Minh), the same hour as the daily backup, which wakes Neon anyway (ADR-0012). `scope=full` forces it (tests, manual runs).

CU-hour cost (Neon Free: 100 CU-hours/project/month; compute suspends after 5 min idle; sizes from 0.25 CU — [Neon Free plan](https://neon.com/docs/introduction/free-plan)). Estimate, production at a fixed 0.25 CU:

| Load | Round 1 (DB work hourly) | Round 2 (DB work daily) |
|---|---|---|
| Scheduled wakes outside working hours | ≈ 500/month (14 idle hours × 22 workdays + 24 h × 8 weekend days); each ≥ 5 min active (the scale-to-zero delay) → 500 × 5.1 min × 0.25 CU ≈ **10.6 CU-h** (≈ 21 CU-h if autoscaled to 0.5 CU) | 30 wakes/month at 02:00 shared with the backup: 30 × (≈ 3 min dump + 5 min idle) × 0.25 CU ≈ **1 CU-h** (≤ 2 CU-h at 0.5 CU) |
| TA working use (assumption: compute kept awake 10 h on each of 22 workdays) | 220 h × 0.25 CU = 55 CU-h | same, 55 CU-h |
| Total | ≈ 66 CU-h (66%) | ≈ 56 CU-h (56%), under the 70% alert of Q-047 |

The working-use line is an upper bound for a small team; the real number comes from the Neon API (`compute_time_seconds`, ADR-0012) and is alerted at 70 CU-h. Two consequences: (1) production Neon runs at a fixed 0.25 CU on Free, because 0.5 CU for the same hours would be ≈ 110 CU-h; (2) if TC-104 (p95 < 1 s at 20,000, smoke at M1.2) needs more than 0.25 CU after query/index fixes, the project moves to the Neon paid plan, which the user pre-approved in Q-047.

**Local/CI**: a `TaskQueue` interface with `CloudTasksQueue` and `InlineHttpQueue` (posts to the worker container directly, with the same retry rules), plus a fault-injecting fake that can redeliver, delay and crash (T-062), so integration and E2E tests run without GCP.

## Sequence
```
FE → Worker(edge) → API completeCvUpload ─┬─ INSERT parse_item PROCESSING (tx)
                                          └─ CloudTasks.createTask(parseItemId)  → 202/200 to FE
Cloud Tasks ──OIDC──▶ tahub-worker /internal/parse-jobs
     worker: claim → R2 GET → page count (>20 → FILE_TOO_LONG) → convert/OCR (budget) → rules → tx(write draft|reasons, status) → 200
     limit hit → FILE_UNREADABLE (200, no retry); other error → retry (≤3 attempts) → final: FAILED/PARSER_ERROR
FE polls getParseItem every 3 s ≤ 2 min (read-time sweep applies)
Cloud Scheduler hourly → runMaintenance: R2 sweep; DB part only at 02:00 ICT
Cloud Scheduler hourly → tahub-ops job: Neon API usage, alerts, channel sync (ADR-0012)
```

## Consequences
- p95 budget (60 s): task dispatch (~1 s) + worker cold start (Node + Nest, est. 3–8 s) + conversion/OCR (est. 5–30 s for ≤ 4 pages). Measured early (T-073 at M1.3) and in full (T-055 at M1.6). If p95 misses, options are startup CPU boost on the worker (already on), more dispatches, or min-instances=1 (cost; a user decision).
- If enqueueing fails after the DB insert, the API marks the item `FAILED/PARSER_ERROR` in the same request (no orphan `PROCESSING`).
- Items nobody reads may sit in `PROCESSING` in the database for up to a day before the daily sweep, but no API response ever shows them as `PROCESSING` after 5 minutes, and the worker refuses them.
- Cloud Tasks + Cloud Run IAM add GCP setup steps (service accounts, invoker role) to the infra task.
