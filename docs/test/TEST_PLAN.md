# TA Talent Hub: Test Plan (Milestone 1)

Owner: Agent 4 (test-planner). Status: **DRAFT for G2, round 4** (revision 7, 2026-12-12, task P2-004g, after plan P2-003e and the ADR-0012 review-3 text; revision 6 was task P2-004f, after G2 review round 3 and CTO decision #21; revision 5 was task P2-004e, after plan round 3; revision 4 was task P2-004d, after G2 review round 2; revision 3 was task P2-004c; revision 2 was written the same day for G2 round 2; revision 1 was the round-1 draft of 2026-12-11). Inputs: `docs/requirements/` (G1 passed 2026-12-11), `answers-log.md` (Q-001..Q-058), `docs/plan/CTO-decisions-2026-12-12.md`, `CONTEXT.md`, `docs/plan/IMPLEMENTATION_PLAN.md` (milestones M1.0..M1.6; §0, §12.1 N-01..N-09 and §12.2 of round 2; round 3: §0.0, §12.1 S-01..S-05 and §12.2 items 10-14), `contracts/openapi.yaml` (1.0.0-draft), `docs/harness/WORKFLOW-GRAPH.md` (with `extraOperationIds`, `repeat`, `branch`, `ambient`), `docs/adr/` (0009, 0011, 0012, 0017, round 3), `docs/requirements/flows.yaml`, `G2-review-1.md`, `G2-review-2.md`, `G2-review-3.md`, `docs/research/data-discovery.md` (background only).

Reading guide
- Numbers marked **agreed** come from the requirements (with the source ID). The former proposals P-01..P-17 were **approved by the user in Q-053 (2026-12-12)** and are now normal targets (section 1.3). Nothing in this plan is waiting for approval except the points listed in section 11. Q-054..Q-058 (2026-12-12) are binding and are applied in rev 3 and rev 4 (section 0). Items tagged `Default (CTO)` (CTO decisions of 2026-12-12) are tested as written; the user can change them at the M1.1 demo.
- Tools follow the accepted ADRs (Q-046): the plan's test runners for unit and integration (plan section 2; the exact runner does not change any TC), Playwright for E2E, k6 for load (M1.6: a Node load runner, rev 11), Spectral plus a response validator for the contract, Prisma migrations on a real Postgres 17. The stack is fixed: NestJS backend, static Next.js frontend, Postgres on Neon, Cloudflare R2, Resend, rules + Tesseract parser.
- Items tagged `Default (Agent 1)` in the requirements are tested as written. Where the requirement leaves the expected result open, the TC says so and the question is listed in section 11.2.
- Sub-milestone names are the plan's **M1.0..M1.6** everywhere (G2-01). The test plan no longer has its own names.
- Out of scope for tests in M1 (not built): Google Sheet import, job management, matching, Zalo, LLM parsing, bulk export, audit-log viewer, discard/retry of FAILED items, migration scripts.

## 0. Changes

### Changes in rev 7 (P2-004g: plan P2-003e, ADR-0012 review-3 text, plan 0.00 R3-01 and R3-02, plan 12.2 items 15 and 16). The older subsections below keep their numbers 0.0..0.3

| Finding / plan item | What changed | Where |
|---|---|---|
| R3-01, plan 12.2 item 15 | The lifecycle assertion is now exact. The live configuration of `tahub-<env>-backups` (staging; production read-only at T-059) must have **exactly one rule with an `Expiration`**, prefix `daily/`, `Status: Enabled`, **`Expiration.Days = 45`**. It fails for 38 days or less, for any other value, for a second expiry rule, for an expiry on another prefix, for a disabled or missing rule and for an unreadable configuration. R2's default multipart-abort rule is ignored. The rev 6 wording "Days >= 45, or no expiry rule" is gone. TC-138 (l) and (m), TC-151 (j) and (k) and TC-148 (g) say that scratch-storage and `BACKUP_DATE_OVERRIDE` runs cannot observe lifecycle expiry (hence the live read). TC-138 (k) and TC-151 (rules under test) state that **no TC counts the backstop toward BE-014 AC1 or BE-045 AC4** (the job's own date rule meets them). TC-148 (c) (no runtime token changes bucket settings) is kept | TC-138, TC-151, TC-148, 5.3 item 12 |
| R3-02, plan 12.2 item 16 | "The run-type signal defined in ADR-0012" is replaced by the real design: two job definitions, **`tahub-ops`** (`--mode=hourly`, started only by Scheduler `ops-hourly`; opens the database only for the first run at or after `OPS_DB_HOUR` 02:00 ICT on a date without a successful refresh) and **`tahub-ops-refresh`** (`--mode=refresh`, started only by the API after a user change; one database read, no Neon call, no usage email, no `alert-state.json` write). A missing or unknown mode exits 2. The recipient cache is written with `If-Match` and `readAt`; the newest read wins | TC-150, TC-140, TC-148, TC-132, TC-131, 11.2 #22 |
| Plan 12.2 item 16, TC-148 | Expected-rights file and printed table gain `tahub-ops-refresh` (same account and secret as `tahub-ops`), `tahub-scheduler-<env>` (`run.invoker` on exactly the worker service and the `tahub-ops`, `tahub-backup`, `tahub-restore-test` jobs; no overrides role, no right on `tahub-ops-refresh`) and `tahub-tasks-<env>` (`run.invoker` on the worker service only). The `tahub-api` row is `run.invoker` on **`tahub-ops-refresh` only**. New fault fixtures: an overrides role on the Scheduler account, `run.invoker` for the API on `tahub-ops`, an extra target for the Scheduler account. (b) `gcloud run jobs describe` shows `--mode=hourly` and `--mode=refresh`. The deployer's `iam.serviceAccountUser` on the two invoker accounts is a non-runtime "deployer" entry | TC-148 |
| Plan 12.2 item 16, TC-150 | (g) retitled "the API can start only `tahub-ops-refresh`, only without overrides" (index title too): the API starts the refresh job without overrides, 403 with overrides, 403 on `tahub-ops`; a user change creates exactly one refresh execution and no hourly execution; the Scheduler account starts `tahub-ops` without overrides and gets 403 with overrides and on `tahub-ops-refresh`. (h) now asserts both modes, the exit-2 rule and the one-read, no-Neon, no-email, no-alert-state refresh job | TC-150 |
| Plan 12.2 item 16, TC-140 | The sync runs in `tahub-ops-refresh` and in the daily window run of the hourly job. Connection counter: refresh = exactly one connection, no Neon call, no usage email, `alert-state.json` unchanged; hourly outside the window = none; first run at or after 02:00 ICT = one; second run the same date = none (`lastRecipientRefreshDate`); a failed window run is retried by the next hourly run. **Race case** (refresh and window run on `ops/alert-recipients.json`, both orders, `If-Match` 412, older `readAt` does not overwrite): the newer read is stored and the slots match it. The ">10 Admins" email is sent by the hourly job from the cached count | TC-140 |
| Plan 12.2 item 16, TC-149 (e), TC-132, TC-131 | TC-149 (e): the worker also cannot start `tahub-ops-refresh` (with or without overrides). TC-132: a job execution with no `--mode` exits 2, and all four Scheduler jobs run as `tahub-scheduler-<env>` (`gcloud scheduler jobs describe ... --format=...`). TC-131 points to the two modes | TC-149, TC-132, TC-131 |
| 11.2 #22 | **Closed**: no signal exists; the mode is fixed by the job definition (ADR-0012 "how `tahub-ops` knows its mode"). Section 5.3 item 12 states the exact lifecycle value and the API-to-refresh-only boundary | 11.2, 5.3 |

Rev 10 (2026-12-22, CTO, redone after the workspace loss): edges INT-007.2b→INT-007.1, INT-007.4v→INT-007.1, INT-008.3v→INT-008.1 added; INT-007.2→INT-007.2b moved to INT-007.3→INT-007.2b (the preview call always comes between); INT-008.2 also calls getParseItem (contract x-flow-steps metadata, version 1.0.2). Covered by TC-087, TC-088, TC-090. Totals: 151 TCs, 213 units, 57 steps, 31 branch edges.

Rev 9 (2026-12-18, CTO): 2 branch edges added (INT-006.6→INT-006.5p and INT-006.6→INT-006.5f: the browser sees the outcome only by polling), covered by TC-082; TC-141 pages-read derived from the budget rule (test planner). Totals: 151 TCs, 210 units, 57 steps, 28 branch edges.

Rev 10 (2026-12-27, test planner; G3M M1.5 follow-up R1-07 and CTO decisions #41, #43, #45-#52): TC-138 (b) boundary is "over 90%" (BE-045) and (h) follows ADR-0012 step 4; TC-040/TC-041 follow #41; TC-136 follows #43, #45, #47, #49 and quotes the FE-020 AC7 banner; TC-114 and TC-131 wording; "Automated in" filled for TC-040, TC-136, TC-138 and TC-151, with what is missing; alert coverage table in 8.15; M1.5 staging exit items in 5.2.1 (#51, #52). TC-138 (i), TC-151 (f) next night and (g) no second alert added to backup.test.ts. No TC added or removed.

Rev 11 (2026-12-27, test planner; M1.6 local part of T-056 and T-055): security specs under tests/e2e/specs/security/ (tag `@security`) and performance scripts under tests/e2e/src/perf/ replace the planned `tests/security/` and `tests/perf/` paths; TC-104 uses a Node load runner instead of k6; "Automated in" filled for TC-049, TC-051, TC-068, TC-070, TC-072, TC-073, TC-102, TC-104, TC-106..TC-108, TC-110, TC-111, TC-113, TC-121, TC-127. Local numbers (docs/test/perf/) are never the release gate. No TC added or removed.

Rev 8 (2026-12-15, CTO): 4 branch edges added to flows.yaml from E2E evidence (INT-001.2→INT-001.1 request another link; INT-004.5→INT-004.3 save the new owner; INT-004.3x→INT-004.2 reload; INT-004.2→INT-004.1 back to the list), covered by TC-015, TC-037 and TC-126; TC-109 reworded (decision #23). Totals: 151 TCs, 208 units, 57 steps, 26 branch edges.

Counts after rev 7 (script, section 9): **151 TCs** (unchanged: no new TC; P0 97, P1 52, P2 2); **204 requirement units**, every one with at least one TC; 57 flow steps and 22 branch edges traced; 0 unknown IDs in `Covers:`; every TC ID named in `IMPLEMENTATION_PLAN.md` (TC-001..TC-151, 151 distinct IDs) exists; the test case index and the headings agree (151 = 151). Extended in place: TC-131, TC-132, TC-138, TC-140, TC-148, TC-149, TC-150, TC-151. Open points: 11.2 #22 closed; no new open point.

### Changes in rev 6 (P2-004f: G2 review round 3 findings R3-01, R3-02, R3-04; CTO decision #21). The older subsections below keep their numbers 0.0..0.3

| Finding / decision | What changed | Where |
|---|---|---|
| R3-01 (MAJOR) | The skipped-stretch cases ran on scratch storage, where no storage lifecycle exists, so they could not see an R2 rule that expires `daily/` before the kept dumps are rotated. New **real-configuration assertion** in TC-138 (l) and TC-151 (j): read the lifecycle configuration of the **live staging backups bucket** `tahub-stg-backups` (`aws s3api get-bucket-lifecycle-configuration` against the R2 endpoint; never scratch or fake storage) and assert that any expiry rule that applies to `daily/` (a `daily/` prefix rule or a whole-bucket rule) has `Days` >= 45, or that no expiry rule applies to `daily/`. The 45 days (Neon period of at most 31 days + 7 kept dumps + margin) is the value of G2 finding R3-01, and it is the minimum this test accepts. New **case** in TC-138 (m) and TC-151 (k): 10 or more consecutive `skipped_quota` nights (12 here) still leave exactly the 7 kept dumps, the same objects, none deleted by the job and none expired by the bucket; on staging with `BACKUP_DATE_OVERRIDE` against the real bucket, the `x-amz-expiration` header of every kept dump (`head-object`), when present, is dated at least 45 days after its upload. TC-148 (f) repeats the lifecycle read on staging and, read-only, on production (go-live), so the value cannot drift later | TC-138, TC-151, TC-148, 5.3 item 12 |
| R3-02 (MINOR) | TC-148 now covers the **Cloud Scheduler and Cloud Tasks invoker service accounts**: they are in the expected-rights file; each holds only the right to call its own targets (Scheduler: the `maintenance` endpoint, `ops-hourly`, the backup and restore-test jobs; Tasks: the `parse-cv` target), no secret, no R2 token, no database role, no right on another job; a fault fixture adds an extra role to each account. TC-150 (h) and TC-140 assert **both branches of the run-type signal defined in ADR-0012**: a Scheduler-started hourly run of `tahub-ops` opens **zero database connections** (pool connection counter; T-070 Done-when) and an API-started run (user change, no overrides) **refreshes the recipient cache from the database** (one read as `tahub_ops_ro`, cache rewritten from the active Admin set). The tests check the observable result (connections and cache), not the form of the signal, so they stay valid whichever signal the ADR picks. TC-131 states that the call is made by the scheduler identity only, as before, and points to TC-150 (h) for the ops job | TC-148 (f)-(g), TC-150 (h), TC-140, TC-131, 11.2 #22 |
| R3-04 (MINOR), CTO decision #21 | 11.2 #21 **closed**: a dump that is **7 days old or older** is deleted and there are never more than 7 dumps (strict reading); ADR-0012 must match (Agent 3). TC-151's title and "Rules under test" now say "7 days old or older"; the clause "this boundary differs from the ADR wording and is open point 11.2 #21" is gone; what (c) asserts is unchanged. The count text of rev 5 now reads TC-001..TC-151 (it said TC-146). The FE banner wording in ADR-0012 is Agent 3's to fix; TC-145 keeps FE-020 AC7's wording | TC-151, 11.2 #21 |
| R3-03 (MINOR) | No test-plan change (it is a contract change: `ParseItemSummary.required`). TC-141 and TC-146 already assert both fields on `ParseItemSummary` and will fail until the contract lists them as required, which is the intended result | TC-141, TC-146 |

Counts after rev 6 (script, section 9): **151 TCs** (unchanged: no new TC; P0 97, P1 52, P2 2); **204 requirement units**, every one with at least one TC; 57 flow steps and 22 branch edges traced; 0 unknown IDs in `Covers:`; every TC ID named in `IMPLEMENTATION_PLAN.md` (TC-001..TC-151) exists. Extended in place: TC-131, TC-138, TC-140, TC-148, TC-150, TC-151. Open points: 11.2 #21 closed; #22 (name of the run-type signal) new, a wording point for ADR-0012 only.

### 0.0 Changes in rev 5 (P2-004e: plan round 3, plan 12.1 S-01..S-05 and 12.2 items 10-14, CTO decisions #19 and #20)

| Source | Change | Where |
|---|---|---|
| Plan S-01, R2-04 (d) | New TC: every child of `spawnIsolated()` (`soffice`, `pdfinfo`, `pdftoppm`, `tesseract`, `vipsheader`/`heif-info`, `vips`, the combine child) gets exactly the allow-listed environment keys of ADR-0011; no canary secret appears in a child's environment, command line, `/proc` entries or descriptors, nor in the parent's own environment; the network-less and separate-uid layers are asserted where the T-036 spike adopted them | TC-147 (new), 5.2 (M1.3), 6.2 |
| Plan S-02, R2-04 (a) | New TC: `pnpm iam:check` and `gcloud` show each runtime's service account, its one secret (mounted as a file, one active version, key names as in the table, no Neon key outside `ops`, no migration URL) and its R2 token scopes equal to the ADR-0012 round-3 table; the checker is shown to fail on each injected fault; database roles `tahub_app`, `tahub_ops_ro`, `tahub_backup` checked from the migration | TC-148 (new), 5.2 (M1.0, re-run M1.5), 5.3 item 12 |
| Plan S-03, R2-04 (b, c) | New TC: acting as the worker, there is no Neon credential, Cloud Monitoring and Billing Budgets calls answer 403, nothing is readable or writable in the backups and ops buckets, no job can be started, and `tahub_app` cannot run DDL; each probe has a positive control | TC-149 (new), 5.2 (M1.0) |
| Plan S-04, R2-04 (c) | New TC: `tahub-ops` reads the Neon project, edits channel slots and writes the ops bucket, but cannot edit alert policies, the budget or billing, cannot touch the CV or backups buckets, and its database role cannot write; the API starts the job without overrides and cannot start it with overrides (the Neon key's no-delete limit is checked on a disposable project only) | TC-150 (new), 5.2 (M1.5) |
| Plan S-05, BE-045 AC4 (new AC), CTO decision #19 | New TC for the retention side of Q-058: after a successful forced dump every dump older than 7 days is deleted (the long skipped stretch, the continuing-deletion case, failures, `skipped_quota` above 100%, a crash before cleanup, ICT date arithmetic); a failed forced dump deletes nothing and alerts every active Admin. **TC-138 (k) is now a hard assertion** (seven old dumps deleted, one remains, no canary, no deletion on later skipped nights) and (j) asserts an identical storage listing after a failed forced dump. TC-042, TC-098 and TC-137 point to TC-151. Open point 11.2 #19 closed; a boundary question is raised as #21 | TC-151 (new), TC-138, TC-137, TC-042, TC-098, 11.2 |
| Plan 12.2 #10 | TC-140: the sync (now in the `tahub-ops` job) sets the emails of the fixed slots `tahub-admin-01…10` and disables unused ones; "channels of A2 and A3 are deleted" becomes "their slots are re-pointed or disabled"; the set of enabled slots equals the active Admin set; no channel is created or deleted and no policy or budget call is made; the budget still reaches at most 5 slots; more than 10 Admins emails a request for more slots | TC-140 |
| Plan 12.2 #11 | TC-136 and TC-124: the alert and outage emails are sent by the `tahub-ops` job from the cache in the ops bucket `tahub-<env>-ops` (no longer the backups bucket, no longer the worker); the hourly run opens no database connection; no Cloud Monitoring policy sends the outage signal to the Admin channels, so there is exactly one email; TC-124 adds the 90% level and the 80% storage email | TC-136, TC-124 |
| Plan 12.2 #12 | TC-135 (d): a bad merge target is **400 `VALIDATION_FAILED`** with `details.fields[0].path = duplicateDecision.mergeIntoTalentId` and `rule` **`merge_target_missing`** (no target) or **`merge_target_not_a_match`** (unknown ID, or not among the matches), on `createTalent`, `approveParseItem` and `resolveParseItemManually`; a stale `acknowledgedMatchIds` stays 409 | TC-135, TC-096 |
| Plan 12.2 #13 | TC-131: `runMaintenance` sends no alert and makes no Neon, Cloud Monitoring, ops-bucket or backups-bucket call; its 200 body has exactly `databasePartRan`, `incomingDeleted`, `staleParseItemsFailed`, `sessionsPurged`, `storageDeletesRetried` (no `alertsSent`); `scope=storage` never opens a connection. The "Neon usage each hour" assertions moved to TC-124 | TC-131 |
| Plan 12.2 #14 | TC-145 (e): `Retry-After` is required with value 60 on every 503, so a 503 without it is a contract violation; the case is fault injection that proves the frontend still waits 60 s, and (f) likewise. TC-096 now fails any 503 definition without the header | TC-145, TC-096 |
| Plan 12.2 #2 (TC-144 message note), contract round 3 | TC-144 and TC-123 use the contract's exact field names: `details.photoIndex` (0-based index into `files[]`) **and** `details.megapixels` on `IMAGE_TOO_LARGE`, `details.photoIndex` only on `UPLOAD_UNREADABLE`; the contract's own VI/EN texts, which already carry the normal-camera-mode advice, are quoted | TC-144, TC-123 |
| CTO decision #20, FE-020 AC4, FE-021 AC4 | A 503 while polling `getParseItem` does not stop polling and does not pause the 2-minute limit (new assertions in TC-084; TC-145 points to them). For one page the notice is "Only page 1 was read; check the rest by hand"; the general wording uses the en dash of the requirement ("Only pages 1–N were read; check the rest by hand"). TC-146 (c) now expects `pagesRead = totalPages` (equal, not null) as the contract says, and (f) both null; TC-141 asserts both fields on `ParseItem` **and** `ParseItemSummary`. Open point 11.2 #20 closed | TC-084, TC-146, TC-141, TC-145, 11.2 |
| Plan T-010 (4 Scheduler jobs per environment) | TC-132, section 4, 5.3 item 6 and 6.2 name four staging jobs (`maintenance-hourly`, `ops-hourly`, `backup-daily`, `restore-test-monthly`) | TC-132, 4, 5.3, 6.2 |
| `interactions.md` INT-014 text, `flows.yaml` | INT-014.1 now reads "Hourly: incoming cleanup; daily: stuck-item sweep" and says the usage alerts are the ops job's. The matrix text follows `flows.yaml`. TC-124, TC-137, TC-138 and TC-140 stay linked to INT-014.1 as the same scheduled-maintenance family (the ops and backup jobs share the Scheduler proof of TC-132); TC-131 is the step's own TC | 9, 10.1 |
| Plan 12.1 | All of S-01..S-05 and the earlier N-01..N-09 are now mapped (11.3 lists the hooks the new probes need) | 11.3, 11.4 |

Counts after rev 5 (script, section 9): **151 TCs** (146 in rev 4, plus TC-147..TC-151 in 8.15; P0 97, P1 52, P2 2); **204 requirement units** (rev 4: 203; the new unit is BE-045 AC4: 15 BR, 9 NFR, 101 BE/FE criteria or statements, 57 flow steps, 22 branch edges), every one with at least one TC; 0 unknown IDs in `Covers:`; every TC ID named in `IMPLEMENTATION_PLAN.md` (TC-001..TC-151; the rev-5 text said TC-146, corrected in rev 6) exists. TC-042, TC-047, TC-084, TC-096, TC-098, TC-123, TC-124, TC-131, TC-132, TC-135, TC-136, TC-137, TC-138, TC-140, TC-141, TC-144, TC-145 and TC-146 are extended or corrected in place. Open points: 11.2 #19 and #20 closed, #21 (7-day boundary of BE-045 AC4) new in rev 5, closed in rev 6.

### 0.1 Changes in rev 4 (P2-004d: G2 review round 2, CTO decisions of 2026-12-12, Q-058)

| Source | Change | Where |
|---|---|---|
| R2-02, FE-020 AC7 (Default (CTO)) | New TC: a 503 shows the upload-page banner "Service temporarily unavailable, please try again in a minute", the frontend retries **once** after `Retry-After` (60 s), and if that also fails shows the error with a **"Try again"** button. TC-139 and TC-136 now name the 60 s `Retry-After` and point to it. Open point 11.2 #17 closed | TC-145 (new), TC-139, TC-136, 11.2 |
| R2-02, FE-021 AC4 (Default (CTO)) | New TC: when OCR read only part of a long scan, the review screen says "Only pages 1-N were read; check the rest by hand", with N taken from `ParseItem.pagesRead` (and `totalPages`); no notice when all pages were read or the fields are null. TC-141 now asserts the two fields in the API response. Open point 11.2 #16 closed | TC-146 (new), TC-141, 11.2 |
| R2-02, R2-10, FE-020 AC6 (Default (CTO)) | TC-144 extended: the other thumbnails stay on screen; the pixel size is checked **before upload** where the browser can read it (no request is sent); when it cannot, the server's 400 `IMAGE_TOO_LARGE` carries `details.photoIndex` and the frontend marks that thumbnail; the contract's `message_vi`/`message_en` already contain the camera-mode advice (the rev 3 note that they did not is removed). Open point 11.2 #15 closed | TC-144, 11.2 |
| R2-02, BE-035 AC1 (Default (CTO)) | TC-135 (d): a merge target that is missing, does not exist or is not among the matches is **400 `VALIDATION_FAILED`** (`details.fields` names `mergeIntoTalentId`); a stale or incomplete `acknowledgedMatchIds` stays 409 `DUPLICATE_DECISION_REQUIRED`. Open point 11.2 #18 closed | TC-135, 11.2 |
| CTO decision #12 | Ambient calls outside any `flowStep` window are **not** forgiven; they stay "unattributed". This is what 10.1 rule 3 already says; open point 11.2 #12 closed | 10.1, 11.2 |
| Q-058, BE-045 AC3 (new AC), R2-03 | After a permanent deletion the next night's dump always runs unless it would exceed 100% of the Neon egress limit; at a projected 101% it is skipped and Admins are alerted. TC-138 gets the combined cases (deletion plus 90%..100%, deletion plus above 100%, the exception is used once per deletion, a failed forced dump); TC-137 (b) and TC-042 point to them. A residual gap (older dumps kept during a long skipped stretch) is listed as open point 11.2 #19 | TC-137, TC-138, TC-042, 11.2 |
| R2-01 | `INT-010.1` (`listPositions`) is now `ambient: true`. TC-134 is extended: the position picker loading inside INT-004.2, INT-005.1, INT-007.2 and INT-008.2 does not make those steps DEVIATED, an unrelated extra call (and a prefetch of the owner picker's `listUsers`) still does; TC-118 gets the matching fixtures, TC-119 and 10.1 name the third ambient step; TC-045 observes `listPositions` in its own window only | TC-134, TC-118, TC-119, TC-045, 10.1 |
| R2-05 | The Q-056 references in 0.2 and in 11.2 #5 pointed at TC-140 (alert channel sync); they now point to **TC-141 and TC-142**. 5.2 lists TC-145 (M1.3) and TC-146 (M1.4). `answers-log` range is Q-001..Q-058 | 0.2, 5.2, 11.2 |
| R2-06 | The plan no longer uses the old half-gigabyte database figure: TC-046 proves "no limit is a constant" with a second configured limit of 2 GB (Neon Free is 1 GB, R-004, Q-053) | TC-046 |
| R2-04 (not done here) | The child-environment (no secrets) and per-service IAM TCs depend on the secret split that Agent 3 is still deciding (ADR-0011/0012, plan T-014/T-054); they are not part of this task and are reported as open for the next revision | report |

Counts after rev 4 (script, section 9): **146 TCs** (144 in rev 3, plus TC-145 and TC-146 in 8.14; P0 92, P1 52, P2 2); **203 requirement units** (rev 3: 200; the three new units are FE-020 AC7, FE-021 AC4 and BE-045 AC3), every one with at least one TC; 57 flow steps and 22 branch edges, all traced; 0 unknown IDs in `Covers:`. TC-145 and TC-146 are new (8.14); TC-042, TC-045, TC-046, TC-118, TC-119, TC-134, TC-135, TC-136, TC-137, TC-138, TC-139, TC-141 and TC-144 are extended or corrected in place.

### 0.2 Changes in rev 3 (P2-004c: plan round 2, contract 1.0.0-draft, Q-054..Q-057)

| Source | Change | Where |
|---|---|---|
| Plan 12.2 #1 | Staging has its own Cloud Scheduler jobs (maintenance hourly, backup daily 02:00 ICT, restore test monthly). TC-099, TC-132, 5.3 item 6, 6.2 and the staging row of section 4 no longer say "CI triggers staging" or "Scheduler exists only in production"; TC-132 observes the Scheduler firing in staging (M1.3, M1.5) and again in production before go-live | 4, 5.3, 6.2, TC-099, TC-132 |
| Plan 12.2 #2, Q-055 | Photo cap stays **40 MP** (user chose "Keep 40 MP"). On the **API path** an over-cap photo is refused at `completeCvUpload` with **400 `IMAGE_TOO_LARGE`**, an undecodable photo or a killed combine child with **400 `UPLOAD_UNREADABLE`**; incoming parts deleted, no CV file, no parse item. Only the worker path (PDF/DOCX pages) ends `FAILED` / `FILE_UNREADABLE`. TC-073 and TC-123 corrected; new E2E for FE-020 AC6 | TC-073, TC-123, TC-144 |
| Plan 12.2 #3, Q-056 | A time or memory limit hit in conversion/OCR/bomb limit ends `FILE_UNREADABLE`, never retried; OCR that runs out of its time budget drafts from the pages read (not a failure). Open point 11.2 #5 is closed | TC-141, TC-142, TC-073, TC-123, 11.2 |
| Plan 12.2 #4 | `FILE_TOO_LONG` added to `failedByReason` in the real-CV aggregate schema | 7.6 |
| Plan 12.2 #5 | TC-106 states the exact `PUBLIC` set (`requestSignInLink`, `confirmSignInLink`, `getHealth`), checks the two `INTERNAL` operations as "403 without a Google OIDC token" outside the browser matrix, and has `listUsers` as readable by both roles | TC-106 |
| Plan 12.2 #6 | TC-050, TC-055, TC-085 expect the specific codes `UPLOAD_TOO_LARGE`, `UPLOAD_TYPE_NOT_ALLOWED`, `TOO_MANY_PAGES` at `createCvUpload` and `IMAGE_TOO_LARGE` / `UPLOAD_UNREADABLE` (and the completion-time type and size codes) at `completeCvUpload` | TC-050, TC-055, TC-085 |
| Plan 12.2 #7 | TC-035, TC-036, TC-126 use `POST /api/v1/talents/search` with body `{q, reviewStatus, page, pageSize}`; no `GET /talents` | TC-035, TC-036, TC-126 |
| Plan 12.2 #8 | Test-hook tasks now exist (clock and config T-061, parsers and fault queue T-062, synthdata T-063, graph T-004, CI T-009); 11.3 names them | 11.3 |
| Plan 12.2 #9, spec update | `ambient: true` (INT-010.0, INT-012.1 in `flows.yaml`) and `repeat: true` (INT-006.6) are in the spec and the flows; generator spec extended: an ambient step's operations are never "extra" in another step | 10.1, TC-118, TC-119, TC-129, TC-134, 11.2 |
| N-01 | Database outage / Neon suspension end to end (503 `SERVICE_UNAVAILABLE`, `DATABASE_QUOTA`, banner, one alert from the R2 cache, recovery) | TC-136 (new) |
| N-02, Q-057 | Backup egress controls: unchanged day copies, a deletion forces a real dump, projected egress above 90% skips the dump with an urgent alert | TC-137, TC-138 (new); TC-098 extended |
| N-03 | Maintenance outside the daily window opens no database connection | TC-131 extended |
| N-04 | Combine slot busy: 503 after 20 s, parts kept, one FE retry | TC-139 (new) |
| N-05 | Neon API egress and CU-hours agree with the console within 5% over a week | TC-047 extended |
| N-06 | Alert channels follow the active Admin set after a daily sync | TC-140 (new) |
| N-07, Q-056 | Page-aware parse time budget: OCR stops at the budget and drafts; limit hit ends `FILE_UNREADABLE`, no retry | TC-141, TC-142 (new) |
| N-08 | Test hooks refuse to start in staging/production; no `/__test/*` routes in a production build | TC-143 (new) |
| N-09 | `getHealth`: anonymous, `{status, version}` only, no database connection, direct `run.app` 403. TC-130 had expected a `degraded` status with the database down, which contradicts the contract; corrected | TC-130, TC-121 |
| Q-054 (D-12) | A draft or manual create matching several talents merges into **the one talent TA picks**; the other matches stay separate | TC-135 (new); TC-080, TC-087 extended |
| BE-044 AC2, AC3 (new ACs) | TC-124 and TC-125 now cover `BE-044/AC2` and `BE-044/AC3`; open point 11.2 #13 closed | TC-124, TC-125 |
| FE-020 AC6 (Q-055) | New AC: a photo over 40 MP is refused with a message asking TA to use the camera's normal photo mode | TC-144 (new) |
| Contract 1.0.0-draft | 30 operations (19 `[ADMIN, RECRUITER]`, 6 `[ADMIN]`, 3 `PUBLIC`, 2 `INTERNAL`); `getHealth` makes no database call | TC-106, TC-130 |

Counts after rev 3 (script, section 9): **144 TCs** (134 in rev 2, plus TC-135..TC-144 in 8.13; TC-047, TC-080, TC-087, TC-098, TC-118, TC-119, TC-130, TC-131 and others extended or corrected in place; P0 92, P1 50, P2 2); **200 requirement units** (rev 2: 197; the three new units are BE-044 AC2, BE-044 AC3 and FE-020 AC6), every one with at least one TC; 57 flow steps and 22 branch edges, all traced.

### 0.3 Changes in rev 2 (G2 review 1)

| Source | Change | Where |
|---|---|---|
| G2-01 | Sub-milestones M1-a..d dropped; M1.0..M1.6 used; exit table rewritten once, here; risk smokes TC-019 (sign-in), TC-104/TC-102, TC-068/TC-070, TC-063 moved to the earliest slice that delivers the code | 5.2, 8, 9 |
| G2-02 | New flow steps INT-004.4, INT-004.5, INT-010.0 (with `extraOperationIds`), INT-012.1/.1x, INT-013.1, INT-014.1 each have TCs; generator spec supports `extraOperationIds` and `repeat: true` | TC-129..134, 10.1 |
| G2-03 | Contract self-test for error examples is asserted by TC-096 | TC-096 |
| G2-05 | Search text moves into a POST body; TC-113 extended to the staging platform logs | TC-126, TC-113 |
| G2-06, Q-050 | Photos are combined in the API; identity is the SHA-256 of the combined PDF; pixel bomb must not take the API down | TC-053, TC-073, TC-123, TC-128 |
| G2-08 | PRs run unit, integration, contract and `@smoke` E2E only; full E2E nightly and on main | 4, 6.2 |
| G2-09, Q-051 | Every operation has `x-roles`; Recruiters read the full user list; proxy-secret bypass TC | TC-106, TC-127, TC-121 |
| G2-10 | Scheduler firing is observed in production before go-live (rev 2 wrote that the jobs exist only there; **superseded in rev 3**: staging has its own jobs, see 0.2) | TC-099, TC-132, 5.3 |
| G2-13, Q-053 | Neon free storage is 1 GB and limits are configuration | TC-046, TC-102, P-04 |
| G2-15, Q-052, Q-053 | PDF page cap and DOCX/image bomb boundaries tested | TC-122, TC-123 |
| G2-16 | One path and one format for the real-CV benchmark | 7.6 |
| G2-18 | Names aligned (`deactivated`, `ADMIN_BOOTSTRAP_EMAIL`, `X-Client-IP`, tools) | TC-004, TC-005, TC-011, 3 |
| Q-047/048/049 | Neon usage alerts at 70%, budget alert US$5, alerts to every active Admin | TC-124, TC-125 |
| Q-053 | P-01..P-17 approved; no duplicate check on edit; approval defaults (position and channel optional, status `New`) | 1.3, TC-031, TC-077 |

## 1. Objectives and targets

### 1.1 What "good enough to ship M1" means
1. Every acceptance criterion, interaction step and branch in the G1 requirements is proven by at least one passing test (section 9; the workflow graph shows it as VERIFIED).
2. The agreed numbers in 1.2 are met, measured as described, not estimated.
3. Personal data cannot leak: no real data in the repository or CI, no personal data in logs, CV files private, deletion complete (including backups after 7 days).
4. A TA user on an iPhone or Android phone can sign in, upload and photograph a CV on the free hosting addresses.

### 1.2 Agreed targets (from the requirements)

| # | Target | Value | Source | Measured by |
|---|---|---|---|---|
| T-01 | List/search response, p95, at 20,000 talents, measured at the API | < 1 s | NFR-006, BE-013 AC3 (Q-033) | TC-104 |
| T-02 | Parse result ready after upload, 95% of files (p95), service scaled to zero | <= 60 s | NFR-006, BE-032, BE-042 AC1 (Q-033) | TC-068, TC-070 |
| T-03 | Daily database backup, kept 7 days | exactly 7 dumps after 8 days | NFR-006, BE-045 AC1 | TC-098 |
| T-04 | Monthly restore into a scratch database succeeds and is logged | pass | BE-045 AC2 | TC-099 |
| T-05 | Maximum upload per file (per photo) | 10 MB | NFR-006, BE-030 AC3 | TC-050 |
| T-06 | Real-CV benchmark, 300 CVs: phone or email found / name + contact found / FAILED | >= 95% / >= 85% / <= 12% | BE-031 AC1 (thresholds Default (Agent 1); baselines Q-030) | TC-063 |
| T-07 | Photo benchmark, 20 phone photos of printed synthetic CVs: phone or email found | >= 80% (16 of 20) | BE-031 AC2 (Default (Agent 1)) | TC-062 |
| T-08 | Capacity | 10,000 talents at start, 20,000 later, no redesign | NFR-004 | TC-102, TC-104 |
| T-09 | Sign-in link valid 1 hour, single use; session to 23:59 Asia/Ho_Chi_Minh or 12 h | exact boundaries | BE-002 (Q-032) | TC-009, TC-010 |
| T-10 | Link requests: 5 per email per hour, 20 per IP per hour | exact | BE-002 AC5 (Default (Agent 1)) | TC-011 |
| T-11 | A stuck parse becomes FAILED/`PARSER_ERROR` after 5 min; jobs retried up to 2 times | exact | BE-032 AC3, BE-042 (Default (Agent 1)) | TC-067, TC-069 |
| T-12 | Usage indicator warns at 80% | exact | BE-044 AC1 | TC-046 |
| T-13 | Polling every 3 s, message after 2 min | exact | FE-020 AC4 | TC-084 |
| T-14 | Multi-photo capture limited to 10 pages; incoming objects removed after 24 h (cleanup runs hourly, so gone within 25 h; D-03, confirmed in Q-053) | exact | BE-030 (Default (Agent 1)), Q-053 | TC-052, TC-053 |
| T-15 | Neon Free usage alerts: an email when monthly egress or CU-hours reach 70% of the limit | 70% | Q-047 | TC-124 |
| T-16 | Google Cloud spending alert at US$5 per month | US$5 | Q-048 | TC-125 |
| T-17 | System alerts go to every active Admin | all active Admins | Q-049 | TC-124 |
| T-18 | PDF longer than 20 pages ends `FAILED` / `FILE_TOO_LONG` | 21 pages fails, 20 passes | Q-052, BE-032 AC4 | TC-122 |
| T-19 | Storage limits are configuration, not constants (Neon Free today: 1 GB; file storage 10 GB) | configured value | Q-053 | TC-046, TC-102 |
| T-20 | Recruiters read the full user list (names, emails, roles); only Admins change it | exact | Q-051, BE-001 AC5 | TC-127, TC-106 |
| T-21 | A photo capture is combined into one PDF in the API; its identity is the SHA-256 of that PDF | exact | Q-050 | TC-053, TC-128 |
| T-22 | Editing a phone or email runs no duplicate check; approval defaults: position and channel optional, status `New` | exact | Q-053 (D-22, D-19) | TC-031, TC-077 |

### 1.3 Quality gates P-01..P-17 (approved by the user in Q-053, 2026-12-12)

These were proposals in revision 1. The user approved them all ("Approve all", Q-053), so they are normal targets with the same standing as T-01..T-22. The IDs are kept so that earlier references still work. Note from Q-053: the question text said "name + contact <= 85%" by mistake; the approved rule is BE-031 AC1 as written (name + contact found at least 85%).

| # | Gate | Value | Used in |
|---|---|---|---|
| P-01 | Synthetic parser benchmark as a CI regression gate: same three thresholds as T-06 on a labelled synthetic set of 500 CVs; no metric drops more than 1 percentage point against the committed baseline | APPROVED (Q-053) | TC-060 |
| P-02 | Parse-latency test: 100 uploads, mix 80% text PDF / 5% DOC-DOCX / 15% photos and scans, start point = response of `completeCvUpload`; burst of 10 uploads reported separately (G2-14) | APPROVED (Q-053) | TC-068 |
| P-03 | Load profile: 10 virtual users, 5 min after 1 min warm-up, query mix as in TC-104; cold start reported, not gated | APPROVED (Q-053) | TC-104 |
| P-04 | Database size at 20,000 synthetic talents <= 80% of the **configured** database limit (Neon Free is 1 GB today; the value is read from configuration, never hard-coded; Q-053) | APPROVED (Q-053) | TC-102 |
| P-05 | Coverage: backend domain rules (normalisers, duplicate matching, status and consent rules, session/link rules): >= 80% line and >= 70% branch. Not a gate for UI code or generated code | APPROVED (Q-053) | all unit/integration |
| P-06 | Web vitals on a mid-range mobile profile: LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1 | APPROVED (Q-053) | TC-116 |
| P-07 | Accessibility: no critical or serious axe-core violations; touch targets >= 44 px on mobile | APPROVED (Q-053) | TC-117, TC-083 |
| P-08 | No known High/Critical dependency or image vulnerability without a recorded exception | APPROVED (Q-053) | TC-112 |
| P-09 | Signed download link lifetime <= 5 minutes | APPROVED (Q-053) | TC-049, TC-108 |
| P-10 | Anti-enumeration: median response time of known vs unknown email within 100 ms | APPROVED (Q-053) | TC-008 |
| P-11 | Usage numbers within 5% of the provider consoles | APPROVED (Q-053) | TC-047 |
| P-12 | Backend-to-database round trip median < 10 ms (same region) | APPROVED (Q-053) | TC-101 |
| P-13 | "Readable word" for the OCR rule of BE-032 = token with >= 2 letters | APPROVED (Q-053) | TC-066 |
| P-14 | Emails in logs masked (`a***@x.com`) | APPROVED (Q-053) | TC-113 |
| P-15 | Release: zero open S1/S2 defects; at most 10 open S3, each with an owner | APPROVED (Q-053) | section 5 |
| P-16 | Real-CV benchmark: "found" is judged without ground truth by validity rules (section 7.6); sample B (the 300 CVs of BE-031 AC1) is the acceptance sample and nobody tunes against it | APPROVED (Q-053) | TC-063 |
| P-17 | E2E retries: at most 1 automatic retry; a test that needed it is logged as flaky and fixed or quarantined with an owner before the milestone exits | APPROVED (Q-053) | section 6 |

All P-numbers are measured as stated in the TC that uses them. A waiver needs the user's written decision.

## 2. Scope

| Area | In scope (M1) | Requirement IDs |
|---|---|---|
| Users, sign-in, roles | invite, magic link, session, rate limits, role enforcement, sign-out | BR-001, BR-002, BR-004, BE-001..003, FE-002, FE-003, INT-001..003 |
| Language | VI/EN switch, saved on account | BR-005, FE-001, INT-011.1 |
| Talents | model, normalisation, CRUD, history, owner, concurrency, list/search, permanent deletion | BR-003, BR-010, BR-012, BR-015, BE-010..014, FE-010..012, INT-004, 005, 009 |
| Positions, lists, settings | catalogue, status/channel lists, usage indicator | BR-011, BE-020, BE-044, FE-030, FE-040, INT-010, INT-011.2 |
| CV pipeline | upload, multi-photo, hardening, parse, statuses, approval, duplicates, manual resolution | BR-006..009, BR-013, BR-014, BE-030..035, BE-042, BE-043, FE-020..022, INT-006..008 |
| Platform | audit log, API contract, backup and restore | BE-040, BE-041, BE-045 |
| Non-functional | separation, stack, hosting, capacity, personal data, performance, static frontend, mobile, region | NFR-001..009 |
| Risks with a test consequence | R-002 (kept files: tested as "no discard exists"), R-004 (size at 20k), R-005 (sign-in domain, go-live gate TC-013) | |

Out of scope for M1 tests: everything listed under "Not in M1" and "Later milestones" in REQUIREMENTS §1; R-001 (migrated data), R-003 (who owns the transfer assessment: a document check by the CTO before go-live, not a test). Personal-data legal questions are not tested by code.

## 3. Test levels and tools

Tools are the ones fixed in plan section 2 and the accepted ADRs. Test code is TypeScript. "Pending" below means that the task that creates the tool is not finished yet, not that the choice is open.

| Level | What it proves | Tool | Status |
|---|---|---|---|
| Unit | Domain rules: Vietnamese NFC/NFD and `đ`, phone to E.164 incl. legacy prefixes, dd/mm/yyyy and month-year dates, link and session expiry rules, consent and status rules, i18n catalogue parity | Jest (backend) and Vitest + Testing Library (frontend, plan section 2); `@cloudflare/vitest-pool-workers` for the edge Worker | plan T-001/T-005/T-007 |
| Integration | Backend with a **real Postgres** (migrations, constraints, search, concurrency, transactions), job workers, idempotency, audit immutability. Stubs only at system edges | Jest + PostgreSQL 17 service container (ADR-0013/0017, same major version as Neon); Neon branch for staging runs | plan T-006 |
| Contract | Every backend response validates against `contracts/openapi.yaml`; every backend route is in the file; frontend mocks are generated from the same file; guard against undocumented or forbidden operations | ajv response validator compiled from `openapi.yaml`, Spectral lint, MSW mocks typed from the contract (plan section 2, ADR-0017) | plan T-003 |
| E2E (browser) | Each INT flow through the real frontend and real backend, every step tagged with `flowStep` | Playwright. Projects: desktop Chromium; **iPhone-like** (WebKit, iPhone device profile, touch, 390 px viewport, third-party cookies blocked); **Pixel-like** (Chromium, mobile profile). Multi-photo capture via `setInputFiles` on the `capture` input and Chromium's fake camera stream if the design uses `getUserMedia` | Playwright (plan T-011) |
| Real device | Playwright WebKit is not iOS Safari. NFR-008 is proven only on a real iPhone (Safari) and a real Android phone (Chrome) against the staging address | Manual checklist `tests/smoke/real-device.md` with evidence | not automatable |
| Integration stubs | **Resend**: local HTTP stub, base URL by configuration; captured mails readable by tests. **R2**: S3-compatible container (MinIO or similar) with signed-URL support. **Queue**: the adapter of ADR-0009 (Cloud Tasks; an in-process fake that can redeliver, delay and crash in CI). **Clock**: injectable clock in the backend | Stubs live in `tests/stubs/`. They are closed over the same interface as production | ADR-0009, ADR-0010 |
| Real sandboxes (smoke) | Real Resend sending domain, real R2 with CORS, real queue, scale-to-zero, real Neon region | Scripts and checklists in `tests/smoke/`; run before release and at the milestone named in TC. A passing smoke TC removes the "stub" badge in the workflow graph | |
| Parser benchmarks | Synthetic labelled set (CI), 20 printed-and-photographed synthetic CVs, 300 real CVs (local only) | Own benchmark runner `tests/benchmarks/` (real-CV part: `tests/benchmarks/real-cv/`) | |
| Load / performance | p95 at 20,000 talents; parse latency at scale-to-zero; database size at 10,000 and 20,000 | Node load runner in tests/e2e/src/perf/ (`pnpm perf:*`, `--env local\|stg`; k6 was planned and could not be installed, rev 11); gate runs against staging | plan T-055 |
| Security | Authz matrix generated from the contract; upload abuse; link/session/cookie; signed URLs; secrets; dependencies; PII in logs | Test code in `tests/e2e/specs/security/` (`pnpm e2e -- --grep @security`); secret scanner (gitleaks, T-002) and dependency/image scanner (CI stage requested in 11.3) | |
| Privacy | Consent, withdrawal, permanent deletion incl. files, backup expiry, no export/auto-delete in M1 | Integration and E2E TCs (section 8.9) | |
| Backup restore | Restore of the latest dump into a scratch database, counts and checksums | `tests/restore/` script, run against staging data of 20,000 synthetic talents | |
| Static checks | App separation, static export, no personal data in the repository | CI scripts | |

Principles (from `tdd`, `test-driven-development`): test through the highest seam that proves the behaviour (the API for backend rules, the browser for flows); mock only at system edges (Resend, R2, queue, clock), never the database or the parser inside the backend; each TC fails for one clear reason; a bug found later gets a regression TC first.

## 4. Environments

| Env | Purpose | Stack | Data |
|---|---|---|---|
| Local (developer) | Unit, integration, E2E against stubs | Docker Compose: Postgres, S3-compatible storage, Resend stub, queue fake, backend, static frontend | Synthetic only (section 7) |
| CI | **Every pull request: unit, integration, contract, static checks, secret scan and the E2E `@smoke` subset only** (one happy path per flow, desktop Chromium). **Nightly and on every merge to main: full E2E on three browser projects**, synthetic benchmark, security checks, dependency/image scan (G2-08) | Same containers as local; GitHub Actions (ADR-0017) | Synthetic; fixtures generated or committed |
| Staging | Smoke-real TCs, load and latency tests, restore test, real-device tests | The production shape on free tiers: Cloud Run (Singapore, min instances 0), Neon (Singapore, a separate project or branch), Cloudflare (Worker + static assets + R2 bucket `staging`), Resend (verified domain when R-005 is cleared; before that only the account owner's address). Staging has its own four Cloud Scheduler jobs (maintenance hourly, ops hourly, backup daily 02:00 ICT, restore test monthly; plan G2-10 and round 3; the cost is accepted in Q-048), so the scheduler is observed firing in staging and again in production | 20,000 synthetic talents for performance runs; never real data |
| Production | Release smoke only (read-only checks and one scripted sign-in with a team mailbox) | As staging, with the premium plan if chosen | Real data enters only after go-live; tests never write to it, except the sign-in smoke on a team account |
| Real-CV machine | Real-CV benchmark only | The user's/CTO's own computer that already holds the source folder | The 300 real CVs stay on that machine (section 7.6) |
| Device lab | NFR-008 | One iPhone (Safari), one Android phone (Chrome), team-owned | Synthetic CVs |

Test accounts: invited addresses on `example.test` in CI (stub), team-owned mailboxes on staging. No test sends mail or messages to a real applicant. Test hooks I need from the CTO (as tasks) are listed in 11.3.

## 5. Entry and exit criteria

The sub-milestones are the plan's **M1.0..M1.6** (plan section 3). The run IDs of the workflow graph (`--run M1.1`), the E2E tags (`@M1.1`) and the headings below use exactly these names. This section is the single place where exit criteria are written; the plan refers to it. "Green" means run by the CTO and re-run to confirm (CLAUDE.md verification protocol).

**Risk-first rule (G2-01).** A TC that tests a big technical risk runs at the **earliest slice that delivers the code it needs**, as a smoke with the same pass criteria on a smaller or earlier setup, and again in full in M1.6. If Agent 3 moves a task, the TC moves with it; the rule stays. Today's mapping uses the task numbers of the plan version 1.0.0-draft:

| Risk | Early smoke | Earliest slice and why | Full run |
|---|---|---|---|
| Real-phone sign-in (TC-019, sign-in part) | one iPhone and one Android phone sign in on staging | **M1.1**: T-015, T-016 and T-018 deliver link, mail and sign-in screen. Until the company domain is verified (R-005, T-058 starts in M1.0) the invited user is the Resend account owner's mailbox | M1.6 (adds upload and photos, which exist from M1.3) |
| List/search p95 at 20,000 (TC-104) and size (TC-102) | seed 20,000 talents on staging, run the TC-104 script | **M1.2**: T-024 delivers list/search | M1.6, on the release candidate |
| Parse p95 at scale-to-zero (TC-068, TC-070) | 20 uploads after idle on staging; TC-070 repeated 10 times | **M1.3**: earliest slice delivering T-035 (queue), T-036 (image) and T-038 (parser) | M1.6 (100 uploads, P-02) |
| Real-CV accuracy (TC-063) | one run on **sample A** (information; result drives tuning) | **M1.3**: earliest slice delivering the parser (T-038) and the runner (T-042) | M1.6: **sample B must reach 95 / 85 / 12** |
| Real R2 and real queue (TC-093) | as written | **M1.3**: T-033, T-035 | release re-run |
| Proxy secret and header spoofing (TC-121) | as written | **M1.0**: T-008 delivers the Worker, T-010 the staging deploy | every slice (part of the security suite) |

### 5.1 Entry (every sub-milestone)
- The contract is frozen for the operations in the slice, the ADRs it depends on are approved (G2).
- I have written the slice's acceptance and E2E tests before the engineers start and have shown them **failing for the right reason** (missing behaviour, not a typo or a broken setup).
- Test data generator can produce the data the slice needs.
- Test hooks for the slice (11.3) are available.

### 5.2 Exit per sub-milestone (G3M)

| Slice | Content (requirements) | Test cases that must be green, beyond the common criteria |
|---|---|---|
| **M1.0 Walking skeleton** | NFR-001, NFR-002, NFR-003 (staging), NFR-005 (log redaction, private buckets), NFR-007, NFR-008 (one origin), NFR-009, BE-041, INT-013 | TC-096 (incl. the error-example self-test), TC-097, TC-100, TC-101, TC-105, TC-111, TC-112 (scan stage exists), TC-113 (first run, backend and Worker logs), TC-118, TC-119, TC-120, TC-121 (proxy bypass), TC-130 (health), TC-143 (test-hook guard), TC-148 (per-runtime identities, secrets and R2 tokens; `pnpm iam:check`), TC-149 (worker boundary: no Neon key, no monitoring or budget rights, no backups or ops bucket, no DDL); workflow-graph generator runs on fixtures; staging deployed |
| **M1.1 Sign-in and users** | BR-001/002/004/005, BE-001..003, BE-040 (writer), FE-001..003, INT-001, INT-002, INT-003, INT-011.1, INT-012 | TC-001..TC-021, TC-094, TC-106 (first run; extended every slice), TC-107, TC-109, TC-127, TC-129; **TC-019 sign-in part on a real iPhone and a real Android phone**; TC-013 may stay open until R-005 clears (owner mailbox is used meanwhile) but must pass before M1.6 exit |
| **M1.2 Talents** | BR-003/010/011/012/015, BE-010..013, BE-020, FE-010..012, FE-030, FE-040 (lists), INT-004, INT-005, INT-010 | TC-022..TC-039, TC-043..TC-045, TC-110, TC-126, TC-133, TC-134; **early smokes: TC-104 (p95 < 1 s at 20,000) and TC-102 (size and projection) on staging**; coverage gate P-05 on the domain modules |
| **M1.3 Upload and parse** | BR-006/009/014, BE-030..032, BE-042, BE-043, FE-020, INT-006, INT-014 | TC-048..TC-075 (TC-063 as first run, below), TC-082..TC-085, TC-092, TC-093, TC-103, TC-108, TC-122, TC-123, TC-128, TC-131, TC-132 (staging part: the staging Scheduler seen firing), TC-139 (combine slot), TC-141, TC-142 (time budget and limit hits), TC-144 (photo over 40 MP, thumbnails kept), TC-145 (503 banner, one retry, "Try again"), TC-147 (child processes: allow-listed environment, no secret); TC-060 and TC-062 pass; **early smokes: TC-070 (10 repeats), TC-068 (20 uploads), TC-019 upload and photo part, TC-063 on sample A (reported, not yet a gate)**; TC-113 repeated with CV content |
| **M1.4 Review and resolve** | BR-007/008/013, BE-033..035, FE-021, FE-022, INT-007, INT-008 | TC-076..TC-081, TC-086..TC-091, TC-115, TC-135 (merge into the chosen talent, 400 for a bad target), TC-146 (partial-scan notice); every duplicate and stale-version branch green; TC-077 defaults (position/channel optional, status `New`) |
| **M1.5 Admin and operations** | BR-002 (delete), BE-014, BE-044, BE-045, FE-040 (usage), INT-009, INT-011.2, NFR-004 (size), NFR-006 (backup) | TC-040..TC-042, TC-046, TC-047, TC-095 (all audit events now exist), TC-098, TC-099 (local restore; staging run in 5.2.1), TC-114, TC-124 (Neon alerts to all Admins), TC-125 (budget alert exists), TC-136 (database outage), TC-137, TC-138 (backup egress controls, including a deletion with egress above 90%), TC-140 (alert channel sync), TC-150 (`tahub-ops` rights; TC-148 re-run with the ops and backup identities live), TC-151 (BE-045 AC4: every dump 7 days old or older deleted after the forced dump; a failed forced dump deletes nothing). The staging-only evidence of this slice (TC-047, TC-125, TC-132, the staging part of TC-140, the live identity probes, the real-bucket checks, alert fault injection, rollback rehearsal) is listed in 5.2.1 |
| **M1.6 Hardening and release** | everything; G4 | Full runs of TC-104, TC-102, TC-068, TC-070; **TC-063 on sample B passes 95 / 85 / 12**; TC-019 in full; TC-013 passed with a non-owner mailbox; TC-116, TC-117; TC-132 production part; TC-125; TC-047 week check on the release candidate; section 5.3 |

Tags and run IDs: E2E specs carry `@M1.n` for their slice and `@smoke` for the one happy path per flow; the graph is run with `--run M1.n` (section 10.1). A TC with a smoke and a full run is listed in the slice of the smoke in section 9 and appears again in M1.6 above.

Common exit criteria for every sub-milestone:
1. All TCs listed for it with priority P0 and P1 are automated and green (smoke-real and manual TCs: executed with recorded evidence; for M1.5 see 5.2.1). P2 TCs are green or have an accepted exception.
2. No open S1 or S2 defect (section 6.1); S3 defects have an owner.
3. Earlier sub-milestones' E2E and contract suites are still green (regression).
4. **Workflow graph all VERIFIED** for the sub-milestone's flows and for the flows of earlier milestones, with zero DEVIATED (docs/harness/WORKFLOW-GRAPH.md §5). The status graph is generated from the **full** E2E run (nightly or on main, section 6.2), not from the PR smoke subset. Steps proven only by stubs may show the "stub" badge at G3M.
5. The workflow graph run output is committed under `docs/reports/workflow-graph/M1.n/` and shown to the user.
6. Evidence (commands and output) is recorded for the CTO's STATE.md.

#### 5.2.1 M1.5 staging exit items (CTO decisions #51, #52)

M1.5 is DONE on local evidence. The items below are **not** proven by it: each stays open until it is run on staging and its evidence is recorded in STATE.md. All must be closed before G4 (5.3 item 13). The forced-dump failure cases of T-053 are **not** on this list: the local and CI job specs prove them (TC-151 (d)).

| Item | What is run on staging | How |
|---|---|---|
| TC-099 | restore of a 20,000-talent dump: row counts, 50-talent checksums, search | no script for the counts and checksums yet; `tahub-restore-test-stg` |
| TC-132 (M1.5 part) | the ops, backup and restore-test Scheduler jobs listed and seen firing | manual; `docs/runbooks/database-backup.md`, "Prove the jobs on staging, then start the schedules" |
| TC-148, TC-149, TC-150 | the live identities, secrets, tokens and database roles | `pnpm iam:check -- --env stg` and the probe jobs of T-010 |
| TC-138 (l), (m); TC-151 (j), (k) | lifecycle of the live backups bucket; skipped and forced nights with `BACKUP_DATE_OVERRIDE` | no script yet |
| TC-047 | one week of figures compared with the provider consoles | manual |
| TC-125 (#52) | the US$5 budget exists and its test notification arrives | manual; `infra/gcp/90-budget.sh` makes the budget |
| TC-140, staging part (#52) | channel sync on the real API, the write race on the real bucket, a forced backup failure mails the active Admins only | manual |
| T-054 fault injection | forced backup failure, slot disabled, `ops-failed`, `ops-silent` | `docs/runbooks/staging-setup.md`, "Prove on staging" |
| T-059 rollback rehearsal | revision, Worker and restore rollback | release runbook (T-059) |

### 5.3 Exit for the M1 release (G4)
1. Every TC in section 8 is green or has a documented, CTO-approved exception. All P0 TCs have no exception.
2. Traceability: `summary.json` shows zero UNTESTED and zero FAILED requirements; `traceability.mmd` has no red.
3. **Workflow graph all VERIFIED, `overview.mmd` all green, and no stub badge**: this needs the smoke-real TCs TC-013, TC-019, TC-070, TC-093 and TC-132 to pass (they cover INT-001.3, INT-003.3, INT-006.3, INT-006.5, INT-009.2, INT-014.1; TC-132 needs the staging jobs seen firing at M1.3/M1.5 and the production jobs before go-live).
4. T-01..T-22 and P-01..P-17 are all met with the evidence attached, or waived by the user in writing.
5. Real-CV benchmark (TC-063) on sample B passes 95 / 85 / 12 and is re-run if the parser changed since the last run.
6. Backup and restore: 7-dump retention shown by the clock-injected TC-098; **Cloud Scheduler observed firing the jobs (maintenance, ops, backup, restore test) in staging (M1.3/M1.5) and again in production before go-live** (TC-132; staging has its own four jobs, plan G2-10); the backup skip and unchanged-day copy rules shown by TC-137 and TC-138 and the post-deletion retention rule (BE-045 AC4) by TC-151; a first production backup ran and one restore (TC-099) passed in the last 7 days.
7. R-005 cleared (TC-013 passed with a real non-owner mailbox), and R-003 has a named owner (CTO check).
8. Zero open S1/S2; at most 10 open S3 (P-15).
9. Load tests (TC-104, TC-068, TC-102) re-run on the release candidate within 14 days of the release (P-03, P-02, P-04).
10. **Free-plan limits (R-006, Q-047):** the TC-102 projection at 20,000 talents for Neon egress and CU-hours is below the 70% alert level, or the user's upgrade decision is recorded; TC-124 (alerts to every active Admin), TC-125 (US$5 budget alert), TC-140 (channels follow the Admin set), TC-136 (database outage behaviour) and the week check of TC-047 passed on the release candidate.
11. **No personal data in platform logs:** TC-113 passed including the Cloud Run request-log query on staging after the full E2E run (G2-05).
12. **Least privilege (R2-04):** `pnpm iam:check -- --env prod` is green and TC-148 is repeated read-only on production; TC-147, TC-149 and TC-150 passed on the release candidate; no runtime secret holds a key that is not in the ADR-0012 round-3 table, the invoker accounts `tahub-scheduler-<env>` and `tahub-tasks-<env>` hold only their own targets, the API can start only `tahub-ops-refresh` and only without overrides (TC-150 (g)), and the live backups bucket has exactly one expiry rule, prefix `daily/`, enabled, `Days = 45` (TC-148 (f)-(g), TC-138 (l)).
13. Every M1.5 staging exit item of 5.2.1 has recorded evidence (CTO decisions #51, #52).

## 6. Defects and regression

### 6.1 Severity

| Level | Definition | Examples | Rule |
|---|---|---|---|
| S1 Blocker | Personal data exposed, lost or not deleted; authentication or authorisation bypass; data corruption; nobody can sign in; backup/restore fails; the service cannot be deployed | CV reachable without sign-in; Recruiter can delete a talent; restore fails; canary found in logs | Stops all work on the slice. Fix and regression TC before anything else |
| S2 Major | A required flow or an agreed number fails, with no practical workaround | Approval creates a duplicate talent; p95 over 1 s; sign-in fails on iPhone; parse never leaves `PROCESSING` | Blocks milestone exit |
| S3 Minor | A requirement is met incorrectly in a way that has a workaround, or a wrong message/label | Wrong VI wording; sort order tie; unclear error | Fix before release if cheap; counted by P-15 |
| S4 Trivial | Cosmetic | Alignment, typo in a log line | Backlog |

Every defect records: ID, requirement/AC/step ID, TC ID (an existing one that failed or a new one), severity, found in (env, build), evidence. A fixed S1/S2 always gets a regression TC (or an extension of the failing TC) in the same change.

### 6.2 Regression strategy

| Trigger | What runs | Where |
|---|---|---|
| Every pull request (G2-08) | Unit, integration, contract, static checks, secret scan, E2E **`@smoke` subset only** (one happy path per flow, desktop Chromium). The backend image is built only when `apps/backend/**` changed. The workflow-graph generator runs in **consistency mode** (flows, contract, TC IDs; no status gating, because the smoke subset does not run the branches). A PR can ask for the full run with the label `full-e2e` | CI |
| Merge to main and nightly | **Full E2E** on desktop, iPhone-like and Pixel-like projects; synthetic parser benchmark (TC-060) with the 1-point drift check; security TCs; dependency and image scan (TC-112); workflow graph in **status mode** (artifact). The G3M and G4 graph runs use this output | CI |
| Before each G3M and weekly from M1.2 | The smoke of TC-104/TC-102 (from M1.2), TC-068/TC-070 (from M1.3); restore TC-099 (from M1.5); smoke-real TCs of the slice; platform-log canary query (TC-113) | Staging |
| Any change to the parser, OCR image, file conversion or normalisers | TC-057..060, TC-062, TC-072..075, TC-147 and, before the milestone exit, the real-CV benchmark (TC-063) on **sample B** | CI and the real-CV machine |
| Any change to the contract | Contract suite, frontend mock regeneration, workflow graph consistency check (TC-119) | CI |
| Any change to infrastructure scripts, service accounts, secrets, R2 tokens or database roles | `pnpm iam:check` (TC-148; also in CI against recorded `gcloud` fixtures), the probes TC-149 and TC-150, and TC-147 when `spawnIsolated()` or the image changes | CI and staging |
| Before release | Everything above on the release candidate, plus real-device TC-019 | Staging |

Staging maintenance, backup and restore test are fired by the staging Cloud Scheduler jobs (maintenance and ops hourly, backup daily 02:00 ICT, restore test monthly; no GitHub Actions minutes; plan G2-10), and a CI step may also call `runMaintenance` with its workload identity for a quick check. The 24 h and 7-day rules are proven by clock injection, TC-052 and TC-098, not by waiting. Rules: a test that fails twice in a row without a code change is investigated the same day, not re-run; flaky tests follow P-17; test code is reviewed like product code; test fixtures are generated, not copied from anywhere real.

## 7. Test data

### 7.1 Principles
1. **Synthetic only.** No real name, phone, email, CV, photo or address is ever used in a test, fixture, prompt, log or CI job (CLAUDE.md rule 6). The only real data that exists near the project is the source folder `~/workspace/HR_Platform/DATA`; no test or tool reads it except the local-only real-CV benchmark (7.6), which writes only aggregate numbers.
2. **Deterministic.** The generator takes a seed; the same seed and version give byte-identical data (a manifest lists every file with its SHA-256).
3. **Safe by construction.** Emails only on `example.test`, `example.com` or `.invalid` domains (reserved, cannot receive mail); phone numbers have valid Vietnamese shape but are never contacted (the stubs receive all messages; tests never send SMS/Zalo; staging mail goes only to team-owned mailboxes). Generated names are random combinations from curated lists, checked against a small deny-list of well-known public figures. Every generated document carries the visible marker "SYNTHETIC TEST DATA" in a footer or metadata so it cannot be mistaken for a real CV.
4. **Labelled.** Every generated CV comes with a ground-truth JSON (expected fields, expected FAILED reasons) used by TC-057..062.
5. **Canaries.** Every generated talent and CV contains unique canary values (a rare token inside the name, a unique phone, a unique sentence) so TC-040, TC-074 and TC-113 can search databases, storage and logs for leaks.
6. Committed fixtures are small (a few hundred KB in total; the 20 benchmark photos are the largest); large sets are generated on demand in CI and cached.

### 7.2 Generator: `tests/tools/synthdata/` (TypeScript; a task in the plan, requested in 11.3)

| Command | Output |
|---|---|
| `synthdata talents --count N --seed S --format sql\|json` | N talents with children, as SQL `COPY` input or API JSON |
| `synthdata cvs --count N --seed S --layouts all --out DIR` | CV files + `truth.json` per file + `manifest.json` |
| `synthdata photos --from DIR --seed S` | Phone-photo simulations of generated CVs (perspective, rotation, blur, shadow, JPEG quality, EXIF orientation 1/3/6/8, HEIC variants) |
| `synthdata edge-files --out DIR` | Corrupt, encrypted, oversized, macro, bomb, polyglot and wrong-type files (TC-050..051, 064, 066, 072, 073) |
| `synthdata users --seed S` | Admin, Recruiter and invited/deactivated users on `example.test` |

Unit tests of the generator prove determinism, the Unicode forms, and that no generated value matches the real-data patterns checked by TC-120.

### 7.3 Names and text
- **Family names** (curated list of at least 40, weighted like the real distribution so that searches such as `nguyen` return many rows): Nguyễn, Trần, Lê, Phạm, Hoàng, Huỳnh, Phan, Vũ, Võ, Đặng, Bùi, Đỗ, Hồ, Ngô, Dương, Lý, Đinh, Đào, Đoàn, Đàm, Đậu, and others.
- **Middle names**: Văn, Thị, Hữu, Đức, Minh, Ngọc, Quang, Thanh, Đình, Hồng, and others; **given names** (at least 80) including Đức, Đạt, Đông, Đào, Đan, Hương, Thảo, Anh, Phương, Quỳnh, Ánh, Ân. At least 15% of talents contain `Đ` or `đ` in some part of the name.
- **Unicode forms**: each name is produced in NFC (stored form) and NFD (what some clients and PDFs send) and sometimes with mixed forms inside one string; also names in capitals (`NGUYỄN VĂN A`), without diacritics (`Nguyen Van A`), and with double spaces or a leading/trailing space. `Đ/đ` have no decomposition: the generator includes them in the NFD set to catch code that assumes every accented letter changes under NFD.
- **Collisions on purpose**: pairs of different talents with the same name; a talent whose name differs only by diacritics; two talents sharing one phone or one email (for TC-034, TC-079, TC-080).
- **Addresses/provinces**: random ward text with diacritics and a province from the seeded post-2025 list; some addresses in old form (to verify only that "as written" text is kept).
- **Free text**: English and Vietnamese bullets with emojis, `<script>` strings and quotes (TC-110) in a small share of records. No hobbies are generated except in the dedicated TC-075 file.
- **Emails**: `<ascii-name>.<n>@example.test`, with capitals and spaces in some inputs to test trimming and lower-casing.

### 7.4 Phones and dates (normalisation fixtures for TC-029, TC-030)

| Case | Inputs | Expected E.164 |
|---|---|---|
| Same number in several forms | `0901 234 567`, `0901.234.567`, `'0901234567`, `901234567` (lost leading 0, as from a number cell), `84901234567`, `+84901234567`, `+84 (0) 901 234 567` | `+84901234567` |
| Legacy 11-digit mobile prefixes (2018 conversion) | 0162..0169 -> 032..039; 0120 -> 070, 0121 -> 079, 0122 -> 077, 0126 -> 076, 0128 -> 078; 0123 -> 083, 0124 -> 084, 0125 -> 085, 0127 -> 081, 0129 -> 082; 0186 -> 056, 0188 -> 058; 0199 -> 059. Example: `0162xxxxxxx` -> `+8432xxxxxxx` (the example in BE-011 AC2) | per table |
| Invalid | too short, too long, letters, `000000000`, empty | no valid phone, no exception |
| Landline and foreign | `024 3xxx xxxx`, `+1 202 ...` | kept or rejected as the contract states (open point 11.2) |

The BE-011 text gives one legacy example; the full prefix table above comes from the public 2018 number-plan conversion and **must be confirmed as the rule** by the CTO or Agent 3 before TC-029 is final (rule 1: no assumption).

Dates: CV text formats `dd/mm/yyyy`, `d/m/yyyy`, `dd-mm-yyyy`, `mm/yyyy`, `yyyy`, `03/2019 - nay`, `2019 - Present`, `Hiện tại`; birth date with precision `day`, `month` or `year`; a date like `31/02/2000` and `13/13/1999` (invalid, must not crash). The `dd/mm/yyyy` order is never read as `mm/dd/yyyy`: fixture `05/06/1999` must be 5 June.

### 7.5 Dataset for load tests: 20,000 synthetic talents
- Generated by `synthdata talents --count 20000 --seed 20201211` as SQL `COPY` files, loaded into staging in under a few minutes; a 10,000-talent subset is the first 10,000 rows.
- Per talent (distributions are my choice; they only shape the test data): 1 to 3 contacts (1 to 2 phones, 0 to 2 emails), 0 to 6 experiences, 1 to 3 educations, 0 to 12 skills, 0 to 3 items, 1 to 3 applications, 1 consent, a history of 0 to 10 changes. 80% `checked`, 20% `unchecked`. Last-updated times spread over 4 years. Roughly 3,000 talents have `Đ` in the name; roughly 5% share a family-and-given-name pair with someone else.
- Also generated: 3,000 CV file rows (metadata only; objects are small placeholders) so the usage figures are realistic, and 500 parse items in mixed statuses.
- The set is loaded **before** the performance test is timed, followed by `ANALYZE`, so that the planner behaves as in production.

### 7.6 Real-CV benchmark (BE-031 AC1): how it runs without personal data entering the repository or CI

Aim: measure phone/email and name+contact found and the FAILED rate of the production parser on the same kind of CV the TA team really receives, while the CVs, their content and their names never leave the user's machine.

**One path and one format for the plan and the test plan (G2-16).** Script and schema: `tests/benchmarks/real-cv/` (`run.*`, `aggregate.schema.json`). Result: one JSON file per run, `docs/test/benchmark-results/real-cv-<yyyy-mm-dd>.json`, and nothing else; there is no free-text `.md` result, because free text weakens the privacy guard (TC-120). The plan's tasks T-042 and T-060 use exactly these paths. The user starts the run on their machine; the CTO reads only the JSON file, never a CV.

**Where and who.** Only on the user's (or CTO's) own computer that already holds `~/workspace/HR_Platform/DATA`, started by that person. It does not run in CI, in a cloud session or on staging. The script `tests/benchmarks/real-cv/run.*` stops immediately if `CI` is set, if it detects a cloud sandbox environment, or if no local path is given. The folder path comes from a command-line argument or environment variable, never from a committed file.

**Sample.**
1. Population: the source folder's CV files (PDF, DOC, DOCX), de-duplicated by SHA-256 (the folder has 196 duplicate copies).
2. Sort the population by hash and pick 300 by a seeded pseudo-random generator. The **seed number** is printed and stored in the result file. The list of selected files is **recomputed** from the seed whenever needed and is never written to disk, a log, or the repository.
3. Two disjoint samples: **A (tuning, 300 CVs)** for people improving the parser, and **B (gate)**, which is **the 300 CVs of BE-031 AC1** (the acceptance sample) and which nobody tunes against (P-16). Sample A is extra to BE-031 AC1. Only the number of times B was run is recorded. The BE-031 text says "the same 300" and Q-030 measured 300 random CVs; if the seed of that earlier sample was kept, use it as sample A, otherwise record a new seed now and state in the result file that baselines were re-measured (open point 11.2).
4. If the population changes (new files), results are not comparable and the file records the population size.

**Run.**
- The script calls the **same parser interface and production code path** (`parse(file) -> ParseResult`) with local Tesseract; no network (run with the network disabled or inside a container with `--network none`; the script checks that no outbound connection is possible), no AI service.
- Files are read in place, never copied. Any temporary files (converted PDFs, page images, OCR output) go to a fresh temporary directory in memory-backed storage (tmpfs) or a directory deleted in a `finally` block and verified empty at exit; core dumps and debug output are off.
- Log level `error`, with logging redaction; the script prints nothing but the final aggregate. Per-file outcomes are held in memory only as counters.
- **"Found" is judged by validity rules, not by ground truth** (there is no hand-labelled truth for real CVs; P-16): phone found = at least one number that normalises to a valid Vietnamese E.164 number; email found = at least one syntactically valid email; name found = at least 2 name tokens, letters only, 2 to 60 characters; "name + contact" = name found AND (phone OR email); FAILED = the parse item ends `FAILED` with any reason. This measures that the parser **finds** values, not that they are **right**. Correctness is measured on the synthetic set (TC-060), where truth is known. An optional spot check (the person checks 30 results by eye on their own screen and types in only the count of correct ones) can be added to the aggregate.

**Output (the only thing that can be committed).** One JSON file `docs/test/benchmark-results/real-cv-<yyyy-mm-dd>.json` validated against `tests/benchmarks/real-cv/aggregate.schema.json` with `additionalProperties: false`:

```
{ schemaVersion, runDate, parserVersion (git SHA), sampleId ("A"|"B"), seed (integer),
  populationSize, sampleSize,
  counts: { phoneOrEmailFound, nameAndContactFound, failed,
            failedByReason: { FILE_UNREADABLE, FILE_TOO_LONG, PARSER_ERROR, NAME_MISSING, CONTACT_MISSING },
            textLayer, ocrUsed },
  rates: { phoneOrEmailFound, nameAndContactFound, failed } (numbers 0..1),
  ci95: { ... same three, Wilson interval },
  gate: { phoneOrEmailFound: bool, nameAndContactFound: bool, failed: bool } }
```
The schema allows only integers, numbers, booleans and fixed enum strings; there is no free-text field, no file name, no per-file row. The script validates before writing, and TC-120 re-validates in CI and in a pre-commit hook; TC-120 also scans the whole repository for phone and email patterns, and the real folder's path pattern is in `.gitignore`.

**Looking at failures.** Understanding why CVs fail needs a person to open them, which stays on their machine. The fix path is: describe the failing layout in words (for example "two-column, sidebar contact block, text layer present"), add a **synthetic** CV with that layout to the generator, show the failure on the synthetic file in CI, fix, and re-run the real-CV benchmark. No content from the real file is copied into code, tests, tickets, prompts or commit messages.

**Gate.** First run on sample A at the M1.3 exit (reported, drives tuning); gate on sample B at M1.6 and again before release if the parser changed: 95% / 85% / <= 12%. Result file committed by the CTO after reading the JSON only.

### 7.7 Documents for the CV tests (generated)

| Family | Variants |
|---|---|
| Layouts (HTML rendered to PDF by headless Chromium, Vietnamese fonts embedded) | single column; **two-column with a sidebar holding contact, skills and address** (the layout that broke plain text extraction in data-discovery §1); ATS-style with a header table; compact one-page; 4-page long CV |
| Languages | Vietnamese with diacritics (about 67%); English; Vietnamese without diacritics; mixed headings (`Kinh nghiệm làm việc`, `Work Experience`, `Học vấn`, `Education`, `Kỹ năng`) |
| Text layer | present; absent (rasterised at 150, 200 and 300 dpi with skew, noise and JPEG artefacts); mixed (page 1 text, page 2 image) |
| Word processor | DOCX built with a library; DOC converted from it; DOCX with table layout; DOCX with an auto-open macro (canary); a DOC with an embedded object |
| Photos | page photographed on a desk: perspective, rotation, uneven light, blur; EXIF orientation tag 1/3/6/8 (a phone held upright stores the file rotated by the tag); HEIC; PNG; 12 MP JPEG; 3-page set with page markers |
| Defects | no name; no phone and no email; neither; phone only; email only; password-protected PDF; truncated PDF; zero bytes; 29 and 30 readable words; OCR confidence near 49/50; `.pdf` that is an executable; a PDF that is also a ZIP; zip bomb; 60,000 x 60,000 px image; 5,000-page PDF; path-traversal file names |
| Size | 10 MB exactly and 10 MB + 1 byte (padding in a valid PDF) |
| Sections | experience, education, skills, certificates, awards, self-introduction, and a hobbies section plus a bank/insurance line (TC-075) |

Ground truth per document: the exact expected name, normalised phones and emails, birth date and precision, counts and first titles of experience and education, and the expected parse status and reason codes.

## 8. Test cases

Format per role file. `Level` values: unit, integration, contract, e2e, e2e-mobile, benchmark, nonfunctional-load, security, smoke-real (real sandbox or real device), static. Priority: P0 = release-blocking core, security or privacy behaviour; P1 = required for the milestone; P2 = quality gate (approved, Q-053). "Automated in" is filled during build (Phase 3).

### 8.1 Sign-in, sessions, users (M1.0, M1.1)

TC-001 Admin invites a user; the user exists as `invited`
Covers: BE-001/AC1, INT-003.1, INT-003.2, BR-001
Level: integration · Priority: P0
Given an Admin session. When `inviteUser(a@example.test, "A", Recruiter)` then `listUsers()`. Then the list contains the user with role Recruiter and status `invited` (and, with a Recruiter session, the same full list is readable: TC-127); an audit entry exists (BE-040).
Expected: 201 then list shows 1 new row; duplicate invite of the same email returns a clean error, not a second user.
Automated in: (filled during build)

TC-002 Recruiter cannot invite, change a role or deactivate
Covers: BE-001/AC2, BE-003/AC1
Level: integration · Priority: P0
Given a Recruiter session. When calling `inviteUser`, `updateUser(role)`, `updateUser(status)`. Then each returns 403 and no row changes; `listUsers` stays readable (BE-001 AC5, TC-127). (The full per-endpoint matrix is TC-106.)
Expected: three 403 responses with error code, database unchanged.
Automated in: (filled during build)

TC-003 Deactivated user is refused at link request and on every API call
Covers: BE-001/AC3
Level: integration · Priority: P0
Given a signed-in user. When an Admin deactivates them, then (a) the user's existing session calls any endpoint, (b) the user requests a new link. Then (a) is refused (401/403) on the very next call, and (b) sends no email and returns the identical anti-enumeration response of TC-008.
Expected: no access after deactivation; no email in the Resend stub.
Automated in: (filled during build)

TC-004 The last active Admin cannot be deactivated or demoted
Covers: BE-001/AC4, INT-003.4x, INT-003.4→INT-003.4x
Level: integration · Priority: P0
Given exactly one active Admin. When `updateUser(lastAdmin, status=deactivated)` and `updateUser(lastAdmin, role=Recruiter)`. Then 409 `LAST_ADMIN`; with two Admins the same calls succeed for one of them; two concurrent demotions of two Admins leave at least one Admin (race).
Expected: never zero active Admins, including under concurrency.
Automated in: (filled during build)

TC-005 First Admin is created from configuration at install
Covers: BE-001/AC1
Level: integration · Priority: P1
Given an empty database and `ADMIN_BOOTSTRAP_EMAIL` configured (ADR-0015). When the service starts twice. Then exactly one Admin `a@example.test` exists after both starts; without the configuration the service starts with no users and logs a warning (no default password or link is created).
Expected: idempotent bootstrap. (Behaviour when the variable is missing is a Default (Agent 1) gap; this TC records the observed behaviour and the CTO confirms it.)
Automated in: (filled during build)

TC-006 Link request sends exactly one email; confirming signs in once
Covers: BE-002/AC1, INT-001.2, INT-001.3, INT-001.5, BR-004
Level: integration (Resend stub) · Priority: P0
Given an invited active user. When `requestSignInLink` is called once. Then 202 and exactly one message reaches the Resend stub, addressed to that user, containing one link with an unguessable token (at least 128 bits of entropy, checked on length/charset only). When `confirmSignInLink(token)` is called, 200 with session, user and role; a second call with the same token returns 401 `LINK_INVALID`. Two concurrent confirms with the same token: exactly one succeeds.
Expected: one email, one session, token single-use under concurrency.
Automated in: (filled during build)

TC-007 Opening the link does not consume it (scanner-safe)
Covers: BE-002/AC1, INT-001.4
Level: integration · Priority: P0
Given a fresh link. When the link URL is fetched by GET (as an email scanner would) any number of times, including HEAD. Then no session is created and the token is still valid; only `confirmSignInLink` consumes it.
Expected: the link works after 5 scanner GETs.
Automated in: (filled during build)

TC-008 Non-invited email: no email, identical response
Covers: BE-002/AC2
Level: integration · Priority: P0
Given an email that is not invited (and one that is deactivated). When `requestSignInLink`. Then the Resend stub receives nothing, and status, body and relevant headers are byte-identical to the invited case; response times of the two cases are compared over 50 calls each and must not differ by more than 100 ms at the median (P-10).
Expected: no account enumeration through content or timing.
Automated in: (filled during build)

TC-009 Expired, used or tampered links are rejected with `LINK_INVALID`
Covers: BE-002/AC3, INT-001.5x, INT-001.5→INT-001.5x
Level: integration (injected clock) · Priority: P0
Given a link issued at T. When confirmed at T+59m59s then success; at T+60m01s, after a previous confirm, with one character changed, or with a token of another user's link then 401 `LINK_INVALID` (body has `message_vi` and `message_en`).
Expected: the 1-hour boundary is exact; all failures use the same error.
Automated in: (filled during build)

TC-010 Session ends at 23:59 Asia/Ho_Chi_Minh or after 12 h, whichever is first
Covers: BE-002/AC4
Level: integration (injected clock; server runs in UTC) · Priority: P0
Given sign-in at 08:00 local. Then a call at 19:59 succeeds and at 20:01 returns 401. Given sign-in at 15:00 local. Then a call at 23:58 succeeds and at 00:00 next day returns 401 (cut-off beats the 12 h). Given sign-in at 23:30: 401 from 23:59. Also run the same cases with the server timezone set to UTC and to America/Los_Angeles.
Expected: cut-off is computed in Asia/Ho_Chi_Minh regardless of server timezone.
Automated in: (filled during build)

TC-011 Link-request rate limit
Covers: BE-002/AC5
Level: integration · Priority: P1
Given an invited email. When 5 requests are made within an hour, then the 6th. Then requests 1-5 each send one email; the 6th sends none and returns the same response; another email is unaffected; a 6th request after the hour window succeeds. From one client IP 20 requests (spread over distinct emails) pass and the 21st sends no email. The client IP is read only from `X-Client-IP`, which the edge Worker sets from `CF-Connecting-IP` and the backend trusts only when `X-Proxy-Auth` is valid (ADR-0008): a spoofed `X-Client-IP` or `X-Forwarded-For` on a request must not reset or evade the limit (the direct-call case is TC-121).
Expected: limits per email (5/h) and per IP (20/h) as in BE-002.
Automated in: (filled during build)

TC-012 Sign-out ends the session immediately
Covers: BE-002/AC6, INT-002.1
Level: integration · Priority: P0
Given a session cookie. When `signOut()` then any API call with the same cookie. Then the first returns success, the second 401; replaying the old cookie after sign-out also fails.
Expected: server-side session invalidation, not only cookie deletion.
Automated in: (filled during build)

TC-013 Sign-in email is sent from the verified company domain and is delivered to a non-owner address
Covers: BE-002/AC7, INT-001.3, INT-003.3
Level: smoke-real (Resend, real mailbox) · Priority: P0
Given R-005 cleared (company IT added the DNS records) and a staging/prod deployment. When an invited address that is not the Resend account owner requests a link. Then the message arrives (inbox, not spam), From is `no-reply@<company domain>`, SPF/DKIM pass in the message headers, and the link works.
Expected: blocked until R-005 is cleared; this TC is a go-live gate and removes the "stub" badge from INT-001.3 and INT-003.3.
Automated in: manual checklist (tests/smoke/real-sandbox.md, filled during build)

TC-014 Invite sends the first sign-in link automatically
Covers: INT-003.3, BE-001/AC1
Level: integration (Resend stub) · Priority: P1
Given an Admin. When `inviteUser`. Then one email with a valid link reaches the stub; a Resend failure (stub returns 500) leaves the user `invited` and surfaces a retryable error rather than losing the invite (behaviour on failure is a gap; CTO to confirm expected result).
Expected: one email per invite.
Automated in: (filled during build)

TC-015 E2E: sign in with a magic link, including an invalid link and a new link
Covers: INT-001.1, INT-001.2, INT-001.3, INT-001.4, INT-001.5, INT-001.5x, INT-001.5→INT-001.5x, INT-001.5x→INT-001.1, INT-001.2→INT-001.1, FE-002/AC1, FE-002/AC2, FE-002/AC3, BR-004
Level: e2e (desktop Chromium; Resend stub exposes captured mails) · Priority: P0
Given an invited user. When they enter an email (invited, then not invited), then they see the same message "If this email is registered, a sign-in link has been sent (valid 1 hour)" in both cases (FE-002/AC1); they open the captured link and see a "Sign in" button without being signed in yet (AC2); pressing it signs in. Then they re-open the used link: error plus a "send a new link" action (AC3) that returns to the email step; a new link works.
Expected: every step wrapped in `flowStep`; observed operations: `requestSignInLink`, `confirmSignInLink` (operationIds pending contract).
Automated in: tests/e2e/specs/m1.1/sign-in.spec.ts (`@M1.1 @INT-001`, all projects; written red in T-013, green with T-015/T-016/T-018). Mail from the backend capture adapter's test inbox (tests/e2e/src/mail.ts, mailpit.ts).

TC-016 E2E: sign-out from every page
Covers: INT-002.1, FE-002/AC4
Level: e2e · Priority: P0
Given a signed-in Admin. When visiting each top-level page (talents, review queue, failed list, upload, positions, users, settings, a talent profile) and pressing sign-out on each. Then the sign-in page is shown each time and the back button does not reveal data.
Expected: sign-out control present and working on all pages.
Automated in: tests/e2e/specs/m1.1/sign-out.spec.ts (`@M1.1 @INT-002`; M1.1 pages home, health, users; later milestones add their pages to `SIGNED_IN_PAGES`). Written red in T-013.

TC-017 E2E: Admin manages users; Recruiter does not see the page
Covers: INT-003.1, INT-003.2, INT-003.4, FE-003/AC1, FE-003/AC2, FE-003/AC3, BR-001, BR-002
Level: e2e · Priority: P0
Given an Admin and a Recruiter. When the Admin opens Users, invites, changes a role and deactivates a user; tries to demote the last Admin (error text of BE-001/AC4 shown, FE-003/AC3). Then the Recruiter has no menu item and a direct URL shows permission-denied (AC2); API calls from the Recruiter session return 403 (TC-002).
Expected: table shows email, name, role, status (AC1).
Automated in: tests/e2e/specs/m1.1/users.spec.ts (`@M1.1 @INT-003`; Admin flow incl. 4x, Recruiter menu/permission-denied/403s). Written red in T-013.

TC-018 E2E mobile viewports: sign-in and upload work without third-party cookies, all API calls on one origin
Covers: NFR-008, FE-002/AC5
Level: e2e-mobile (Playwright WebKit "iPhone" profile and Chromium "Pixel" profile) · Priority: P0
Given the frontend served from its own address with the API on the same origin path (no custom domain, as staging). When signing in and running an upload (TC-082). Then every request the page makes (except signed storage URLs) has the page origin; no request carries a cookie to another origin; the session cookie is first-party, `Secure`, `HttpOnly`; third-party cookies are blocked in the browser context and sign-in still succeeds. Storage requests carry no cookie.
Expected: passes in both profiles. Playwright WebKit is not iOS Safari; TC-019 is the real proof.
Automated in: harness part (one origin, no cookie to another origin, every page request): tests/e2e/src/origin.ts + the automatic `originGuard` fixture in tests/e2e/src/fixtures.ts, unit-tested in tests/e2e/test/harness.test.ts; projects in tests/e2e/playwright.config.ts; Worker side apps/frontend/edge/worker.test.ts. Sign-in part (session cookie host-only, Secure, HttpOnly, SameSite=Lax on the mobile profiles) inside tests/e2e/specs/m1.1/sign-in.spec.ts. TC-018 itself is claimed with the upload part (M1.3).

TC-019 Real iPhone Safari and Android Chrome: sign-in and upload on the staging address
Covers: NFR-008, FE-002/AC5
Level: smoke-real (manual, real devices) · Priority: P0
Given staging on the free hosting addresses (no custom domain). When on a real iPhone (Safari, latest iOS available to the team) and a real Android phone (Chrome): sign in via the emailed link (link opened from the mail app and the in-app browser), upload one file, take 3 photos and send them. Then all steps succeed; a parse item appears.
Expected: recorded in the milestone evidence with device, OS and browser versions. Done in three steps: sign-in part at M1.1 exit (G2-01; until R-005 clears the invited test user is the Resend account owner's mailbox, so T-058 must start in M1.0), upload and photo part at M1.3 exit, full at M1.6 and the release.
Automated in: manual checklist (tests/smoke/real-device.md, filled during build)

### 8.2 Language

TC-020 Translation completeness
Covers: BR-005, FE-001/AC1
Level: unit · Priority: P1
Given the VI and EN message catalogues. When compared. Then both contain the same keys, no value is empty, no value is identical across languages except a whitelisted set (brand, codes), and every backend error code and FAILED reason (`FILE_UNREADABLE`, `PARSER_ERROR`, `NAME_MISSING`, `CONTACT_MISSING`, `LINK_INVALID`, `LAST_ADMIN`, `VERSION_CONFLICT`, `DUPLICATE_DECISION_REQUIRED`) has `message_vi` and `message_en`. VI text must be NFC and contain diacritics (a check against ASCII-only Vietnamese).
Expected: zero missing keys.
Automated in: (filled during build)

TC-021 E2E: first visit in Vietnamese; switching to English changes all labels; the choice follows the account
Covers: FE-001/AC1, BR-005, INT-011.1
Level: e2e · Priority: P1
Given a new browser profile. When first visiting then no stored preference: UI is Vietnamese. Switch to English on the talent list, a profile, the upload page, the failed list (reason texts) and an error toast. Then no Vietnamese string remains (scan visible text against the VI catalogue). Sign in from a second browser context as the same user: English is shown. `updateMyPreferences` is called once per switch.
Expected: preference stored on the account.
Automated in: tests/e2e/specs/m1.1/language.spec.ts (`@M1.1 @INT-011`; scan against apps/frontend/messages via tests/e2e/src/catalogue.ts; M1.1 pages; later milestones add the talent, upload and failed pages). Written red in T-013.

### 8.3 Talents (M1.2; delete and usage M1.5)

TC-022 Related records: a talent holds several of each
Covers: BE-010/AC1, BR-010
Level: integration (real Postgres) · Priority: P0
Given a talent. When saved with 3 contacts (2 phones, 1 email, one primary phone), 3 experiences, 2 educations, 5 skills (all four categories), 2 items (certificate, award), 2 consents, 2 applications. Then reading returns all of them; deleting one child leaves the others; constraints reject two primary phones, a contact without a type, and an education level outside the enum.
Expected: schema matches BE-010 statement.
Automated in: (filled during build)

TC-023 No fields for hobbies, bank, social-insurance or health data
Covers: BE-010/AC2, NFR-005
Level: integration + contract · Priority: P0
Given the migrated schema and `openapi.yaml`. When scanning table and column names and schema property names for `hobb*`, `bank*`, `account_no`, `insurance*`, `social*`, `health*`, `eyesight*`, `myopia*`. Then none exist. Sending these as extra fields in `createTalent` is rejected or ignored and never stored. The parser's `ParseResult` schema has no such field and a synthetic CV with a "Hobbies" section yields none (TC-075).
Expected: forbidden-field list kept in one file so it can grow.
Automated in: (filled during build)

TC-024 Consent withdrawal sets status, keeps history, shows banner data
Covers: BE-010/AC4, BR-012
Level: integration · Priority: P0
Given a talent with consent `given`. When a withdrawal (date, note) is recorded. Then consent status is `withdrawn`, the original consent row (granted date, source) is still present, withdrawn date and note are stored, the history shows the change, and no data is deleted or scheduled for deletion.
Expected: withdrawal is non-destructive in M1.
Automated in: (filled during build)

TC-025 Status and channel values: bilingual, hide not delete
Covers: BE-010/AC5, BR-015
Level: integration · Priority: P1
Given the seeded lists (7 statuses, 7 channels, as in Q-043) each with VI and EN labels. When an Admin renames and hides a value used by an application, then tries to delete it. Then rename and hide succeed (the application still shows its value), delete is refused; an unused value can be hidden; hidden values do not appear in pickers for new applications but still display on old ones.
Expected: seed equals the Q-043 lists exactly.
Automated in: (filled during build)

TC-026 Province picker has the official post-2025 list
Covers: BE-010/AC5, BR-015
Level: integration · Priority: P1
Given the seeded provinces. When listed. Then the count and names equal the official list cited in the seed's source comment. The expected count is 34 provinces and cities after the 2025 merger; this figure comes from public sources, not from the requirements, and must be verified against the official document that the seed cites (open point for Agent 3/CTO). Old names (e.g. a province that was merged) are absent; names with diacritics are NFC.
Expected: seed matches the cited source.
Automated in: (filled during build)

TC-027 Consent is recorded on manual create and defaults to the job portal
Covers: BE-010/AC1, BR-012, FE-012/AC1
Level: integration · Priority: P1
Given manual creation without choosing a source, then with source `email`. Then a consent row (purpose `recruitment`, chosen source, granted date today) exists and consent status is `given`; `unknown` can never be produced by M1 flows (only by the later migration).
Expected: consent rules of BE-010 hold.
Automated in: (filled during build)

TC-028 Review status `unchecked` exists but M1 flows never create it
Covers: BE-010/AC3, BR-013
Level: integration · Priority: P1
Given the schema. When inserting a talent directly with `unchecked`. Then it is accepted and listed under the filter `unchecked` (TC-037). Talents created by approval (TC-077), merge and manual entry are `checked`.
Expected: the field supports the later migration; M1 creates only `checked`.
Automated in: (filled during build)

TC-029 Phone normalisation, table-driven
Covers: BE-011/AC1, BE-011/AC2
Level: unit · Priority: P0
Given the cases from the generator (spec §7.4): `0901 234 567`, `901234567`, `+84901234567`, `0901.234.567`, `'0901234567`, `84901234567`, number stored as a numeric cell `901234567`; legacy 11-digit prefixes (all 2018 conversions, e.g. `0162xxxxxxx` to `+8432xxxxxxx`); landlines; invalid lengths; empty. Then the first three give the same E.164 value; every legacy case maps per the table; invalid input yields "no valid phone" without throwing.
Expected: the full legacy table is a fixture; its source must be confirmed (requirement text gives only one example).
Automated in: (filled during build)

TC-030 Email and Unicode normalisation
Covers: BE-011/AC3
Level: unit · Priority: P0
Given `Nguyễn` in NFD, `Đức`, `ĐỨC`, `Đỗ Thị Hồng`, emails with spaces and capitals. When normalised and stored. Then names are NFC (byte-compare), `Đ`/`đ` are unchanged (they have no decomposition), emails are trimmed and lower-cased; round trip through the API and the database keeps NFC.
Expected: no NFD string is ever stored; property test over generated names.
Automated in: (filled during build)

TC-031 Talent create, read, update with history; a Recruiter edits another's talent
Covers: BE-012/AC1, INT-004.2, INT-004.3, BR-003
Level: integration · Priority: P0
Given talent T owned by recruiter R1. When R2 edits the headline and adds a phone. Then saved; History lists R2, time, field, old and new value for each change; the owner is still R1. Editing a phone or email to a value that another talent already has is saved **without** a duplicate check or block (Q-053, D-22: the gate exists only for create, approval and manual resolution).
Expected: one history row per changed field.
Automated in: (filled during build)

TC-032 Owner reassignment is recorded
Covers: BE-012/AC2
Level: integration · Priority: P1
Given T owned by R1. When R2 reassigns to R3. Then owner is R3 and history shows "owner: R1 to R3" by R2. The creator of a manual talent and the approver of an upload are set as owner by default.
Expected: BE-012 / Q-034 owner rule.
Automated in: (filled during build)

TC-033 Concurrent edit gets 409 `VERSION_CONFLICT`
Covers: BE-012/AC3, INT-004.3x, INT-004.3→INT-004.3x
Level: integration · Priority: P0
Given two users load T at version v. When both save; run also as two truly parallel requests. Then exactly one succeeds (version v+1), the other gets 409 `VERSION_CONFLICT` and nothing of its changes is applied.
Expected: no lost update.
Automated in: (filled during build)

TC-034 Manual create with an existing phone or email requires a decision
Covers: BE-012/AC4, INT-005.1, INT-005.1d, INT-005.2, INT-005.1→INT-005.1d, INT-005.1d→INT-005.2, BE-035/AC1
Level: integration · Priority: P0
Given T with phone P. When `createTalent` with phone `0901 234 567` (same E.164 as P). Then 409 `DUPLICATE_DECISION_REQUIRED` listing T; nothing created. A retry with `duplicateDecision=keep separate` returns 201 with two talents; with `merge into T` no second talent exists and history records the merge. Matching on email is case-insensitive; matching only on name does not trigger.
Expected: both decisions work; a talent matching two existing ones lists both.
Automated in: (filled during build)

TC-035 List: pagination, sort by last update, review-status filter
Covers: BE-013 (statement), INT-004.1
Level: integration · Priority: P0
Given 120 talents with different update times and both review statuses. When `listTalents` is called as `POST /api/v1/talents/search` with body `{page, pageSize, reviewStatus}` and an empty `q`, with and without `reviewStatus` (there is no `GET /talents`; sort is fixed to last update descending). Then order is last update descending, `total` is correct, pages do not overlap or skip, a talent updated moves to the top, page beyond the end returns an empty page.
Expected: stable ordering with ties broken deterministically.
Automated in: (filled during build)

TC-036 Search: diacritics, `đ`, phone formats, email
Covers: BE-013/AC1, BE-013/AC2
Level: integration (real Postgres with the production search setup) · Priority: P0
Given `Nguyễn Văn A`, `Đức`, `Đặng Thị Đào`, `Dương`. When searching with `POST /api/v1/talents/search` and body `{q, reviewStatus, page, pageSize}` (operationId `listTalents`; plan 12.2 #7) for `nguyen van a`, `Nguyễn văn a`, `NGUYEN`, `duc`, `Đức`, `dang thi dao`, `duong`, a phone as `0901234567`, `+84901234567`, `901 234 567`, an email in capitals, and an NFD-typed `Nguyễn`. Then each finds the right talent and only matching ones; the search text travels in the request body and never in the URL (TC-126); empty query lists all; special characters (`%`, `_`, `'`, `\`) do not break or inject. A talent with a legacy-form phone stored as E.164 is found by its new form.
Expected: search does not depend on the client's Unicode form; `đ` is folded explicitly (extensions such as unaccent do not fold it by default; verify on the Neon version in use).
Automated in: (filled during build)

TC-037 E2E: find, open and edit a talent
Covers: INT-004.1, INT-004.2, INT-004.3, INT-004.3x, INT-004.3→INT-004.3x, INT-004.5→INT-004.3, INT-004.3x→INT-004.2, FE-010/AC1, FE-010/AC2, FE-011/AC2, FE-011/AC3, FE-011/AC5
Level: e2e · Priority: P0
Given 30 seeded talents. When the user opens the list (table shows name, headline, primary phone, primary email, province, owner, review status, last updated: AC1), types `duc` in the one search box, filters `unchecked`, opens a talent, edits a field, adds an experience entry, removes a skill, reassigns the owner, saves; opens the History tab. In a second browser context another user saves the same talent first; the first user saves and sees "This talent was changed by <user>. Reload to see their changes." and can reload.
Expected: states: loading, empty list (search with no result), error (backend stopped), permission-denied (expired session) each shown.
Automated in: tests/e2e/specs/m1.2/talent-list.spec.ts (list, search `nguyen van a` / `duc` / phone / e-mail, review filter, empty and error states) and tests/e2e/specs/m1.2/talent-edit.spec.ts (edit, add/remove, owner, 3x conflict + reload, history); `@M1.2 @INT-004`; fixtures `makeE2eTalents` in tests/tools/synthdata/src/e2e-talents.ts. Written red in T-021. The expired-session state is TC-129.

TC-038 E2E: profile layout, repeating groups and consent withdrawal banner
Covers: FE-011/AC1, FE-011/AC2, FE-011/AC6, BR-012
Level: e2e · Priority: P1
Given a talent with data in every group. When opened. Then groups appear: basics, contacts, experience, education, skills, certificates/awards, self-introduction, consent, applications (position, date, channel, status, CV link). Add, edit and remove entries in each repeating group. Record a withdrawal (date + note): the "consent withdrawn" banner appears and persists after reload.
Expected: all groups present, banner shown.
Automated in: tests/e2e/specs/m1.2/talent-edit.spec.ts (`@M1.2 @INT-004`: groups, add/edit/remove in each repeating group, withdrawal banner on a fresh load). Written red in T-021.

TC-039 E2E: create a talent manually, with the duplicate panel
Covers: INT-005.1, INT-005.1d, INT-005.2, INT-005.1→INT-005.1d, INT-005.1d→INT-005.2, FE-012/AC1, FE-012/AC2
Level: e2e · Priority: P0
Given talent T with a phone. When the user opens "Create talent" (empty form, same layout as the profile: AC1), fills a name and the same phone in another format, and saves. Then the duplicate panel (same component as in the review screen) lists T before anything is saved (AC2); choose keep separate; the second talent appears in the list.
Expected: the sequence of calls is `createTalent` (409) then `createTalent` with decision (201).
Automated in: tests/e2e/specs/m1.2/create-talent.spec.ts (`@M1.2 @INT-005`: 409 → panel → KEEP_SEPARATE 201). Written red in T-021.

TC-040 Permanent delete removes all personal data, files and history values
Covers: BE-014/AC1, INT-009.2, INT-009.3
Level: integration (Postgres + storage stub) · Priority: P0
Given a talent with contacts, experiences, consents, 2 applications with 2 CV files in storage, a linked parse item, and 5 history rows with old/new values. When an Admin deletes it. Then no row in any table contains the talent's ID or any of its unique canary values (a generic scan of all tables and the audit log for the canary strings); both storage objects are gone; the parse item is gone; the audit log has one entry with action, talent ID, actor and time and nothing else; a Recruiter attempt gets 403 and changes nothing. **Failure (CTO #41):** the storage deletes run inside the database transaction and there is no outbox retry. When storage fails on the 2nd CV file, or is slower than the storage deadline, or the transaction times out, the answer is **503 `SERVICE_UNAVAILABLE`** (`details.retryable = true`, `Retry-After: 60`), never 204 or 500; the transaction rolls back, so every row of the talent is intact, with no deletion audit entry and nothing queued for later; the talent is never reported deleted while a file remains. Files deleted before the failure are already gone (the surviving talent has lost them). Repeating the call completes the deletion (204). Other business writes are not blocked while storage is being called.
Expected: zero remaining canary hits in database and storage.
Automated in: apps/backend/src/talents/delete-talent.int-spec.ts (`describe('TC-040: ...')`; `pnpm --filter @tahub/backend test:int -- delete-talent`). It does not assert which earlier files a surviving talent has lost. Deletion on the real R2 bucket: TC-093 (staging).

TC-041 E2E: Admin permanently deletes a talent
Covers: INT-009.1, FE-011/AC4, BR-002
Level: e2e · Priority: P0
Given an Admin and a Recruiter on the same talent. When the Recruiter opens the profile: no "Delete permanently". The Admin opens it, presses the button, sees a confirmation (cancel keeps the talent), confirms. Then the app returns to the list (204) and the talent is not found by name, phone or direct URL.
A delete answered with 503 (CTO #41) is not a deletion: the talent stays and the screen does not report it deleted.
Expected: INT-009.2 and INT-009.3 are proven by TC-040; this TC proves INT-009.1.
Automated in: tests/e2e/specs/m1.5/delete-talent.spec.ts (`@M1.5 @INT-009`: Recruiter has no button and gets 403; Admin cancel, typed confirmation, 204, not found by e-mail, phone, name or URL). Selectors: tests/e2e/src/admin.ts. Written red in T-048. The 503 path is not driven in the browser run: server side TC-040; dialog apps/frontend/src/features/talents/profile/delete-talent.test.tsx ("a failure stays in the dialog with the server message; nothing navigates", "503: shows the banner and retries once after Retry-After (FE-020 AC7)").

TC-042 Backups still holding deleted data expire within 7 days
Covers: BE-014/AC1, BE-045/AC1
Level: integration (injected clock, scratch database) · Priority: P0
Given a daily dump taken before a talent deletion (contains the canary) and dumps taken after. When the clock advances 7 days after the deletion and the backup job runs daily. Then the pre-deletion dump is deleted by day 7 at the latest and no remaining dump contains the canary (restore the oldest remaining dump into a scratch database and scan).
Expected: personal data lives in backups at most 7 days after deletion, while nightly dumps are not skipped. The combined case with skipped nights (egress above 90%) is TC-138 (e)-(k) and TC-151 (Q-058, BE-045 AC4: after the forced dump succeeds every dump 7 days old or older is deleted; the residual gap that was open point 11.2 #19 is closed in rev 5).
Automated in: tests/e2e/integration/backup.test.ts (with TC-151: the long stretch and the nightly case; `pnpm --filter @tahub/e2e test:jobs`). Written red in T-048.

### 8.4 Positions, value lists, settings

TC-043 Position seed has every code and meaning of Q-011
Covers: BE-020/AC1, BR-011
Level: integration · Priority: P1
Given the seed and the fixture `tests/fixtures/q011-codes.json` transcribed from answers-log Q-011 (7 level codes, 13 department codes, meanings in Vietnamese). When compared. Then every code and meaning is present, with exact spelling including `ATLĐ` (with Đ), `C&B`, `KY SU`; no extra code unless added by an Admin.
Expected: the fixture is the one reviewed by the CTO against the answers log.
Automated in: expected codes in tests/fixtures/q011-codes.json (checked against answers-log Q-011 when written); the comparison is apps/backend/src/talents/seeds.int-spec.ts (T-022), to read the fixture instead of its inline copy (request to the backend).

TC-044 Position without a department code and with a free title
Covers: BE-020/AC2, FE-030/AC1
Level: integration · Priority: P1
Given an Admin. When creating `QL` + no department + title "QL KHO VẬN". Then it is stored as "unmapped" and selectable; a Recruiter cannot add or edit (403).
Expected: duplicates of the same triple are refused or merged consistently.
Automated in: (filled during build)

TC-045 E2E: positions and value lists
Covers: INT-010.1, INT-010.2, INT-010.3, FE-030/AC1, FE-040/AC1
Level: e2e · Priority: P1
Given an Admin and a Recruiter. When the Recruiter opens the position picker (everyone can pick; the window of `INT-010.1` is the picker or catalogue page itself, and `listPositions` is `ambient: true`, so the same call inside other steps is not tested here but in TC-134). The Admin adds a free-title position, edits one, renames and hides a status and a channel (VI and EN label each); tries to delete a value in use (not offered or refused). Then pickers reflect the changes; the Recruiter has no edit controls.
Expected: `listPositions` (in its own window), `upsertPosition`, `updateValueList` observed.
Automated in: tests/e2e/specs/m1.2/catalogues.spec.ts (`@M1.2 @INT-010`: Admin positions and lists, pickers follow; Recruiter read-only + 403s). Written red in T-021.

TC-046 Usage indicator: numbers and the 80% warning
Covers: BE-044/AC1, FE-040/AC2, INT-011.2
Level: integration + e2e · Priority: P1
Given a usage-provider stub and **configured** limits (database 1 GB as for Neon Free today, file storage 10 GB; the same test runs again with the database limit configured to 2 GB to prove that no limit is a constant, Q-053). When used sizes are 79.9%, 80.0% and 95%. Then `getUsage` returns both sizes and limits (including backup size, BE-045), the settings page shows both and turns to warning at 80.0% and above, not at 79.9%; a Recruiter gets 403 and no menu item; if the provider fails, the page shows an error state, not zero.
Expected: warning boundary exact.
Automated in: tests/e2e/specs/m1.5/usage.spec.ts (`@M1.5 @INT-011`, UI half: real getUsage, warning 79.9% / 80.0% / 95% and error state with a stubbed answer, Recruiter 403; written red in T-048). The backend half (boundary of the numbers, a second configured limit) is written with T-051 (filled during build).

TC-047 Real usage sources match the providers' consoles (database, R2, Neon egress and CU-hours)
Covers: BE-044/AC1, BE-044/AC2
Level: smoke-real · Priority: P1
Given staging with a known amount of data, and the Neon API source named in ADR-0012 (`GET /projects/{id}`, fields `data_transfer_bytes` and `compute_time_seconds`; plan spike T-068). When (a) the database size and R2 size shown by the usage indicator are compared with the Neon console and the R2 dashboard, and (b) the Neon API egress and CU-hour figures that the `tahub-ops` job reads (its `ops/neon-usage.json`, which the backup job also uses) are compared with the Neon console, once a day over **one week** of normal staging use (including the nightly dump) and on the release candidate. Then (a) and (b) agree within 5% (P-11) on every comparison; if the API source is not usable (T-068 outcome), the documented fallback (weekly manual console check) is exercised and recorded instead, and the alert logic of TC-124 is shown to read the same figure.
Expected: the indicator and the 70% alert are not off by a factor, because they read the same numbers the provider bills by.
Automated in: manual checklist + tests/smoke/ (filled during build)

### 8.5 CV upload, parsing, review (M1.3; review and resolve M1.4)

TC-048 Duplicate file (same SHA-256) creates no new parse item
Covers: BE-030/AC1, INT-006.4s, INT-006.4→INT-006.4s
Level: integration (storage stub) · Priority: P0
Given a CV already uploaded (item I, possibly already approved into talent T). When the identical bytes are uploaded again by another user, then once more while I is still `PROCESSING`. Then `completeCvUpload` returns 200 pointing to I (or T), no new parse item or job exists, and the incoming object is deleted. A file differing by one byte is treated as new.
Expected: one item per SHA-256; zero leftover incoming objects.
Automated in: (filled during build)

TC-049 CV files are downloadable only through short-lived signed links for signed-in users
Covers: BE-030/AC2, INT-007.3, INT-008.2
Level: integration · Priority: P0
Given a CV file. When `getCvFileLink` is called without a session (401), with a session (link returned). Then the link works until its expiry and fails after it (injected clock or short TTL config); the link cannot be used for another object (path swap fails); the storage URL itself without a signature returns 403; the link TTL is at most the value fixed by the ADR (5 minutes, P-09). A missing file yields the "cannot be previewed" result instead of a broken link.
Expected: no public URL to any CV exists.
Automated in: M1.6: tests/e2e/specs/security/signed-urls.clock.spec.ts (desktop-chrome-clock: unsigned URL 403, another key, other type, other method, edited expiry, download link dead after 5 min, upload link after 10 min); missing file: M1.4 (TC-090). Still to run on staging: the same on real R2.

TC-050 Over-size upload is rejected and leaves nothing behind
Covers: BE-030/AC3, INT-006.2x, INT-006.2→INT-006.2x, NFR-006
Level: integration (storage stub + real storage in smoke) · Priority: P0
Given limits of 10 MB per file. When `createCvUpload` declares 10 MB + 1 byte: 400 with the specific code `UPLOAD_TOO_LARGE` (never the generic `VALIDATION_FAILED`; the request schema has no maximum that would pre-empt it, G2-19, plan 12.2 #6) and no upload target. When a client declares 1 MB but uploads 12 MB: the signed URL refuses it if the storage supports a size condition, otherwise `completeCvUpload` rejects with 400 `UPLOAD_TOO_LARGE` (stored size) and deletes the incoming object (the mechanism is settled in the upload ADR; the TC asserts the outcome whichever it is). Exactly 10 MB (10,485,760 bytes) is accepted. Each photo is checked on its own; a 3-photo capture whose combined size exceeds 10 MB is accepted (BE-030).
Expected: boundary exact; no object remains after rejection.
Automated in: (filled during build)

TC-051 Real file type is checked by magic bytes; wrong types never become CV files
Covers: BE-030/AC3, INT-006.4r, INT-006.4→INT-006.4r
Level: integration · Priority: P0
Given an `.exe`, an HTML file, a ZIP and a text file each renamed to `cv.pdf` / `cv.jpg` with a PDF/JPEG content type, and a real PDF named `cv.txt`. When uploaded and completed. Then the fakes get 400 `UPLOAD_TYPE_NOT_ALLOWED` and their incoming objects are deleted and no CV file or parse item exists; the real PDF named `cv.txt` is accepted by content (documented behaviour) or rejected consistently with the allowed-extension rule chosen in the ADR; the stored type is always the detected one.
Expected: decision based on bytes, not on name or declared type.
Automated in: apps/backend/src/uploads/uploads.int-spec.ts; end to end tests/e2e/specs/security/upload-abuse.spec.ts (ZIP as DOCX, HTML as PDF, PDF as JPEG photo: 400 and parts deleted; a real PDF named cv.txt is accepted by content and stored as .pdf); FE-020 message: M1.3 upload.spec.ts (TC-085).

TC-052 Duplicate, rejected and abandoned incoming objects are removed
Covers: BE-030/AC5
Level: integration (injected clock) · Priority: P1
Given incoming objects from (a) a duplicate, (b) a rejected file, (c) an upload whose `completeCvUpload` is never called. When the clean-up job runs at T+23h59m and, hourly, up to T+25h (the hourly sweep makes "gone within 25 h" the confirmed tolerance, D-03, Q-053). Then (a) and (b) are gone immediately, (c) is kept until 24 h and is gone at the first sweep after 24 h and no later than 25 h; a completed upload is never removed by the job; the job is idempotent.
Expected: no incoming object remains.
Automated in: case (c) end to end: tests/e2e/specs/m1.3/maintenance.clock.spec.ts (`@M1.3 @INT-014`, clock project; needs the `/__test/maintenance` hook); (a), (b) and the storage check: backend integration (T-034/T-041).

TC-053 Three photos become one 3-page PDF in the chosen order
Covers: BE-030/AC4, BR-014
Level: integration · Priority: P0
Given 3 synthetic page photos marked "PAGE 1/2/3" with distinct text, submitted in the order 2,1,3 as one capture. When completed. Then the **API** (not the worker; Q-050) combines them into one CV file (PDF) with exactly 3 pages in the submitted order (page text order checked by text/OCR), one parse item exists, and the parser sees a single document; the stored file is the combined PDF and its SHA-256 is the file identity (TC-128); a capture of 11 photos is rejected (page limit 10; Default (Agent 1)); 1 photo works. The combine step is the HEIC/PNG/JPEG decoder inside the public API, so it runs under the pixel, time and memory caps of ADR-0011 (TC-073, TC-123).
Expected: one capture = one CV file = one parse item.
Automated in: (filled during build)

TC-054 Photo processing: orientation, HEIC, downscale
Covers: BE-030 (statement), BE-031 (statement)
Level: integration · Priority: P1
Given synthetic photos with EXIF orientation 1, 3, 6 and 8, a HEIC file, a 12-megapixel JPEG and a PNG. When processed. Then pages are upright before OCR (the parse of the rotated photos yields the same fields as the upright one), HEIC converts to JPEG, the stored image is smaller than the original and still readable (OCR result of the downscaled copy meets the photo benchmark), and no EXIF GPS data remains in stored files.
Expected: phone-camera files parse like scans.
Automated in: (filled during build)

TC-055 Allowed file types
Covers: BE-030 (statement), FE-020/AC1
Level: integration + e2e · Priority: P1
Given PDF, DOC, DOCX, JPEG, PNG, HEIC samples and GIF, WEBP, XLSX, ZIP samples. When `createCvUpload` is called and the desktop chooser/drag-drop is used. Then the first six are accepted and the others get 400 `UPLOAD_TYPE_NOT_ALLOWED` with a bilingual message (never `VALIDATION_FAILED`); a file declared as PDF whose magic bytes say otherwise passes `createCvUpload` and gets 400 `UPLOAD_TYPE_NOT_ALLOWED` at `completeCvUpload`; 11 photos in one capture, or two files in a `document` upload, get 400 `TOO_MANY_PAGES`, 10 photos are accepted; a HEIC that the browser reports as `image/heif` or with an empty `File.type` is accepted (the type is then taken from the extension and the magic bytes decide; G2-19); drag-and-drop of several files starts one upload each; each file over 10 MB shows an error naming the file.
Expected: list equals BE-030 exactly (WEBP is not allowed; confirm with CTO if phones produce it).
Automated in: tests/integration/ and tests/e2e/ (filled during build)

TC-056 Consent source defaults to "Job portal" and can be changed
Covers: FE-020/AC3, BR-012
Level: e2e · Priority: P1
Given the upload page. When opened. Then consent source shows "Job portal". Change it to "Email", upload, approve (TC-086). Then the stored consent has source `email`; with no change, `job_portal`; `createCvUpload` carries `consentSource`.
Expected: no upload path without a consent source.
Automated in: tests/e2e/ (filled during build)

TC-057 Text-layer extraction on single- and two-column CVs
Covers: BE-031 (statement), BR-009
Level: unit/integration (synthetic corpus) · Priority: P0
Given synthetic PDFs from the generator: single column, two-column sidebar, ATS-style, VI with diacritics, EN, mixed. When parsed. Then name, phones, emails, birth date, address and sections are extracted; in two-column files the sidebar contact data is not interleaved into experience entries (an experience bullet never contains the sidebar's phone or email); extracted text is NFC.
Expected: per-field accuracy reported by TC-060; this TC checks the layout cases individually.
Automated in: (filled during build)

TC-058 OCR for photos and pages without a text layer
Covers: BE-031 (statement)
Level: integration (real Tesseract, Vietnamese + English) · Priority: P0
Given a scanned synthetic CV (no text layer), a mixed PDF (page 1 text, page 2 image) and a photo. When parsed. Then OCR is applied only to pages without text; diacritics survive (`Nguyễn`, `Đặng`); the Vietnamese and English language models are both installed in the deployed image (check `tesseract --list-langs`).
Expected: OCR runs inside the same container image as production.
Automated in: (filled during build)

TC-059 DOC and DOCX are converted and parsed
Covers: BE-031 (statement), BE-030 (statement)
Level: integration · Priority: P1
Given synthetic DOC and DOCX CVs (with a table layout and with VI text). When parsed. Then they convert to PDF and yield the same fields as the PDF twin of the same content; a corrupt DOCX gives `FILE_UNREADABLE`.
Expected: parity with the PDF twin within the tolerance of TC-060.
Automated in: (filled during build)

TC-060 Synthetic parser accuracy benchmark (regression gate)
Covers: BE-031/AC1, BE-031 (statement)
Level: benchmark (CI, synthetic labelled set) · Priority: P0
Given the labelled synthetic set (spec §7: 500 CVs across layouts, languages, scan and text, with ground-truth JSON). When the parser runs. Then the report gives per-field precision and recall (name, phone, email, birth date, address, experience count, education count, skills) and the rates of BE-031 AC1: phone or email found, name + contact found, FAILED. Gate (P-01, approved): the same three thresholds as BE-031 AC1 (95 / 85 / 12) must hold on the synthetic set, and no metric may drop by more than 1 percentage point against the last committed baseline. The agreed numbers for real CVs are measured by TC-063.
Expected: committed baseline file `tests/benchmarks/synthetic/baseline.synthetic.json` (aggregates only, synthetic data; path as in the plan, T-064).
Automated in: `pnpm benchmark:synthetic` (tests/e2e/src/benchmark/synthetic.ts: 500 items generated on demand and cached under test-results/benchmark/, run black box through the backend API; gate unit-tested in tests/e2e/test/benchmark-gate.test.ts; `--parser fixed` shows a broken parser failing). Fields scored: name, phone, email, birth date (precision/recall), experience and education counts (exact-count accuracy). Address and skills are not scored yet: truth.json has no address or skill list (generator follow-up).

TC-061 A second parser implementation is selected by configuration only
Covers: BE-031/AC3, BR-009
Level: integration · Priority: P1
Given the parser interface `parse(file) to ParseResult` and a stub implementation (also used by TC-067). When the configuration key is changed and the service restarted. Then the stub is used with no code change and the result schema is the same; an unknown value fails the startup with a clear message.
Expected: swap = configuration only; the same contract test runs against both implementations.
Automated in: (filled during build)

TC-062 Photo benchmark: 20 photos of printed synthetic CVs
Covers: BE-031/AC2
Level: benchmark (physical photos, synthetic content) · Priority: P1
Given 20 phone photos of printed synthetic CVs (made once by the team, different phones, lighting, angles, 1 to 2 pages, VI and EN; synthetic content only, so the files may be committed). When parsed. Then phone or email is found in at least 16 of 20 (80%, BE-031 AC2). Each result is listed per photo with the reason code when missing.
Expected: at least 80%. Photos are the only manual fixture; they are versioned, so the number is repeatable.
Automated in: tests/benchmarks/photos/ (filled during build)

TC-063 Real-CV benchmark on 300 CVs (local only, aggregate numbers only)
Covers: BE-031/AC1, BR-009
Level: benchmark (local, manual run by the user or CTO) · Priority: P0
Given the procedure in section 7.6 (sample drawn by a recorded seed; run on the user's machine; nothing but fixed-schema numbers written). When run on the 300 real CVs of sample B (BE-031 AC1). Then phone or email found at least 95%, name + contact found at least 85%, FAILED at most 12%, and the aggregate JSON passes the "aggregates only" guard (TC-120).
Expected: first run on sample A at the M1.3 exit (earliest slice with the parser and the runner; reported, not yet a gate), gate run on **sample B** at M1.6 and again for the release if the parser changed. Result file `docs/test/benchmark-results/real-cv-<date>.json` (the only result format, section 7.6) holds only numbers.
Automated in: tests/benchmarks/real-cv/ (script; run locally, never in CI)

TC-064 Password-protected PDF fails as `FILE_UNREADABLE`
Covers: BE-032/AC1
Level: integration · Priority: P0
Given a synthetic PDF encrypted with a user password. When parsed. Then the item is `FAILED` with reason `FILE_UNREADABLE`, VI and EN messages exist, no talent is created.
Expected: reason code and messages exact.
Automated in: (filled during build)

TC-065 Readable CV without name or without contact
Covers: BE-032/AC2, BR-007
Level: integration · Priority: P0
Given synthetic CVs: (a) readable, no phone and no email; (b) readable, no name; (c) neither name nor contact; (d) phone only; (e) email only. When parsed. Then (a) is `FAILED` / `CONTACT_MISSING`; (b) `FAILED` / `NAME_MISSING`; (c) both reasons are stored and shown; (d) and (e) are `PARSED`.
Expected: all applicable reasons recorded, in the detail Q-018/Q-021 asked for.
Automated in: (filled during build)

TC-066 `FILE_UNREADABLE` thresholds and corrupt files
Covers: BE-032 (statement), BR-007
Level: integration · Priority: P1
Given a truncated PDF, a zero-byte file, a blurry image whose OCR gives 29 readable words, one giving 30, and one with mean confidence 49 and one with 50. When parsed. Then corrupt and empty files, 29 words and confidence 49 give `FILE_UNREADABLE`; 30 words and confidence 50 do not (they go on to name/contact checks). The meaning of "readable word" is not defined in the requirements; the approved reading is a token of at least 2 letters (P-13).
Expected: boundaries exact (thresholds are Default (Agent 1) values).
Automated in: (filled during build)

TC-067 An item stuck in `PROCESSING` for 5 minutes becomes `FAILED` / `PARSER_ERROR`
Covers: BE-032/AC3, INT-006.5
Level: integration (stub parser that hangs; injected clock) · Priority: P0
Given a parse item that never completes (hanging stub parser selected by configuration, TC-061). When the clock passes 4m59s then 5m01s. Then at 4m59s it is still `PROCESSING`; at 5m01s it is `FAILED` / `PARSER_ERROR` and no partial talent, contact or application exists; a late result from the hung job arriving afterwards is ignored.
Expected: nothing partial is stored.
Automated in: (filled during build)

TC-068 Parse result within 60 s for 95% of files
Covers: BE-032 (statement), NFR-006, BE-042/AC1
Level: nonfunctional-load (staging, Cloud Run scale-to-zero) · Priority: P0
Given staging scaled to zero and 100 synthetic uploads (P-02): 80% text-layer PDF, 5% DOC/DOCX, 15% photos and scans, uploaded in a realistic pattern (1 upload every 5 s, plus 10 uploads in one burst, plus first request after idle). The burst is reported on its own (ADR-0009 allows two parallel dispatches, so a burst of 10 queues; G2-14). The time is measured from the `completeCvUpload` response to the first `getParseItem` that is not `PROCESSING` (bytes transfer is outside, because it depends on the phone network; this start point is the approved reading of "within 60 s of upload", P-02). Photo captures are combined in the API during `completeCvUpload` (Q-050), so that response time is recorded for a 10-photo capture and must stay below the platform request limit. Then p95 is at most 60 s; the cold-start case is reported separately; OCR cases are reported separately. **Early smoke at M1.3** with 20 uploads after idle; full run at M1.6.
Expected: p95 at most 60 s (NFR-006, BE-032). If OCR on the free CPU cannot meet it, that is a finding for the CTO, not a number to relax.
Automated in: tests/e2e/src/perf/parse.ts (`pnpm perf:parse`; P-02 mix, burst, first upload, 10-photo capture). Local run: docs/test/perf/ (not the gate). Gate run: staging at scale-to-zero.

TC-069 Parse jobs are idempotent and retried up to 2 times
Covers: BE-042 (statement)
Level: integration (queue adapter fake that redelivers) · Priority: P1
Given a job delivered twice, and a job whose first two attempts crash. When processed. Then a double delivery produces one parse result and one talent draft; with two crashes then success the item is `PARSED`; with three crashes it becomes `FAILED` / `PARSER_ERROR` (retried 2 times, so 3 attempts in total).
Expected: attempts counted exactly; no duplicate drafts.
Automated in: (filled during build)

TC-070 Scale-to-zero: parsing completes after the upload request has returned
Covers: BE-042/AC1, NFR-003
Level: smoke-real (staging on Cloud Run with minimum instances 0, real queue mechanism) · Priority: P0
Given staging idle until the service has scaled to zero (verify instance count 0 in the Cloud Run console or API). When a file is uploaded and the client then closes the page. Then, reading the item later, it is `PARSED` or `FAILED` and the time stamps show completion within 60 s; the service logs show the job ran after the HTTP request had ended.
Expected: removes the "stub" badge from INT-006.5. Repeat 10 times; at least 95% within 60 s. Runs at M1.3 (earliest slice with queue, image and parser) and again in the release run.
Automated in: tests/e2e/src/perf/parse.ts `--tc070 10` (`pnpm perf:parse`): 10 uploads with no request for the item, completion time read from the database. Local run only shows the queue path; instance count 0 and the job log check are manual on staging.

TC-071 Parse job outcomes feed the review queue and the failed list
Covers: INT-006.5, INT-006.5p, INT-006.5f, INT-006.5→INT-006.5p, INT-006.5→INT-006.5f
Level: integration (queue adapter + real Postgres) · Priority: P0
Given an enqueued job for a good CV and one for a bad CV. When run. Then the good one is `PARSED`, includes extracted fields, normalised contacts, and the possible-duplicate matches, and `listParseItems(status=PARSED)` returns it; the bad one is `FAILED` with reasons and appears in `listParseItems(status=FAILED)` only.
Expected: items appear in exactly one list.
Automated in: (filled during build)

TC-072 Upload hardening: macro DOCX and decompression bomb
Covers: BE-043/AC1, NFR-005
Level: security · Priority: P0
Given a synthetic DOCX/DOC with an auto-open macro that writes a canary file, and a zip bomb (a small ZIP/DOCX that expands to several GB; a PDF with a huge declared image size). When processed. Then the macro document converts with macros disabled and the canary file does not exist; the bomb is rejected with `FAILED` / `FILE_UNREADABLE` within the time limit and the process stays under its memory limit (container memory not exceeded, no restart).
Expected: conversion runs in an isolated process with time and memory limits, as BE-043 states.
Automated in: apps/backend/src/parsing/convert-extract.int-spec.ts (macro marker never written, zip limits, page and pixel caps); end to end tests/e2e/specs/security/upload-abuse.spec.ts (clean FAILED verdicts, API stays up). Not observed: container memory and restarts (staging).

TC-073 More upload abuse cases
Covers: BE-043 (statement), BE-030/AC3
Level: security · Priority: P1
Given a polyglot (valid PDF that is also a ZIP), a PDF with JavaScript and an embedded file, an image with a very large dimension (e.g. 60,000 x 60,000 pixels, tiny file) **submitted as a photo capture**, so that it reaches the combine step that now runs inside the API (Q-050), a file name with path traversal and control characters (`../../x`, `a‮b.pdf`), a PDF with 5,000 pages under 10 MB. When processed. Then no code runs, file names never reach the file system or storage keys unsanitised (keys are generated); the pixel bomb is refused by its header (more than 40 megapixels per photo, ADR-0011, kept at 40 in Q-055) **before it is decoded: `completeCvUpload` answers 400 `IMAGE_TOO_LARGE`, the incoming parts are deleted and no CV file or parse item exists**; if a decodable but heavy photo hits the time or memory limit of the isolated child process the answer is 400 `UPLOAD_UNREADABLE` (also deleting the parts, no parse item; Q-056); **the API stays up: while the abuse runs, `getHealth` and `listTalents` keep answering, no instance restart or out-of-memory event is recorded, and requests of other users are unaffected** (the pixel-bomb case that G2-06 found); the 5,000-page PDF ends `FAILED` / `FILE_TOO_LONG` (Q-052). The reason code for a time- or memory-limit hit is settled (Q-056): `FILE_UNREADABLE` on the worker path, no retry (TC-142); 400 `UPLOAD_UNREADABLE` on the API photo path.
Expected: no hang, no crash, no leakage.
Automated in: tests/e2e/specs/security/upload-abuse.spec.ts (oversize, hostile file names, polyglot, PDF with JavaScript and embedded file, 5,000 pages, pixel bomb with health probes); apps/backend/src/uploads/combine/combine.int-spec.ts (pixel cap before decoding). Not observed: instance restarts and out-of-memory events (staging).

TC-074 CV content never appears in logs
Covers: BE-043 (statement), NFR-005
Level: security/privacy · Priority: P0
Given synthetic CVs with unique canary strings (name, phone, email, a sentence) and the logging at its most verbose level used in tests. When uploading, parsing successfully, failing, approving and deleting. Then no log line from the backend, the parser process, the converter process or the queue adapter contains a canary string; error logs for failed parses carry IDs and reason codes only.
Expected: zero canary hits in the captured logs.
Automated in: M1.6: tests/e2e/specs/security/log-canary.spec.ts (canary name, phone, email and a sentence inside the CV; parse, duplicate, failure, approve; backend and Worker logs, which include the in-process parser and converter of the local stack).

TC-075 Hobbies and other unwanted sections are not extracted
Covers: BE-010/AC2, BE-031 (statement)
Level: integration · Priority: P1
Given a synthetic CV with "Sở thích / Hobbies", a bank account line and an insurance number line. When parsed and approved. Then none of this text is in the draft, the talent, the history or the logs.
Expected: data minimisation holds on the parser path.
Automated in: (filled during build)

TC-076 A draft is not talent data until approved; failed items store nothing partial
Covers: BE-033/AC1, BE-032/AC3
Level: integration · Priority: P0
Given a `PARSED` draft and a `FAILED` item. When `listTalents`, search by the draft's name/phone/email and counting rows in talent tables. Then the draft is not found and no talent, contact or application rows exist for either; unapproved drafts remain visible only in the review queue.
Expected: approval gates storage (BR-013).
Automated in: (filled during build)

TC-077 Approval creates talent, consent and application with provenance
Covers: BE-033/AC2, BR-013, BR-006, INT-007.4
Level: integration · Priority: P0
Given a `PARSED` draft and user U. When U approves after editing two fields. Then a talent with review status `checked`, a consent record (chosen source), an application linked to the CV file with the chosen position and channel (both optional: approval without a position or a channel succeeds; status defaults to `New`, applied date to the upload date; D-19, Q-053), owner U, and field provenance "CV parse, approved by U" (edited fields marked as edited) exist; the parse item is `APPROVED`; the audit log records the approval.
Expected: all four objects created in one transaction (a failure in the middle leaves none).
Automated in: (filled during build)

TC-078 Second approval of the same draft returns 409
Covers: BE-033 (statement), INT-007.4v, INT-007.4→INT-007.4v
Level: integration · Priority: P0
Given a draft opened by users A and B. When both approve (also as parallel requests). Then exactly one talent is created; the second gets 409 `VERSION_CONFLICT`.
Expected: no duplicate talent or application.
Automated in: (filled during build)

TC-079 Duplicate check runs again at approval time
Covers: BE-035/AC3, INT-007.4d, INT-007.4→INT-007.4d, INT-007.4d→INT-007.4
Level: integration · Priority: P0
Given a draft with no matches at parse time. When another user creates a talent with the same phone before the draft is approved. Then `approveParseItem` without a decision returns 409 `DUPLICATE_DECISION_REQUIRED` listing it; repeating the call with a decision succeeds.
Expected: nothing is created on the 409.
Automated in: (filled during build)

TC-080 Duplicate lists and merge
Covers: BE-035/AC1, BE-035/AC2, BR-008
Level: integration · Priority: P0
Given talents T1 (phone P1), T2 (email E2) and a draft with P1 and E2. When viewing the draft: both T1 and T2 are listed. Merge into T1 (the one talent TA picks; Q-054, full cases in TC-135) choosing the draft's headline and keeping T1's name. Then T1 has two applications and two CV files, the chosen fields are applied and others are kept, T2 is untouched, history records the merge with the fields taken. "Keep separate" creates a new talent and leaves T1, T2 unchanged. The same applies to FAILED manual entry and manual create.
Expected: merge never deletes data silently; matches by phone/email only.
Automated in: (filled during build)

TC-081 Manual resolution of a FAILED item
Covers: BE-034/AC1, BE-034/AC3, BE-034/AC4, INT-008.3, INT-008.3d, INT-008.3v, INT-008.3→INT-008.3d, INT-008.3d→INT-008.3, INT-008.3→INT-008.3v, BR-007
Level: integration · Priority: P0
Given a `FAILED` item. When a user saves the form: talent and application are created, the item becomes `RESOLVED_MANUALLY` and is no longer in the FAILED list (AC1). When the entered phone matches an existing talent: 409 `DUPLICATE_DECISION_REQUIRED`, then success after a decision (AC3). When another user resolved the item first: 409 `VERSION_CONFLICT`, and nothing is created (AC4). No endpoint exists to discard, retry or replace an item (Q-038; checked in the contract).
Expected: one talent per resolution; the file reference stays on the item.
Automated in: (filled during build)

TC-082 E2E: upload a file on the desktop and follow it to the result
Covers: INT-006.1, INT-006.2, INT-006.3, INT-006.4, INT-006.6, INT-006.6→INT-006.5p, INT-006.6→INT-006.5f, FE-020/AC1, FE-020/AC4, FE-020/AC5, BR-006
Level: e2e · Priority: P0
Given the Resend, storage and queue stubs wired to the real backend. When the user chooses (and separately drags) a synthetic PDF. Then the status shows Processing, then Parsed without a reload (polling every 3 s: AC4; observed calls `createCvUpload`, a storage PUT, `completeCvUpload`, `getParseItem` repeated); uploading the same file again shows the existing item (AC5); a file over 10 MB is blocked in the browser with the file name in the message (AC1).
Expected: spinner, then result; the storage request goes straight to the signed URL, not through the API origin.
Automated in: tests/e2e/specs/m1.3/upload.spec.ts (`@M1.3 @INT-006`: choose and drag, Processing → Parsed, duplicate, > 10 MB blocked in the browser, a no-contact CV → FAILED; all projects). Written red in T-032.

TC-083 E2E mobile: take several photos, reorder, remove, Done
Covers: FE-020/AC2, BE-030/AC4, BR-014, INT-006.1, NFR-008
Level: e2e-mobile (iPhone WebKit and Pixel Chromium profiles) · Priority: P0
Given a phone-sized viewport and synthetic page images fed through the file input (`capture` environment camera attribute checked on the element; fake camera stream for the in-page camera if the design uses `getUserMedia`, pending design). When pressing "Take photos" and adding 4 pages, thumbnails appear; reorder page 3 to 1; remove page 4; press Done. Then one CV with 3 pages in the new order is uploaded and parsed; Back/cancel before Done discards the pending photos without upload.
Expected: the page order on the server equals the thumbnails' order; 44 px minimum touch targets on thumbnails and Done (P-07, TC-117).
Automated in: tests/e2e/specs/m1.3/photos.spec.ts (`@M1.3 @INT-006`, mobile profiles: 4 photos, reorder, remove, Done → 3 pages in order; Cancel; 44 px targets). Written red in T-032.

TC-084 E2E: polling interval and the "still processing" message
Covers: FE-020/AC4
Level: e2e (fake clock) · Priority: P1
Given a parse job held by the queue stub. When 3 s pass, `getParseItem` is called every 3 s (+/- 0.5 s) (the step INT-006.6 is marked `repeat: true`, so the repeated calls are expected, section 10.1); after 2 minutes the screen shows "Still processing, you'll find it in the review or failed list" and polling stops; the item later appears in the correct list. **A 503 while polling (decision #20, FE-020 AC4, Default (CTO)):** with a second run in which `getParseItem` answers 503 `SERVICE_UNAVAILABLE` (with `Retry-After: 60`) at the polls of 9 s and 12 s and then 200 `PROCESSING`, polling **keeps going** (a later poll is sent after each 503; the page does not stop or give up), and the **2-minute limit keeps counting from the first poll: it is neither paused nor restarted by the 503** (the "Still processing" message appears at 2:00 +/- 1 s on the fake clock whether or not 503s happened, and `Retry-After` does not extend it); the 503 on a poll creates no talent, CV file or parse item and does not trigger the upload retry of TC-145. Whether a banner shows during a poll 503 is not specified and is not asserted.
Expected: polling stops after 2 minutes, and a 503 neither stops it nor pauses the count.
Automated in: tests/e2e/specs/m1.3/polling.spec.ts (`@M1.3 @INT-006`, Playwright fake clock; getParseItem held as PROCESSING by route, 503 at polls 3 and 4). Written red in T-032.

TC-085 E2E: rejected uploads and duplicate files
Covers: INT-006.2x, INT-006.2→INT-006.2x, INT-006.4r, INT-006.4→INT-006.4r, INT-006.4s, INT-006.4→INT-006.4s
Level: e2e · Priority: P0
Given the upload page. When choosing a 10.1 MB file; a fake-PDF text file; a previously uploaded file; a file type outside the list (a ZIP); 11 photos in one capture. Then the 10.1 MB file shows the size message from `UPLOAD_TOO_LARGE` (400 at `createCvUpload`), the ZIP shows the message from `UPLOAD_TYPE_NOT_ALLOWED` (400 at `createCvUpload`), the fake PDF passes the first call and shows the same type message after completion (real type rejected, `UPLOAD_TYPE_NOT_ALLOWED` at `completeCvUpload`), the 11 photos show the message from `TOO_MANY_PAGES` (or the page prevents an 11th photo, TC-083), the previously uploaded file shows the existing item or talent (200 `DUPLICATE_FILE`); none creates a new parse item. Each message is a catalogue entry for the specific code in Vietnamese and English, not the generic validation text. The over-40-MP photo (`IMAGE_TOO_LARGE`) has its own TC-144.
Expected: errors in the user's language and specific to the cause; no spinner stuck.
Automated in: tests/e2e/specs/m1.3/upload.spec.ts (ZIP 2x, fake PDF 4r, duplicate 4s) and tests/e2e/specs/m1.3/photos.spec.ts (11th photo). Written red in T-032.

TC-086 E2E: review queue and approval
Covers: INT-007.1, INT-007.2, INT-007.3, INT-007.4, FE-021/AC1, FE-021/AC2, BR-006
Level: e2e · Priority: P0
Given 3 `PARSED` drafts. When the user opens the queue (newest first: AC1), opens one (CV preview on one side, fields and consent on the other: AC2), edits the name, presses Approve. Then the draft leaves the queue, the talent appears in the list as `checked` with the edited name, and the preview used a signed link (`getCvFileLink`).
Expected: calls in the order `listParseItems`, `getParseItem`, `getCvFileLink`, `approveParseItem`.
Automated in: tests/e2e/specs/m1.4/review.spec.ts (`@M1.4 @INT-007`: 3 drafts seeded through the upload chain, newest first, preview, edit, approve, call order; desktop and mobile). Written red in T-043.

TC-087 E2E: duplicate panel in review, with merge and keep separate; stale approval
Covers: FE-021/AC3, INT-007.4d, INT-007.4v, INT-007.4→INT-007.4d, INT-007.4d→INT-007.4, INT-007.4→INT-007.4v, INT-007.4v→INT-007.1, BR-008
Level: e2e · Priority: P0
Given a draft that matches 2 talents. When the user presses Approve without a choice: Approve stays blocked or the 409 panel lists both matches. Choose Merge, **pick which of the two talents to merge into** (a required choice with both listed; Q-054), pick fields, approve: merge result as in TC-080 and TC-135, and the other talent is unchanged and still listed. Repeat with Keep separate. Another user approves the same draft first: the user sees a conflict message and the queue refreshes.
Expected: all matches shown; no approval without a decision.
Automated in: tests/e2e/specs/m1.4/review.spec.ts (`@M1.4 @INT-007`: two matches, 4 → 4d → 4 with Merge into the chosen talent, the other unchanged; Keep separate; stale approval by a second user in a second browser context → 4v → Back → INT-007.1). Written red in T-043.

TC-088 E2E: Back leaves the draft in the queue
Covers: INT-007.2b, INT-007.3→INT-007.2b, INT-007.2b→INT-007.1, FE-021/AC2
Level: e2e · Priority: P1
Given a draft. When the user opens it, edits a field and presses Back (no save). Then the draft is still in the queue and the edit is not stored; reopening shows the original values.
Expected: no API write is observed after the open.
Automated in: tests/e2e/specs/m1.4/review.spec.ts (`@M1.4 @INT-007`: open (7.2, 7.3), edit (2b), Back → INT-007.1, no write, reopen shows the original). Written red in T-043.

TC-089 E2E: failed list and manual entry
Covers: INT-008.1, INT-008.2, INT-008.3, FE-022/AC1, FE-022/AC2, FE-022/AC3, BR-007
Level: e2e · Priority: P0
Given FAILED items with reasons `FILE_UNREADABLE`, `CONTACT_MISSING`, `NAME_MISSING` (one with two reasons). When the user opens the list (newest first, reasons in the current language: AC1), opens an item (file preview next to an empty form: AC2), fills it, saves. Then the item disappears from the list and the talent exists; the screen has no discard, retry or replace button (AC3).
Expected: reasons switch language with the language switch.
Automated in: tests/e2e/specs/m1.4/failed.spec.ts (`@M1.4 @INT-008`: FILE_UNREADABLE (encrypted PDF), NAME_MISSING, NAME_MISSING + CONTACT_MISSING, CONTACT_MISSING; newest first; reasons in Vietnamese, then English after INT-011.1; empty form; no discard/retry/replace; save → RESOLVED_MANUALLY). Written red in T-043.

TC-090 E2E: failed item branches: no preview, duplicate panel, resolved by someone else
Covers: FE-022/AC4, FE-022/AC5, BE-034/AC2, INT-008.3d, INT-008.3v, INT-008.3→INT-008.3d, INT-008.3d→INT-008.3, INT-008.3→INT-008.3v, INT-008.3v→INT-008.1
Level: e2e · Priority: P1
Given (a) an item whose stored file was removed, (b) an item whose entered phone matches a talent, (c) an item another user resolves while it is open. Then (a) shows "file cannot be previewed" plus the reason and the empty form still works; (b) shows the duplicate panel before saving; (c) shows "Already resolved by <user>" and the list refreshes without the item.
Expected: no talent is created in case (c).
Automated in: tests/e2e/specs/m1.4/failed.spec.ts (`@M1.4 @INT-008`: (a) stored file removed from the local storage stand-in; (b) entered phone matches → 3d → Keep separate; (c) a second user resolves first in a second browser context → 3v → Back → INT-008.1 without the item, nothing created). Written red in T-043.

TC-091 E2E journey: upload to approved talent, both outcomes (cross-flow)
Covers: INT-006.5p→INT-007.1, INT-006.5f→INT-008.1, BR-006, BR-007, BR-013, BR-014
Level: e2e · Priority: P0
Given real parser, stubs for Resend/queue/storage. When a good synthetic PDF is uploaded and parsed, then it appears first in the review queue and is approved: the talent shows in the list as `checked`. When a password-protected PDF is uploaded, it appears in the failed list with its reason and is resolved by hand. When 3 photos are uploaded as one capture, one draft with 3 pages is reviewed.
Expected: the two cross-flow edges are proven by this one run in the graph.
Automated in: tests/e2e/specs/m1.4/journey.spec.ts (`@M1.4 @INT-007 @INT-008`: UI upload → 5p → INT-007.1 by the menu → approve; encrypted PDF → 5f → INT-008.1 by the menu → manual entry; a 3-photo capture seeded through the upload chain → one 3-page draft → approve). Written red in T-043.

TC-092 Upload bytes go to private storage by signed URL
Covers: INT-006.3, BE-030 (statement)
Level: integration (S3-compatible storage stub) · Priority: P0
Given an upload target. When the bytes are PUT to the incoming area with the signed URL, then to a different key, then after expiry, then without signature. Then only the first succeeds; the object is not in the final CV area until `completeCvUpload` passes; the incoming area is not readable by an anonymous client.
Expected: size and key scoping per the upload ADR.
Automated in: (filled during build)

TC-093 Real R2 and real queue smoke tests
Covers: INT-006.3, INT-006.5, INT-009.2
Level: smoke-real (staging with real Cloudflare R2 and the real queue) · Priority: P0
Given staging. When a browser uploads 1 MB through the signed URL (CORS from the frontend origin works, including on iPhone), the job runs, and an Admin deletes the talent. Then the object exists after the upload, parse completes, and the object is gone after deletion; CORS preflight succeeds for PUT with the headers used.
Expected: removes stub badges from INT-006.3, INT-006.5, INT-009.2.
Automated in: tests/smoke/ (filled during build)

### 8.6 Platform

TC-094 Audit log is append-only
Covers: BE-040/AC1
Level: integration + contract · Priority: P0
Given the audit table and the API. When searching `openapi.yaml` for any update or delete operation on audit entries, attempting `UPDATE`/`DELETE` as the application's database role, and calling every endpoint with an audit entry ID. Then no API exists; the application role has no `UPDATE`/`DELETE` privilege on the table (or a trigger blocks it); only the retention-free permanent-delete path writes an ID-only entry.
Expected: immutability enforced in the database, not only in code.
Automated in: apps/backend/prisma/migrations/0001_baseline/migration.sql (append-only rules) + apps/backend/src/database/db-baseline.int-spec.ts (`audit_log is append-only in the database`), M1.0; the T-017 writer tests extend it.

TC-095 Audit entries are written for all listed events
Covers: BE-040 (statement)
Level: integration · Priority: P1
Given the actions: sign-in, user invite/change/deactivate, talent create/edit/merge/delete, approval, manual resolution. When each is done. Then one entry with actor and time exists per action; failed actions (403, 409) write none or a clearly marked denied entry (the requirement does not say; CTO to confirm).
Expected: no personal values in the entry of a permanent deletion (TC-040).
Automated in: (filled during build)

TC-096 Responses conform to `openapi.yaml`
Covers: BE-041, NFR-001
Level: contract · Priority: P0
Given the frozen `contracts/openapi.yaml`. When every operation is called with valid, invalid and unauthorised inputs by the integration suite and by schema-driven generated requests. Then every response (including errors with `{code, message_vi, message_en, details?}`) validates against the schema; every operation in the contract is exercised at least once; every route in the backend is in the contract (no undocumented endpoint). A **self-test validates one example per error code** (400 `{fields}`, 409 `VERSION_CONFLICT` with `current`, 409 `DUPLICATE_DECISION_REQUIRED` with `matches`, and every other code) against the schema, so a `details` schema that matches two `oneOf` branches fails before the freeze (G2-03). Round 3 additions to the self-test and the response validation: **every 503 response definition requires the `Retry-After` header** (integer, value 60 in M1) and every real 503 in the suites carries it (TC-136, TC-139); the `IMAGE_TOO_LARGE` example and every real `IMAGE_TOO_LARGE` carry `details.photoIndex` **and** `details.megapixels`, and `UPLOAD_UNREADABLE` carries at most `details.photoIndex` (`ErrorDetailsPhoto`); a `VALIDATION_FAILED` for a bad merge target carries `details.fields[0]` with `path = duplicateDecision.mergeIntoTalentId` and `rule` one of `merge_target_missing` or `merge_target_not_a_match` (TC-135); `ParseItem` and `ParseItemSummary` require `pagesRead` and `totalPages` (integer or null, TC-141); the `runMaintenance` 200 body has no `alertsSent` (TC-131).
Expected: zero contract violations; pagination fields `page`, `pageSize`, `total` on every list.
Automated in: M1.0: contract rules contracts/.spectral.yaml + contracts/functions/errorResponsesUseError.js (`pnpm contract:lint`), Error examples and structure contracts/scripts/selftest.mjs with contracts/src/validator.mjs (`pnpm contract:selftest`); backend: only contract routes (apps/backend/src/common/auth/operation.decorator.ts, apps/backend/src/common/contract-table.spec.ts) and every error in the contract shape (apps/backend/src/common/errors/error-filter.spec.ts). Response validation per operation: added with each operation's integration tests.

TC-097 Frontend is built and tested against mocks generated from the same contract
Covers: BE-041, NFR-001
Level: contract · Priority: P1
Given the frontend's API client and mock server generated from `openapi.yaml`. When the frontend's component and E2E-with-mock suites run, and when the contract changes (one field renamed in a test copy). Then the suites pass on the real contract and fail on the altered copy; the frontend does not import any backend code.
Expected: the contract is the only coupling.
Automated in: apps/frontend/src/mocks/handlers.ts (MSW handlers typed from the generated contract types; the frontend typecheck fails on drift) + contracts/scripts/check-apps.mjs (`pnpm contract:check-apps`: the generated types compile in both apps), M1.0.

TC-098 Daily backup keeps exactly 7 dumps
Covers: BE-045/AC1, NFR-006
Level: integration (injected clock, scratch storage) · Priority: P0
Given the backup job. When it runs on 8 consecutive simulated days. Then exactly 7 dumps remain after day 8 (the oldest deleted); each dump is compressed and its byte size is recorded in `backup_runs` (Q-047: compressed backups, so the egress budget of TC-124 can be computed); a failed run does not delete good dumps; a day with two runs does not produce two dumps (or the retention counts days, not files; CTO to confirm); backup storage is separate from the CV bucket; backup size appears in `getUsage` (TC-046); dump files are not publicly readable.
The retention rule holds with the egress controls of TC-137 and TC-138: a day that copies the previous dump (`kind=copy_unchanged`) counts as one of the 7 files, a skipped day (`kind=skipped_quota`) adds none and deletes none. **While a permanent deletion is pending** retention is by date, not by count: after a successful dump or copy every dump 7 days old or older is deleted even if fewer than 7 remain (BE-045 AC4, TC-151); on a normal day the 7 newest are kept as above.
Expected: 7 dumps, newest 7 days.
Automated in: tests/e2e/integration/backup.test.ts (`pnpm --filter @tahub/e2e test:jobs`; job interface: tests/e2e/integration/job-contract.ts). Written red in T-048.

TC-099 Monthly restore test into a scratch database, logged
Covers: BE-045/AC2
Level: integration + smoke-real · Priority: P0
Given the latest dump of a database with 20,000 synthetic talents (staging). When the restore procedure runs into an empty scratch database. Then it finishes without error, row counts of every table equal the source, a sample of 50 talents is identical (checksums), the search index works after restore (a diacritic search returns the expected talent), and a log entry with date, dump name, duration and result exists. On staging the restore test runs from the **staging Cloud Scheduler job** `restore-test-monthly` (a forced run is enough for this TC; plan G2-10); that the scheduled monthly job exists and has fired is observed in staging at M1.5 and in production before go-live (TC-132).
Expected: restore time recorded in the evidence; failure is Severity 1.
Automated in: tests/e2e/integration/restore-test.test.ts (newest dump restores, result recorded and logged, broken dump fails; written red in T-048). The 20,000-talent staging restore with row counts and checksums is added with T-053 (filled during build).

### 8.7 Non-functional requirements

TC-100 Frontend and backend are separate applications
Covers: NFR-001, NFR-002
Level: static check (CI) · Priority: P1
Given the repository. When checking `apps/backend` and `apps/frontend` and their dependency manifests. Then each builds and tests alone; neither imports the other's source; the backend uses TypeScript and NestJS; the frontend uses React and Next.js.
Expected: dependency-boundary check in CI.
Automated in: tests/static/ (filled during build)

TC-101 Hosting regions and free-tier set-up
Covers: NFR-003, NFR-009
Level: smoke-real (release checklist) · Priority: P1
Given the deployed release. When inspecting the platform consoles (or infrastructure files). Then the backend runs on Google Cloud Run in the Singapore region (`asia-southeast1`), the database is a Neon project in the Singapore region (`aws-ap-southeast-1`), the frontend and CV files are on Cloudflare, scaling minimum is 0. The measured round trip backend-to-database is recorded (median under 10 ms, P-12).
Expected: evidence screenshots/exports in the release evidence.
Automated in: manual checklist (filled during build)

TC-102 Capacity: 20,000 talents fit the free database
Covers: NFR-004, R-004
Level: nonfunctional-load · Priority: P1
Given a database loaded with 20,000 synthetic talents (generator §7.5; typical children counts) and a second run with 10,000. When measuring the total database size, index size and the full-text search index. Then 10,000 and 20,000 both work with no schema change; the size at 20,000 is at most 80% of the **configured** database limit (1 GB for Neon Free today; read from the same configuration as the usage indicator; P-04, Q-053); if not, record it as a finding that moves the premium decision forward. The run also reports a **projection at 20,000 talents of the two other Neon Free limits that suspend the database (R-006, Q-047)**: monthly egress (dump bytes from `backup_runs` x 30 plus an estimate of application traffic) against 5 GB, and CU-hours against 100; a projection at or above 70% is a finding for the user (upgrade decision, Q-047). **Early smoke at M1.2** (size and index size right after the 20,000 seed); full run with the projection at M1.6.
Expected: size per talent reported so the growth line is known.
Automated in: tests/e2e/src/perf/seed.ts + tests/e2e/src/perf/db-size.ts + tests/e2e/src/perf/projection.ts (`pnpm perf:seed`, `pnpm perf:db-size`); unit tests tests/e2e/test/perf.test.ts. Local run: docs/test/perf/. Still to run on staging (Neon sizes and consumption).

TC-103 Private CV storage and data minimisation
Covers: NFR-005
Level: security/privacy · Priority: P0
Given staging storage. When requesting a CV object by its direct URL anonymously, listing the bucket anonymously, and reading the bucket's public access setting. Then 403/404 everywhere and public access is off; the schema contains only recruitment fields (TC-023).
Expected: CV files are private by default.
Automated in: tests/security/ (filled during build)

TC-104 List and search p95 under 1 s at 20,000 talents
Covers: BE-013/AC3, NFR-006, NFR-004
Level: nonfunctional-load · Priority: P0
Given the staging stack (Cloud Run + Neon free, Singapore) with 20,000 synthetic talents (spec §7.5) and warm instances. When a script (k6; plan T-055) runs 10 virtual users for 5 minutes after 1 minute of warm-up, mix 30% list page 1, 10% deep pages (page 300 of 20,000/50), 15% review-status filter, 30% name search (half with diacritics typed, half without, including `đ`), 10% phone search, 5% email search. Then p95 of `listTalents` is below 1,000 ms measured at the API (as BE-013 AC3 states: server response time, client network excluded) and the error rate is 0; the same run at 10,000 talents is faster or equal; cold start is measured and reported, not gated (P-03). **Early smoke at M1.2** (the same script, shorter: 10 virtual users for 2 minutes, to find a missing index or a bad query plan before the other slices build on it); the full run is the gate at M1.6 and on the release candidate. Search requests are POST requests with the text in the body (TC-126).
Expected: p95 below 1 s, p99 reported.
Automated in: tests/e2e/src/perf/search.ts (`pnpm perf:search`; a Node load runner, not k6: k6 could not be installed in the build environment). Local run: docs/test/perf/ (not the gate). Gate run: staging, M1.6 and release candidate.

TC-105 Frontend is a static client-rendered app
Covers: NFR-007
Level: static check (CI) · Priority: P0
Given the frontend production build. When inspecting the build output and the Next.js configuration. Then the build is a static export (HTML/JS/CSS only, no server runtime or server functions), no page uses server-side rendering or middleware, and the deployed site returns the static files without any server computation; every route works after a hard reload on a deep link (the static host's fallback rules).
Expected: build fails the check if a server-rendered route appears.
Automated in: apps/frontend/src/shell/static-export.test.ts (frontend part: static export only, no server features), M1.0; boundaries scripts/check-boundaries.mjs (frontend lint).

### 8.8 Security

TC-106 Authorisation matrix: every operation, every role, anonymous
Covers: BE-003/AC1, BR-001, BR-002, BR-003, BE-001/AC5
Level: security (generated from the contract) · Priority: P0
Given an explicit `x-roles` tag on **every** operation in `openapi.yaml` (Q-051, G2-09; 30 operations today: 19 `[ADMIN, RECRUITER]`, 6 `[ADMIN]`, 3 `PUBLIC`, 2 `INTERNAL`). The `PUBLIC` operations are **exactly `requestSignInLink`, `confirmSignInLink` and `getHealth`** (the test fails if the list differs); the `INTERNAL` operations are `runParseJob` and `runMaintenance`. When each session operation is called as anonymous, Recruiter and Admin. Then anonymous gets 401 on every session operation; the three `PUBLIC` ones answer without a session (but still only through the Worker: a direct `run.app` call gets 403, TC-121); the `INTERNAL` ones are **excluded from the browser role matrix** and checked as "403 (or 401) without a Google OIDC token, with a wrong audience, and with a session cookie instead", and they are not reachable through the one-origin Worker; a Recruiter gets 403 on every `[ADMIN]` operation (`inviteUser`, `updateUser`, `deleteTalent`, `upsertPosition`, `updateValueList`, `getUsage`); **`listUsers` is `[ADMIN, RECRUITER]` and is not in the Admin-only list: a Recruiter gets 200 with names, emails and roles (BE-001 AC5, Q-051)**; Admin passes everywhere; a Recruiter can read and edit every talent (shared pool); the test **fails if an operation has no `x-roles`** or a tag outside the four values (a Spectral rule fails the same in the contract lint). Total operations tested = operations in the contract; the count is printed per tag.
Expected: a new endpoint without a tag fails CI; the test and the contract cannot disagree because the test reads the tags.
Automated in: M1.6: tests/e2e/specs/security/authz-matrix.spec.ts, generated from x-roles by tests/e2e/src/security/matrix.ts (unit tests tests/e2e/test/security.test.ts; an untagged operation fails). Still to run on staging: INTERNAL operations without an OIDC token or with a wrong audience (Cloud Run IAM, not application code).

TC-107 Session cookie and cross-site protections
Covers: NFR-008, BE-002 (statement)
Level: security · Priority: P0
Given a signed-in session. When inspecting the cookie and sending state-changing requests from another origin. Then the cookie is `HttpOnly`, `Secure`, has a defined `SameSite` value, a bounded lifetime, is scoped to the one origin; a cross-origin POST without the CSRF defence of the ADR is refused; the token is not in a URL after sign-in or in local storage. Mechanism: `__Host-` session cookie with the token in the URL fragment (ADR-0015); the TC asserts the outcome.
Expected: no session token reachable from page scripts.
Automated in: M1.6: tests/e2e/specs/security/session-cookie.spec.ts (attributes, lifetime, nothing script-readable, copied cookie dead after sign-out, third-party form post) and tests/e2e/specs/security/authz-matrix.spec.ts (foreign or missing Origin on every write).

TC-108 Signed URLs: expiry, scope, no cookie
Covers: NFR-008, BE-030/AC2
Level: security · Priority: P1
Given upload and download signed URLs. When used after expiry, for another key, with another method, with extra headers, repeated many times. Then each misuse is refused; URLs of one user work for another signed-in user only if they are the same file link (they are bearer links: the TTL is the protection; TTL value recorded).
Expected: TTL at most the ADR value.
Automated in: M1.6: tests/e2e/specs/security/signed-urls.clock.spec.ts. Staging: real R2 expiry.

TC-109 Magic-link tokens are stored hashed and cannot be guessed
Covers: BE-002 (statement), BR-004
Level: security · Priority: P1
Given the database after link requests. When reading the token table. Then tokens are 256-bit random values stored only as a hash (no usable token in clear text), single-use, with a 1 h expiry; 1,000 random token guesses fail (401 `LINK_INVALID`) without locking out the real user, whose link still works afterwards. There is no per-IP confirm-attempt limit in M1 (CTO decision #23: the contract has no 429 on `confirmSignInLink` and the TA office shares one IP); guessing is defeated by the 256-bit token space.
Expected: a database read does not give access; guesses never succeed.
Automated in: apps/backend/src/auth/auth.int-spec.ts (`TC-109 tokens stored hashed, not guessable (backend part)`).

TC-110 Injection and script safety
Covers: BE-013/AC1, BE-012/AC1, FE-011/AC1
Level: security · Priority: P1
Given names, headlines and CV text such as `<script>alert(1)</script>`, `'; DROP TABLE talents;--`, `{{7*7}}`, and a CV whose text contains HTML. When stored, searched, listed, shown in the profile, history and review screens, and exported to PDF text. Then nothing executes (no dialog or console error in the browser), the text is shown as text, queries are parameterised, search with `%` and `_` behaves literally.
Expected: no injection in any field of the data model.
Automated in: M1.6: tests/e2e/specs/security/injection.spec.ts (API: literal wildcards, no 500, no SQL or stack text; screens: list, profile, history, review screen with hostile CV text). There is no export in M1.

TC-111 Secrets and configuration
Covers: NFR-005
Level: security (CI) · Priority: P0
Given the repository, the built frontend and the container images. When scanning with a secret scanner (gitleaks, plan T-002). Then no keys, tokens or connection strings are in the repository, history of the milestone's branch, frontend bundle or images; the service refuses to start in production when required secrets are missing; no default Admin password exists.
Expected: zero findings.
Automated in: pre-commit: .husky/pre-commit (gitleaks on staged changes via scripts/gitleaks.mjs, self-test scripts/hooks-selftest.sh, `pnpm hooks:selftest`); CI: .github/workflows/ci.yml and nightly.yml step "Secret scan over history (gitleaks, TC-111)". M1.0. M1.6: built frontend bundle tests/e2e/specs/security/secrets.spec.ts. Not covered: a secret scan of the container image (scripts/scan-image.mjs evaluates only Trivy vulnerabilities, not Trivy secret findings).

TC-112 Dependency and image audit
Covers: NFR-005
Level: security (CI) · Priority: P1
Given the lock files and images. When scanned. Then no known vulnerability of severity High or Critical without a recorded exception (P-08).
Expected: scan report attached to the milestone evidence.
Automated in: `pnpm scan:deps` (scripts/lib/scan.mjs, self-test scripts/scan.test.mjs, exceptions security/scan-exceptions.json) in .github/workflows/ci.yml and nightly.yml ("Dependency audit (TC-112)"); `pnpm scan:image` (Trivy) in .github/workflows/main.yml and nightly.yml. M1.0 (T-065).

TC-113 No personal data in logs of any flow
Covers: NFR-005, BE-043 (statement)
Level: security/privacy · Priority: P0
Given canary values in names, phones, emails and notes. When running the E2E suite with log capture on the backend, the Worker, the static host and the stubs. Then no canary appears in any log; emails appear only masked in the sign-in logs (`a***@x.com`, P-14). **Platform logs (G2-05):** after the full E2E run on **staging**, a Cloud Logging query over the Cloud Run request logs (`run.googleapis.com/requests`, API and worker services), the Cloud Run application logs and the Cloudflare Worker logs for every canary string (plain, URL-encoded and NFD forms) returns zero entries; request log URLs contain no search text because search is a POST with the text in the body (TC-126). Run first at M1.0 (backend and Worker) and repeated every slice; the staging query runs at each G3M from M1.2 and at release.
Expected: zero canary hits in application and platform logs.
Automated in: backend part: apps/backend/src/common/logging/redact.ts + apps/backend/src/common/logging/redaction.spec.ts (`redaction end to end (TC-113 backend part)`); Worker part: apps/frontend/edge/worker.ts, apps/frontend/edge/worker.test.ts (`edge logging (TC-113)`), apps/frontend/edge/worker.runtime.test.ts, invocation logs off in apps/frontend/wrangler.jsonc. M1.0. M1.6 per-flow scan: tests/e2e/specs/security/log-canary.spec.ts (backend and Worker logs of the local stack) and `pnpm security:log-scan` after a full run (every canary and seeded value). Platform logs: `pnpm security:platform-logs -- --env stg` (written, not yet run).

### 8.9 Privacy

TC-114 No automatic deletion and no export exist in M1
Covers: BR-002, BE-003/AC1, BE-010 (statement)
Level: contract + integration · Priority: P1
Given the contract, the scheduler script and the backend jobs. When searching for bulk-export operations and for retention or auto-delete of talent data. Then none exist in M1 (decided: BE-003, BE-010): the only DELETE operations are sign-out and the Admin's `deleteTalent`; the scheduled jobs are exactly maintenance, ops, backup and restore test; talents are deleted only by `apps/backend/src/talents`; a talent with a withdrawn consent is still complete after 100 simulated days and a full maintenance run. The cleanups the requirements do ask for (abandoned uploads, expired sessions and links, old backup dumps) are not talent retention and are tested in TC-052, TC-131, TC-098 and TC-151.
Expected: the guard fails if a later change adds one without a new requirement.
Automated in: tests/e2e/test/no-auto-delete.test.ts (contract, scheduler jobs, talent deletes only in src/talents; runs in `pnpm -r test`) and tests/e2e/specs/m1.5/no-auto-delete.clock.spec.ts (100 days and a full maintenance run). Green from T-048.

TC-115 Consent trail end to end
Covers: BR-012, BE-010/AC4
Level: e2e + integration · Priority: P1
Given an upload approved with the default source, a manual talent with source `form`, and a withdrawal. When opening each profile. Then the consent group shows source, granted date and (for the withdrawn one) withdrawn date and note, and the history shows the change; the same data is in the database.
Expected: the evidence of consent is retrievable per talent.
Automated in: tests/e2e/ (filled during build)

### 8.10 Frontend quality

TC-116 Core Web Vitals and bundle on a mid-range phone profile
Covers: NFR-007, NFR-008
Level: nonfunctional (Lighthouse CI or equivalent) · Priority: P2
Given staging and an emulated mid-range phone on a throttled network (Lighthouse "mobile" preset). When loading sign-in, talent list, upload and review screens. Then LCP at most 2.5 s, INP at most 200 ms, CLS at most 0.1 (P-06; these are the public "good" thresholds, approved in Q-053).
Expected: report per screen; warnings only until approved.
Automated in: tests/perf/ (filled during build)

TC-117 Accessibility basics
Covers: NFR-008
Level: e2e (axe-core + keyboard) · Priority: P2
Given the main screens in VI and EN. When scanning with axe-core and walking sign-in, talent edit, upload and review by keyboard only. Then no critical or serious axe violations (P-07), every control reachable and visible focus, form fields labelled, status changes (Processing to Parsed) announced to screen readers, touch targets at least 44 px on the mobile profile (P-07).
Expected: approved gate (Q-053).
Automated in: tests/e2e/ (filled during build)

### 8.11 Tooling and guards

TC-118 Workflow graph generator unit tests
Covers: (tooling: spec docs/harness/WORKFLOW-GRAPH.md §6)
Level: unit · Priority: P0
Given fixtures: a flow with one step in each status (VERIFIED, DEVIATED, FAILED, UNTESTED), a branch edge, an external step with a stub and with a real-smoke TC, a requirement without a TC, **a polling step with `repeat: true` observed three times (VERIFIED) and the same step without the marker (DEVIATED)**, **a step with `extraOperationIds` observed with all listed operations (VERIFIED), with one missing (DEVIATED, "missing") and with an unlisted extra call (DEVIATED, "extra")**, **an `ambient: true` step whose operations also appear inside another step's window (that other step stays VERIFIED; the same call made by a non-ambient step's operation would be "extra"), the ambient step itself with its own operation missing (DEVIATED "missing"), and an ambient operation outside any `flowStep` window (still "unattributed")**, **(rev 4) the `INT-010.1` case: `listPositions` (ambient) observed once inside the INT-007.2 window and twice inside the INT-008.2 window (both stay VERIFIED, forgiven calls listed under "ambient (allowed)"), `listPositions` observed in the INT-010.1 window itself (VERIFIED), `INT-010.1` with no `listPositions` in its own window (DEVIATED "missing"), and `listPositions` inside a step that lists it as its own `operationId` (still expected there)**, a browser trace that contains `x-internal` operations (ignored, never "extra") and a call made outside any `flowStep` (reported as "unattributed"; fails with `--strict`). When the generator runs. Then colours and the "stub" badge follow the rules of §4; `deviations.md` lists missing, extra, out-of-order and unattributed calls; `summary.json` counts match; the run twice gives byte-identical files; it exits non-zero on duplicate step IDs, a step key outside the allowed list or a non-boolean `repeat`/`branch`/`ambient`, an unknown `operationId` or `extraOperationIds` entry, or `flows.yaml` and `interactions.md` disagreeing.
Expected: the generator is proven before it is trusted at G3M.
Automated in: tests/tools/workflow-graph/test/generator.test.ts, flow-step.test.ts, parsers-and-repo.test.ts with fixtures in tests/tools/workflow-graph/test/fixtures/ (`pnpm --filter @tahub/workflow-graph test`), M1.0 (T-004).

TC-119 Flows, requirements and contract stay consistent (CI check)
Covers: (tooling: the "no step in one file and not the other" rule)
Level: static check · Priority: P0
Given `flows.yaml`, `interactions.md`, `openapi.yaml`, `TEST_PLAN.md`. When the checker runs. Then `flows.yaml` parses with only the known step keys (`id, actor, action, from, to, operationId, extraOperationIds, external, branch, repeat, ambient`; an unquoted comma inside `action`, as in INT-014.1 today, makes YAML read extra keys and fails the check); every step ID in `flows.yaml` exists in `interactions.md` and conversely; every non-empty `operationId` and every `extraOperationIds` entry exists in the contract; **every contract operation is either in some flow step (as `operationId` or in `extraOperationIds`) or marked `x-internal`** (after D-14 the five frontend operations `getCurrentSession`, `listTalentHistory`, `listValueLists`, `listProvinces`, `getHealth` are in INT-012.1, INT-004.4, INT-010.0 and INT-013.1, so no whitelist exists; `INT-010.1` `listPositions` is `ambient: true` like INT-010.0 and INT-012.1); every requirement ID and flow step and branch in the traceability matrix has at least one TC; every TC's `Covers:` IDs exist; every operation has `x-roles` (TC-106 asserts the same from the other side).
Expected: runs on every change to those files.
Automated in: tests/tools/workflow-graph/src/check.ts (`pnpm workflow-graph -- --mode consistency`, CI step "Workflow graph (consistency mode, TC-119)" in .github/workflows/ci.yml) + tests/tools/workflow-graph/test/parsers-and-repo.test.ts (`TC-119 on the repository`); contract side contracts/.spectral.yaml (`x-flow-steps`, `x-internal`) and contracts/scripts/selftest.mjs (x-roles). M1.0.

TC-120 Repository guard: no personal data, aggregate files only
Covers: NFR-005
Level: static check (CI, pre-commit) · Priority: P0
Given the repository and the benchmark results folder. When the guard runs. Then (a) every file under `docs/test/benchmark-results/` validates against the aggregate schema (only numbers, fixed keys, no free text); (b) no file in the repository (outside an allowlist of synthetic fixtures with their marker) contains a Vietnamese mobile number pattern, an email outside `example.test`/`example.com`/`.invalid`, a national-ID-like number, or a PDF/DOC/image not listed in the synthetic fixtures manifest; (c) the paths of the real CV folder are gitignored.
Expected: a real CV or number cannot be committed unnoticed.
Automated in: tests/tools/guard-repo/ (`pnpm guard:repo`, patterns src/patterns.ts, allowlist allowlist.json, tests test/guard.test.ts) with tests/benchmarks/real-cv/aggregate.schema.json and the .gitignore real-CV rule; pre-commit: .husky/pre-commit (`pnpm guard:repo --staged`, self-test scripts/hooks-selftest.sh); CI: .github/workflows/ci.yml "Repository guard (TC-120)". Generator side: tests/tools/synthdata/test/talents.test.ts. M1.0.

### 8.12 Added after G2 review round 1 (TC-121..TC-134)

TC-121 Proxy secret: a direct call to Cloud Run without the secret is refused; spoofed headers are ignored
Covers: NFR-008, BE-002/AC5, BE-003/AC1
Level: security (integration locally; smoke-real on staging) · Priority: P0
Given the backend with the proxy secret configured (ADR-0008) and the edge Worker. When (a) a request goes straight to the `run.app` address without `X-Proxy-Auth`, (b) with a wrong `X-Proxy-Auth`, (c) through the Worker with browser-supplied `X-Proxy-Auth`, `X-Client-IP`, `X-Real-IP` and `X-Forwarded-For` set to a victim address, and (d) through the Worker normally. Then (a) and (b) get 403 on every `/api` operation (including `getHealth`, which needs no session but still needs the Worker, and the sign-in operations), also from the real `run.app` address of staging; (c) the Worker strips the browser's values and sets its own, so the rate limit of TC-011 counts the real client and the audit and log entries show the Worker-set `X-Client-IP`; (d) works. The comparison does not leak the secret by timing (the same code path for a wrong secret of the right and the wrong length). The internal operations stay behind the Google identity check (TC-106) and are not reachable through the Worker.
Expected: the Worker is the only way in; the secret and the header rules of ADR-0008 are proven, not assumed.
Automated in: local parts (M1.0): backend apps/backend/src/common/http/proxy-guard.ts + proxy-guard.spec.ts and apps/backend/src/health/health.spec.ts (403 without X-Proxy-Auth); Worker apps/frontend/edge/worker.test.ts (spoofed X-Client-IP / X-Proxy-Auth / X-Real-IP / X-Forwarded-For replaced, TC-121 c); E2E direct call → 403 in tests/e2e/specs/smoke/health.spec.ts. M1.6 every-operation sweep: tests/e2e/specs/security/proxy-bypass.spec.ts; against a deployed service: `pnpm smoke:proxy -- --env stg|prod` (not yet run against Cloud Run).

TC-122 PDF page cap: 20 pages pass, 21 pages fail as `FILE_TOO_LONG`
Covers: BE-032/AC4, BR-007
Level: integration · Priority: P0
Given synthetic text-layer PDFs of 1, 19, 20, 21 and 5,000 pages (the last under 10 MB) and a scanned PDF of 21 pages. When uploaded and parsed. Then 1, 19 and 20 pages are parsed normally; 21 pages, 5,000 pages and the 21-page scan end `FAILED` / `FILE_TOO_LONG` (the page count is read before text extraction or OCR, so the 5,000-page file costs no OCR time); the reason has a Vietnamese and an English message, shown in the failed list; no talent, contact or application is stored; the item can be resolved by hand (BE-034). A 10-photo capture (combined into a 10-page PDF) is unaffected, and an 11-photo capture is refused by the photo limit before it becomes a PDF.
Expected: the boundary is exactly 20; the reason code is `FILE_TOO_LONG`, not `FILE_UNREADABLE`.
Automated in: tests/integration/ (filled during build)

TC-123 Conversion limits: DOCX bomb boundaries and the image pixel cap (API and worker)
Covers: BE-043/AC1, BE-043 (statement), BE-030 (statement)
Level: security · Priority: P1
Given synthetic DOCX files whose zip total uncompressed size is 50 MB and 50 MB + 1 byte, whose compression ratio is 100 and 101, and with 2,000 and 2,001 entries; images of 40 megapixels and 40 megapixels + 1 per page (the cap stays 40 MP, Q-055; if the user ever raises it to 50 MP the API boundary moves with the configuration value `PHOTO_MAX_MEGAPIXELS`). When processed by the worker (DOCX, PDF pages) and by the API combine step (photo captures and single image documents, Q-050). Then **on the API path** a photo of 40 MP is combined and a photo of 40 MP + 1 is refused at `completeCvUpload` with **400 `IMAGE_TOO_LARGE`** (`details.photoIndex` and `details.megapixels` name the photo; incoming parts deleted, no CV file, no parse item, no talent data); a photo that cannot be decoded, or whose combine child is killed by its time or memory limit, gives **400 `UPLOAD_UNREADABLE`** (`details.photoIndex` when one photo is at fault; same clean-up); **on the worker path** the file at each DOCX limit is processed and the file one step beyond ends `FAILED` / `FILE_UNREADABLE` (the DOCX limits are the ADR-0011 values, confirmed in Q-053), with no retry (Q-056). In both paths the check reads headers or the zip directory **before** decoding or expanding, and process memory stays below the container limit (no out-of-memory event). The reason for a PDF over 20 pages is `FILE_TOO_LONG` (TC-122), not this one; the API path never produces `FAILED` / `FILE_UNREADABLE` because no parse item exists yet.
Expected: each boundary exact; no decode of an over-limit file; the right code on each path.
Automated in: tests/security/ (filled during build)

TC-124 Neon Free usage alerts at 70% go to every active Admin
Covers: BE-044/AC2, INT-014.1, NFR-006
Level: integration (injected clock, Neon API stub, Resend stub, ops-bucket stub; the `tahub-ops` job) · Priority: P1
Given three active Admins, one invited user, one deactivated Admin and two Recruiters; the Neon API stub (`GET /projects/{id}` with `data_transfer_bytes` and `compute_time_seconds`, ADR-0012, T-068) and the limits 5 GB egress, 100 CU-hours and 1 GB database storage (configured, Q-053); and the ops bucket `tahub-<env>-ops` (stub) holding `ops/alert-recipients.json` and `ops/alert-state.json`. When the **`tahub-ops` job** (INT-014; round 3, R2-04: not `runMaintenance`, which sends nothing, TC-131) runs hourly with egress and CU-hours at 69.9% and 70.0% of their limits, then again an hour later, then at 90.0%, then in the next billing period; and with database storage at 79.9% and 80.0%. Then at 69.9% no email; at 70.0% each metric sends **one** email (Vietnamese and English) to **each of the three active Admins and to nobody else** (not the invited user, not the deactivated Admin, not Recruiters; Q-049), sent by `tahub-ops` (the Resend stub shows the call made by the job); the repeat an hour later sends nothing new (the state is kept in `ops/alert-state.json`); 90.0% sends one more email (one email per level and period); the next period can alert again; storage at 80.0% sends the storage email; an alert at 100% or a failed or unusable Neon API reading is also reported (a failed source is an alert, not silence); the mail contains numbers and the limit, no personal data. **The hourly run opens no database connection** (a connection counter on the pool): recipients come from the ops-bucket cache, which is refreshed from the database with the read-only role `tahub_ops_ro` only in the daily window and when the API starts the job after a user change (TC-140), and an Admin added or deactivated since then is reflected after that refresh. The daily dump size recorded in `backup_runs` feeds the egress figure (TC-098).
Expected: the alert fires at exactly 70% (and again at 90%), once per level and period, to all and only active Admins, from the job that holds the Neon key and not from the worker.
Automated in: tests/e2e/integration/ops-alerts.test.ts (`pnpm --filter @tahub/e2e test:jobs`; written red in T-048). The 100% case and the channel part are added with T-070 / T-054 (filled during build).

TC-125 Google Cloud spending alert at US$5 exists and notifies
Covers: BE-044/AC3, NFR-006
Level: smoke-real (release checklist; staging and production billing) · Priority: P1
Given the billing account of the production project (card on file, Q-048). When inspecting the budget configuration (console or exported infrastructure file) and sending the budget's test notification. Then a monthly budget with an alert at US$5 exists, its notification reaches the recipients chosen for alerts (every active Admin's address as far as billing notifications allow, otherwise the billing contacts named in the runbook), and the Artifact Registry cleanup policy (last 3 images) is on.
Expected: a small bill is accepted (Q-048); a surprise bill is not possible without an email at US$5.
Automated in: manual checklist (the budget is made by infra/gcp/90-budget.sh). Staging exit item, 5.2.1 (CTO #52).

TC-126 Search text never appears in a URL
Covers: BE-013/AC1, NFR-005, INT-004.2→INT-004.1
Level: contract + e2e · Priority: P0
Given the contract and the E2E suite with a search for a canary name, a phone and an email. When the frontend searches (typing in the list's search box) and when the contract is linted. Then the search operation is `POST /api/v1/talents/search` with body `{q, reviewStatus, page, pageSize}` (operationId `listTalents`; G2-05), the contract has no `GET /talents` and no query parameter on any operation that carries a name, phone or email (paging and the review-status filter are in the body too), every recorded request URL in the browser trace contains no canary, and the staging platform log query of TC-113 finds none. The paging and filters still work with the body search, and the browser back button restores the list (the search text is kept in page state, not in the URL).
Expected: names, phones and emails never reach a URL, so never reach request logs of any platform.
Automated in: E2E part: tests/e2e/specs/m1.2/talent-list.spec.ts (`watchUrls` in tests/e2e/src/privacy.ts: no searched text in any request URL or the address bar; Back restores the search). Contract part: tests/contract/ (filled during build).

TC-127 Recruiters read the full user list; only Admins change it
Covers: BE-001/AC5, BR-001
Level: integration · Priority: P0
Given an Admin, two Recruiters (one invited, one deactivated) and a Recruiter session. When the Recruiter calls `listUsers`. Then 200 with every user including the invited and the deactivated one, with name, email, role and status; `inviteUser`, `updateUser` get 403 (TC-002); the list is paginated like every other list; an anonymous call gets 401. (Q-051: the full list, not names only.)
Expected: read for all signed-in users, write for Admins only.
Automated in: apps/backend/src/users/users.int-spec.ts (list with invited and deactivated users); M1.6: tests/e2e/specs/security/authz-matrix.spec.ts (Recruiter 200 on listUsers, 403 on invite and update).

TC-128 Photo capture identity: SHA-256 of the combined PDF
Covers: BE-030/AC1, BE-030/AC4, BR-014
Level: integration · Priority: P0
Given a capture of 3 photos P1, P2, P3 (Q-050: the API combines them). When the same three photos are submitted again in the same order, then in another order, then with one photo replaced, and a single-photo capture of P1. Then the stored CV file's SHA-256 equals the SHA-256 of the stored combined PDF; the same photos in the same order give the same PDF bytes (the combine is deterministic: no timestamp or random ID inside the PDF) and therefore a duplicate: `completeCvUpload` returns 200 `DUPLICATE_FILE` pointing to the existing item and the incoming objects are deleted; another order or a replaced photo is a new file; a single photo is also combined into a one-page PDF and hashed like any other.
Expected: one identity rule for files and captures (the file's SHA-256), as the CONTEXT says.
Automated in: tests/integration/ (filled during build)

TC-129 E2E: opening the app restores the session; without a session the sign-in page opens
Covers: INT-012.1, INT-012.1x, INT-012.1→INT-012.1x, INT-012.1x→INT-001.1, BE-002/AC4
Level: e2e · Priority: P0
Given (a) a signed-in browser profile and (b) a profile with no cookie, and (c) one whose session has passed its end. When the app is opened on a deep link. Then (a) `getCurrentSession` is called once, the user lands on the requested page with the right role-based menu; (b) and (c) `getCurrentSession` returns 401, no error banner, and the sign-in page is shown (then INT-001.1 starts), and the deep link is kept for after sign-in. Every other E2E test starts through this step (the helper wraps the app boot in `flowStep('INT-012.1')`), so the call does not land outside any step. `INT-012.1` is `ambient: true` in `flows.yaml`: if a test sees the session call inside another step's window (a page reload in the middle of a flow), it is not an "extra" call there (10.1).
Expected: the 401 is an expected branch, not an error.
Automated in: tests/e2e/specs/m1.1/session.spec.ts (a, b; `@M1.1 @INT-012`) and tests/e2e/specs/m1.1/session-expiry.clock.spec.ts (c, project desktop-chrome-clock, moves the backend clock); the boot step `openApp` wraps INT-012.1 in tests/e2e/src/fixtures.ts. Written red in T-013.

TC-130 Health check: anonymous, minimal, no database call
Covers: INT-013.1, NFR-006, BE-041 (statement)
Level: integration + smoke-real · Priority: P1
Given the running backend and staging. When `getHealth` is called by a monitor with no session, through the Worker (which adds the proxy secret), with the database up, with the database unreachable and with Neon suspended (TC-136's fault). Then it returns 200 with a body of exactly `{status: "ok", version: <git SHA>}` in every one of those cases (the contract makes **no database call**: an uptime check must not wake Neon or spend CU-hours, ADR-0004/0009), a connection counter on the database pool shows **zero connections opened** by the call, the body has no personal data, no secrets and no other keys, a direct call to the `run.app` address without the proxy secret gets 403 (N-09, TC-121), the response time is recorded; the frontend health page shows the same status; the call is made only from the health page and the monitor, never from another screen (so no other flow step shows it as an extra call). Database health is observed through TC-136 and the error metrics, not through this operation. (Rev 2 expected a `degraded` status with the database down; that contradicted the contract.)
Expected: the walking skeleton proves the chain browser, Worker, API at M1.0 without touching Neon.
Automated in: E2E part (M1.0): tests/e2e/specs/smoke/health.spec.ts (`@smoke @M1.0 @INT-013`: health page and exact body via the Worker, 403 direct, getHealth opens no new database connection); backend apps/backend/src/health/health.spec.ts and apps/backend/src/database/db-baseline.int-spec.ts (no connection on a start without ADMIN_BOOTSTRAP_EMAIL). Staging smoke (tests/smoke/): T-010.

TC-131 `runMaintenance` accepts only the scheduler identity and sweeps what BE-030/BE-032 require
Covers: INT-014.1, BE-030/AC5, BE-032/AC3, BE-044 (statement), BE-045/AC1
Level: integration (injected clock) · Priority: P0
Given a database with stuck `PROCESSING` items, expired incoming objects, expired links, sessions and rate-limit events, a failed storage delete in the outbox, and usage near the alert levels (TC-124), so that any alert logic left in this call would show. When `runMaintenance` is called (a) with no token, (b) with a token of another identity, (c) with the scheduler's identity token, twice in a row. Then (a) and (b) are refused and change nothing; (c) fails stuck items as `PARSER_ERROR` (TC-067), deletes expired incoming objects (TC-052), purges expired links, sessions and rate-limit events, retries failed storage deletes left in the outbox by other cleanups (`deleteTalent` no longer writes it, CTO #41, TC-040), records the database and storage sizes for BE-044, and the second call changes nothing (idempotent). **Round 3 (R2-04): the call sends no alert.** The Resend stub, the Neon API stub, the Cloud Monitoring stub and the stubs of the ops and backups buckets show **zero calls** made by `runMaintenance` (the worker has no credentials for them, TC-149); the usage alerts are the `tahub-ops` job's (TC-124). The 200 body has exactly the contract's fields `databasePartRan`, `incomingDeleted`, `staleParseItemsFailed`, `sessionsPurged` and `storageDeletesRetried` (**no `alertsSent`**; validated against the contract, TC-096). The call is not reachable from a browser through the Worker. **Neon is not woken outside the daily window (N-03, ADR-0009); the same holds for the hourly start of the `tahub-ops` job, whose two modes (`tahub-ops --mode=hourly`, `tahub-ops-refresh --mode=refresh`) are asserted in TC-150 (h) and TC-140:** an `auto` run at an hour that is not `MAINTENANCE_DB_HOUR` opens **zero database connections** (a connection counter on the pool) and still deletes incoming objects older than 24 h from storage; an `auto` run inside the window and a run with `scope=full` at any hour execute the database part; `scope=storage` never opens a connection, even inside the window; `scope=full` is refused for a non-scheduler identity like everything else.
Expected: one authenticated entry point for the scheduled sweeps; safe to call more often than needed; the hourly call costs no CU-hours outside the window and holds no alert logic.
Automated in: case (a) end to end: tests/e2e/specs/m1.3/maintenance.clock.spec.ts; the rest: backend integration (T-041).

TC-132 Cloud Scheduler observed firing in staging and in production
Covers: INT-014.1, BE-045/AC1, BE-045/AC2
Level: smoke-real · Priority: P0
Given staging, which has its own four Cloud Scheduler jobs (plan G2-10; round 3 adds `ops-hourly`, T-010), and the production project before go-live (empty database). When (a) in staging the jobs `maintenance-hourly`, `ops-hourly`, `backup-daily` (02:00 ICT) and `restore-test-monthly` are listed, each is run once by hand and then **observed firing on its schedule at least once** (each hourly job over 2 hours; the daily job after its first night; the monthly job by a forced run); the first observation is made at M1.3 (maintenance) and M1.5 (ops, backup, restore test); (b) the same listing and observation is repeated for the production jobs before go-live; (c) a CI workflow may also call `runMaintenance` on staging with its workload identity (a quick check, not the scheduler proof); (d) the identity of each of the four Scheduler jobs is read with `gcloud scheduler jobs describe <job> --format='value(httpTarget.oauthToken.serviceAccountEmail,httpTarget.oidcToken.serviceAccountEmail)'`; (e) `tahub-ops` and `tahub-ops-refresh` are each executed once with **no `--mode` argument** (by the CTO's staging identity, the only one that may start a job with overrides, T-053). Then in both environments each job's log shows a scheduled start with a success status, `runMaintenance` returns 200 with the effects of TC-131, the `tahub-ops` execution writes a fresh `ops/neon-usage.json` (TC-124), and `backup_runs` has the entries; (d) all four Scheduler jobs print the same account `tahub-scheduler-<env>` (`maintenance-hourly` through OIDC, the other three through OAuth) and no other; `tahub-ops-refresh` has no Scheduler job; (e) both executions **exit with code 2**, do nothing (no database connection, no Neon call, no ops-bucket write) and show as failed in the job log, so a mis-wired trigger fails visibly (TC-150 (h)). This removes the "stub" badge from INT-014.1.
Expected: the real scheduler is proven where it runs, twice (staging and production); the clock-injected TC-098 proves the 7-dump rule.
Automated in: manual checklist + tests/smoke/ (filled during build)

TC-133 E2E: history tab and owner picker on the talent profile
Covers: INT-004.4, INT-004.5, FE-011/AC2, FE-011/AC3
Level: e2e · Priority: P1
Given a talent with three edits by two users, signed in as a Recruiter. When opening the profile, opening the history tab, and opening the owner picker. Then `listTalentHistory` is called when the history tab opens (once per opening), `listUsers` fills the picker (a Recruiter can read it: Q-051) and shows every active user; the observed calls of each step equal the expected `operationId` (no extras); reassigning the owner works (TC-032).
Expected: both steps VERIFIED in the graph.
Automated in: tests/e2e/specs/m1.2/talent-edit.spec.ts (`@M1.2 @INT-004`, Recruiter: history once per opening, owner picker lazy and complete). Written red in T-021.

TC-134 E2E: value lists, provinces and positions are loaded for the pickers without deviating the host step
Covers: INT-010.0, INT-010.1, FE-030/AC1, BR-015
Level: e2e · Priority: P1
Given a signed-in user opening forms with the status, channel, province and position pickers, each time in a fresh browser context (as Playwright does). When (a) a form opens inside the window of `INT-010.0`; (b) the profile page opens inside INT-004.2 (edit talent) and INT-004.3; (c) the manual-create form opens inside INT-005.1; (d) the review screen opens inside INT-007.2 and INT-007.4; (e) the manual-resolve form opens inside INT-008.2 and INT-008.3; (f) the owner picker of the profile (TC-133) is not opened; (g) the page also makes one call that no step lists (a test route that calls `listTalentHistory` inside INT-005.1). Then (a) `listValueLists` and `listProvinces` are both called (the step lists the second one in `extraOperationIds`), the pickers show the bilingual values and the official province list, and a second open of a form in the same session does not repeat the calls (cached) or, if it does, only inside the same step; (b)-(e) the calls of `listValueLists`, `listProvinces` and **`listPositions`** that these forms make on first load are **not "extra"** in the host step (`INT-010.0` and `INT-010.1` are `ambient: true`, 10.1), and every host step is VERIFIED, not DEVIATED, in the generated graph (G2 review R2-01); the forgiven calls are listed under "ambient (allowed)" in `deviations.md`; (f) **`listUsers` is not called on page load** (the owner picker stays lazy, as TC-133 assumes), so it never appears as an extra call in INT-004.2; (g) an unrelated extra call in the host step still makes that step DEVIATED "extra". Each ambient step is still proven in its **own** window (INT-010.0 with both operations; INT-010.1 with `listPositions`, TC-045), and every call is made inside some `flowStep` window (none is "unattributed", TC-129).
Expected: INT-010.0 and INT-010.1 VERIFIED with their operations; INT-004.2, INT-005.1, INT-007.2 and INT-008.2 not DEVIATED by the pickers; the graph fails only for real deviations.
Automated in: tests/e2e/specs/m1.2/catalogues.spec.ts (a, cache, b, f) and the INT-005.1 window of tests/e2e/specs/m1.2/create-talent.spec.ts (c); (d)/(e) with M1.3/M1.4; (g) needs a test route (not built). Written red in T-021.

### 8.13 Added in revision 3 (TC-135..TC-144)

TC-135 A draft or manual create that matches several talents merges into the one talent TA picks
Covers: BE-035/AC1, BE-035/AC2, BR-008, INT-007.4d, INT-005.1d
Level: integration · Priority: P0
Given talents T1 (phone P1) and T2 (email E2), and a draft (or a manual create, or a FAILED item being resolved) with P1 and E2, so that `DUPLICATE_DECISION_REQUIRED` lists both. When (a) TA merges into T2 with `mergeIntoTalentId = T2`, `mergeIntoVersion` = T2's version, `acknowledgedMatchIds = [T1, T2]`; (b) the same with T1; (c) `decision = KEEP_SEPARATE`; (d) `MERGE` without `mergeIntoTalentId`, with an ID that is not in the match set, or with `acknowledgedMatchIds` missing T2; (e) T2 was edited by someone else after TA opened the draft (stale `mergeIntoVersion`); (f) a third talent T3 with the same phone was created after the draft was parsed. Then (a) T2 gets the application, the CV file and the fields TA picked; **T1 is untouched** (same version, no new application, no history row) and stays a separate talent; history of T2 records the merge with the fields taken and the audit log has one merge entry; (b) the mirror image; (c) a new talent is created and T1 and T2 stay unchanged; (d) is refused and nothing changes: `MERGE` without `mergeIntoTalentId` is **400 `VALIDATION_FAILED`** with `details.fields[0] = {path: "duplicateDecision.mergeIntoTalentId", rule: "merge_target_missing"}`; `MERGE` with the ID of a talent that does not exist, or of an existing talent that is not among the current matches, is **400 `VALIDATION_FAILED`** with the same path and `rule: "merge_target_not_a_match"` (BE-035 AC1, Default (CTO); the contract text of `createTalent`, `approveParseItem` and `resolveParseItemManually`; each response validates against the `Error` schema, whose `VALIDATION_FAILED` branch requires typed `details.fields`, TC-096); any other rule name, any other status for these two cases, or a change to the data fails the test; (d) is run on all three operations; an `acknowledgedMatchIds` that is not the current match set (missing T2, or one extra) is **409 `DUPLICATE_DECISION_REQUIRED`** as the contract says, so the two failure kinds are told apart by status and code; (e) is 409 `VERSION_CONFLICT`, nothing changes; (f) is 409 `DUPLICATE_DECISION_REQUIRED` again with all three matches (BE-035 AC3). No path merges the other matches silently, and no two talents are ever merged into each other as a side effect. The same rules apply to manual create and to resolving a FAILED item.
Expected: exactly one chosen talent absorbs the new application; every other match stays separate (Q-054, D-12 closed); a bad merge target is a 400 with a field error, never a silent merge and never a 500.
Automated in: tests/integration/ (filled during build)

TC-136 Database outage or Neon suspension: 503, banner, one alert, recovery without restart
Covers: NFR-006, BE-044/AC2, BE-041 (statement)
Level: integration + e2e (fault injection on the database connection; Resend stub; injected clock) · Priority: P0
Given a running backend and frontend, three active Admins, one deactivated Admin and a Recruiter, and the alert-recipient cache in the ops bucket `tahub-<env>-ops` (`ops/alert-recipients.json`). When a fault is injected (a) connection error with SQLSTATE `53000`, (b) a write that fails because the storage cap is hit, (c) database unreachable; then, while the fault is on, one operation of every kind that touches the database is called (sign-in, `getCurrentSession`, `listTalents`, `createTalent`, `updateTalent`, `completeCvUpload`, `approveParseItem`, `getUsage`) and the `tahub-ops` job runs twice (and `runMaintenance` once, which sends nothing, TC-131); then the fault is removed. Then every database-backed operation answers **503 `SERVICE_UNAVAILABLE`** with `details.retryable = true`, `details.reason = DATABASE_QUOTA` for (a) and (b) and `DATABASE_UNAVAILABLE` for (c), and `Retry-After: 60` (an integer header; the same value the frontend waits on the upload page, FE-020 AC7, TC-145); **nothing is half-written** (after recovery no partial talent, application, consent or audit row exists for the failed writes: a row count and canary scan); `getHealth` still answers 200 (TC-130); the frontend shows the bilingual banner of FE-020 AC7 (ADR-0012 review 3; also TC-145) and not a generic error or a blank page; `db_quota_suspended` (a, b) or `db_unavailable` (c) is logged without personal data; **an outage starts (CTO #45)** at once on `db_quota_suspended`, but for `db_unavailable` only when it was logged in **3 distinct minutes within 10** (one or two minutes, or three spread over more than ten, mail nothing); **exactly one alert email** goes to each of the three active Admins and to nobody else, sent **by the `tahub-ops` job** from the ops-bucket recipient cache, without needing the database (round 3, R2-04; the email goes out on the job's next run, up to an hour after the outage starts, so the test starts the job by hand), the worker sends none (Resend stub), and the second `tahub-ops` run sends no second one; **no Cloud Monitoring policy sends the same signal to the Admin channels** (on staging the policy list shows no `tahub-admin-*` channel attached to a `db_quota_suspended` or `db_unavailable` policy; ADR-0012), so each Admin gets one email, not two; files already in storage are untouched; when the fault is removed **the next request succeeds without restarting any instance**, the banner goes away at the next call, and a later outage is mailed again once the earlier one has ended (**CTO #43:** after 24 h with no 503 signal; an unreachable-database outage also once the database has been read since; a read does not close a quota outage). **The ops jobs do not fail for a database outage (CTO #47, #49):** `tahub-ops` (hourly) and `tahub-ops-refresh` log `db_unavailable` or `db_quota_suspended`, exit 0 and keep the recipient cache, so `tahub-<env>-ops-failed` adds no second mail; any other database error still fails the run. Known consequence (#47): an unreachable database while there is no API traffic sends no outage mail.
Expected: an outage is visible, bounded and reversible; no data is lost or half-written (ADR-0012).
Automated in: 503 mapping: apps/backend/src/common/errors/db-unavailable.spec.ts (`database outage -> 503 (TC-136 mapping)`) and apps/backend/src/database/db-baseline.int-spec.ts (`real database errors become 503 SERVICE_UNAVAILABLE`). Outage mail, start and end of an outage, jobs that do not fail (#43, #45, #47, #49): apps/backend/src/jobs/ops/run-ops.spec.ts. No alert definition uses an outage metric: scripts/infra.test.mjs; on the live policies infra/gcp/96-observability-check.sh (staging). Banner component: apps/frontend/src/states/states.test.tsx. **Not automated:** the end-to-end run (every database-backed operation under fault, the half-written scan, the banner in a browser, recovery without restart).

TC-137 Backup egress controls: unchanged days copy the previous dump; a deletion forces a real dump
Covers: BE-045/AC1, BE-045 (statement), BE-014/AC1, INT-014.1
Level: integration (injected clock, scratch storage, `pg_dump` call counter) · Priority: P0
Given the backup job, the `db_write_marker` of ADR-0012 and 9 simulated nights. When (a) a night follows a day with no business writes; (b) a talent is then permanently deleted (TC-040) and the next night runs; (c) writes happen and the next night runs; (d) the job runs twice in one night. Then (a) **no `pg_dump` runs** (call counter 0), the previous dump is copied inside storage to today's key and `backup_runs` has `kind=copy_unchanged` with the byte size of the copy; (b) the deletion counts as a write, so the next night is a real dump (`kind=dump`, `pg_dump` call counter 1) and the deleted talent's data is absent from that dump and, with nightly dumps continuing, from every dump 7 days old or older (the 7-day expiry of TC-042 still holds); the same night with egress between 90% and 100% is TC-138 (e) (Q-058), and what is deleted after that forced dump is TC-151 (BE-045 AC4); (c) a real dump; (d) no second file for the same day; after 9 nights **exactly 7 files exist** whatever mix of `dump` and `copy_unchanged` produced them (TC-098), the oldest is deleted, and a failed run deletes nothing. A copy is byte-identical to the dump it copies and restores like one (TC-099 on a `copy_unchanged` file).
Expected: quiet days cost no Neon egress and no deleted data hides in an old dump longer than 7 days.
Automated in: tests/e2e/integration/backup.test.ts (written red in T-048).

TC-138 Backup is skipped above 90% of the monthly Neon egress, with an urgent alert (Q-057); a deletion forces the next dump unless it would exceed 100% (Q-058)
Covers: BE-045 (statement), BE-045/AC1, BE-045/AC3, BE-045/AC4, BE-014/AC1, INT-014.1
Level: integration (injected clock, Neon API stub, Resend stub); (l) and the staging part of (m) are smoke-real on `tahub-stg-backups` · Priority: P0
Given the egress limit of 5 GB (configured), seven existing dumps, three active Admins, one deactivated Admin and two Recruiters, and a Neon API stub that reports month-to-date transfer. When the nightly job runs with month-to-date transfer plus the size of the last real dump (a) just below 90% of the limit (89.9%), (b) **over** 90% (BE-045; exactly 90.0% still dumps) **with no permanent deletion since the newest dump**, (c) in the next billing month, (d) twice on the same night; and **with a permanent deletion (TC-040) since the newest dump**: (e) at a projected 95%, (f) at a projected 101%, (g) at exactly 100.0% and at 100.1%, (h) after (e), on the following nights with **no new deletion**, business writes and a projected 95%, (i) two deletions on one day, and a deletion after the night's job has run, (j) the forced dump fails (stub error), (k) the combined case after a long skipped stretch: seven dumps dated days 1-7 that contain the deleted talent's canary, then ten nights (days 8-17) at a projected 91%-99% with no deletion pending, a deletion on day 18, a projected 95% on the night of day 19, and above 90% (but not above 100%) on the nights of days 20-25. Then (a) a real dump is taken; (b) **no `pg_dump` runs**, `backup_runs` has `kind=skipped_quota`, **the seven existing dumps are all kept** (nothing deleted, nothing added), and **one urgent alert** (subject marked urgent, Vietnamese and English, saying a backup was skipped and Neon must be upgraded, with the figures and the limit, and no personal data) is sent to each of the three active Admins and to nobody else (Q-049, Q-057); (c) the job dumps again; (d) no second urgent email for the same night; (e) **a real dump is taken** (`kind=dump`, `pg_dump` call counter 1; BE-045 AC3), no skip alert is sent for that night, the canary of the deleted talent is absent from that dump, and the dump counts as one of the 7 files (the oldest is rotated out as in TC-098) and every other dump 7 days old or older is deleted too (BE-045 AC4; the boundary and the other cases are TC-151); (f) **no `pg_dump` runs**, `kind=skipped_quota`, the seven dumps are kept, the urgent alert is sent as in (b) and its text says that **deleted data may still be in the existing backups** (figures only, no personal data), and the "deletion pending" state is not cleared, so the next night with projected egress under or at 100% takes the forced dump; (g) a dump at exactly 100.0% (the limit is exceeded only above it) and a skip at 100.1%; (h) **the forced-dump rule keeps applying while the oldest kept dump predates the deletion** (ADR-0012 step 4; TC-151 (c)): every such night takes a forced dump (a night without writes copies the previous dump instead, step 2) and then deletes every dump 7 days old or older; once the oldest kept dump post-dates the deletion (at most 7 nights) it is no longer pending, and a night at 95% is skipped as in (b); (i) two deletions on one day force one dump, and a deletion after that night's job forces the next night's dump; (j) the failed forced dump **deletes nothing** (hard assertion, BE-045 AC4: the storage listing before and after the failed night is identical, including every dump 7 days old or older), records `result=failed`, leaves the pending state set, alerts every active Admin and nobody else as a failed backup, and the next night tries again (the failure variants are TC-151 (d)); (k) **hard assertions (BE-045 AC4; open point 11.2 #19 closed in rev 5, CTO decision #19):** on days 8-17 every night is `skipped_quota` and all seven dumps are kept (nothing deleted, (b)); on the night of day 19 the forced dump (`kind=dump`, `forced=true`) succeeds and has no canary, the seven old dumps still exist while it runs, and **after it succeeds every one of the seven old dumps is deleted** (each is 7 days old or older), so exactly **one** dump remains (fewer than 7 is allowed) and a canary scan of every remaining file finds nothing; on the nights of days 20-25 the deletion is no longer pending (the oldest kept dump, the forced one, post-dates it), so each night is `skipped_quota` with the urgent alert, **nothing is deleted**, and the alert has no "deleted data may still be in the backups" wording; the test records, per night, the age of the oldest kept dump and **fails if any dump that holds the canary exists on any night from day 19 on**. The deletion in (k) is made by the **job's own date rule** (age 7 days or older) and by nothing else: scratch storage has no lifecycle, and **no assertion of this TC counts the 45-day bucket backstop toward BE-014 AC1 or BE-045 AC4**. A skipped dump is also logged as the `skipped_quota` result that the alert policies of plan T-054 watch. **Real configuration and a long stretch (R3-01, rev 6, made exact in rev 7):** (l) the test reads the lifecycle configuration of the **live staging backups bucket** `tahub-stg-backups` (`aws s3api get-bucket-lifecycle-configuration --endpoint-url <R2 endpoint>`; not scratch storage, not a stub) and asserts that it has **exactly one rule with an `Expiration`**, and that this rule has prefix `daily/`, `Status: Enabled` and **`Expiration.Days = 45`** (the ADR-0012 value, written by the infrastructure script from `infra/r2/backups-lifecycle.json`, T-010; the same read-only on `tahub-prod-backups` at T-059). R2's own default multipart-abort rule (`AbortIncompleteMultipartUpload`, no `Expiration`) is **ignored**. The test **fails** for `Days` of 38 or less (31-day Neon period + 7 kept dumps) and for any other value than 45, for a second rule with an `Expiration` (on any prefix, whole-bucket rules included), for the expiry on another prefix instead of `daily/`, for a disabled rule, for no expiry rule at all, and for an unreadable configuration (the test never passes by skipping). **Scratch-storage runs and `BACKUP_DATE_OVERRIDE` runs cannot observe lifecycle expiry** (no real time passes over the objects, and R2 removes an expired object up to 24 h after its expiry), which is why this read of the live configuration exists; (m) the stretch case: seven dumps and then **12 consecutive nights** (days 8-19) at a projected 91%-99% with no deletion pending (10 or more; the stretch can last until the Neon period ends or the user upgrades) leave **exactly the same seven objects** (same keys, sizes and SHA-256), none deleted by the job (no delete call in the storage stub call log) and, on the staging run with `BACKUP_DATE_OVERRIDE`, none expired by the bucket: the `x-amz-expiration` header of each kept dump (`head-object`), if present, is dated 45 days after its upload date (never earlier), so no kept dump can expire before the stretch ends; this check shows the backstop does not harm the kept dumps, it is **not** evidence for BE-014 AC1 or BE-045 AC4.
Expected: a night without a new dump is the accepted cost of not suspending the database (Q-057), and no storage rule outside the job can take the kept dumps away during it (R3-01): the live rule is exactly one expiry on `daily/` at 45 days and is never counted toward BE-014 AC1 or BE-045 AC4; a deletion wins over the skip up to 100% (Q-058), so the 7-day rule of BE-014 AC1 holds in the normal case and, with BE-045 AC4, after a long skipped stretch; the user is told the same night.
Automated in: tests/e2e/integration/backup.test.ts (`pnpm --filter @tahub/e2e test:jobs`): (a), (b) at 90.1%, (c), (d), (e), (f), (g) at 101% and 99.9%; (h) in "TC-151 nightly dumps after a deletion"; (j), the forced-dump failure cases (CTO #51), in the three "TC-151 a failed forced dump" cases (`pg_dump` error, empty dump, cut upload); (k) in "TC-151 TC-042 a long skipped stretch", whose 10 skipped nights are also the scratch-storage part of (m). apps/backend/src/jobs/backup/policy.spec.ts (`pnpm --filter @tahub/backend test`): exactly 90% and 100% and one byte above, (b) and (g); a new period, (c). (i) in "TC-138 two deletions on one day force one dump; a deletion after that night forces the next". (l) and the real-bucket part of (m): staging, no script yet (5.2.1).

TC-139 Combine slot busy: the second capture waits 20 s, then gets a retryable 503; its parts are kept; the frontend retries once
Covers: BE-043 (statement), BE-030/AC4, FE-020/AC2
Level: integration + e2e-mobile (the combine child is replaced by a stub that holds the slot; injected clock) · Priority: P1
Given one API instance whose single combine slot is held by capture A (a stub combine that takes 40 s), and capture B of three photos uploaded to incoming. When B calls `completeCvUpload` while A holds the slot, and again after A finishes. Then B waits up to 20 s; if the slot is still busy at 20 s the answer is **503 `SERVICE_UNAVAILABLE`** with `details.retryable = true` and `details.reason = BUSY`, B's **incoming parts are not deleted** and no CV file or parse item exists; the answer carries `Retry-After: 60` and the frontend (in the mobile profile of TC-083) shows the FE-020 AC7 banner, **retries `completeCvUpload` once** after the `Retry-After` time (plan N-04; fake clock), and if that also fails shows the error with a **"Try again"** button (FE-020 AC7; the full sequence is TC-145); because the parts were kept, a later call after A finished completes normally (202) and gives the same SHA-256 as an uninterrupted run (TC-128); A is unaffected; while A and B compete `getHealth` and `listTalents` keep answering (TC-073).
Expected: concurrency in the isolated combine step is bounded and recoverable, never a crash or a lost capture (ADR-0011).
Automated in: tests/integration/ and tests/e2e/ (filled during build)

TC-140 Alert channels follow the active Admin set after the daily sync
Covers: BE-044/AC3, INT-014.1, NFR-006
Level: integration (Cloud Monitoring API stub that records every call; a pool connection counter; a conditional-write stub of the ops bucket; the `tahub-ops` and `tahub-ops-refresh` jobs) + smoke-real (staging) · Priority: P1
Given Admins A1, A2, A3 active and the ten fixed Cloud Monitoring email channel slots `tahub-admin-01…10`, created once by the infrastructure task (T-010) with slots 01-03 enabled and pointing at A1-A3, slots 04-10 disabled, slots 01-05 attached to the budget and 01-10 attached to every alert policy (plan R2-04), and the ops-bucket recipient cache. When Admin A4 is added, A2 is deactivated and A3 is demoted to Recruiter, and the channel sync runs (it runs in two places: in **`tahub-ops-refresh`** (`--mode=refresh`) after each user change, started by the API without overrides, TC-150 (g); and in the first **`tahub-ops` hourly run** (`--mode=hourly`, Scheduler `ops-hourly`) at or after `OPS_DB_HOUR` (02:00 ICT) on a date without a successful refresh; every other hourly run opens no database connection, TC-150 (h); ADR-0012 "how `tahub-ops` knows its mode"; on the integration level with the stub, on staging with the real API); then once more with no change; then with 7 active Admins; then with 11 active Admins. Then after the sync the set of **enabled** slots (`gcloud monitoring channels list --filter='labels.tahub=admin AND enabled=true'`) has exactly the emails of the active Admin set (A1, A4); the slots of A2 and A3 are **re-pointed to another active Admin or disabled**, so no enabled slot holds the address of a deactivated or demoted user; the stub call log shows **only updates of existing slots**: **no channel is created or deleted** (the ten channel IDs are the same before and after), and **no alert-policy call and no budget or billing call** is made by the job; the second sync with no change makes no update call; with 7 active Admins seven slots are enabled and the budget (slots 01-05 plus the billing account's own admins, as the plan states) reaches at most **5 slots**, while the enabled slots still equal all 7; with 11 active Admins ten slots are enabled and the **hourly** job emails the active Admins asking to add slots (from the cached recipient count, once per period in `ops/alert-state.json`; the refresh job sends no email and does not write the alert state) instead of failing; the recipient cache `ops/alert-recipients.json` (used when the database is down, TC-136) equals the full active Admin set **after a `tahub-ops-refresh` run** (it reads the database once) **and after the window run of the hourly job**, and is left untouched by every other hourly run, which opens no database connection (in an hour with no user change the cache is as the last refresh or window run left it; R3-02); it holds a `readAt` (the time of the database read that produced it). **Connection counts and window (R3-02, plan 12.2 item 16):** with the pool connection counter, a `tahub-ops-refresh` run opens **exactly one** database connection, makes no Neon API call, sends no usage email and leaves `ops/alert-state.json` byte-identical; an hourly run at 01:00 ICT opens **none**; the **first hourly run at or after 02:00 ICT** on a date without a successful refresh (`lastRecipientRefreshDate` older than that ICT date) opens **exactly one**, refreshes the cache and slots and sets `lastRecipientRefreshDate`; a **second hourly run the same ICT date** (03:00) opens **none**; when the window run **fails** (the database read errors), `lastRecipientRefreshDate` is not advanced and **the next hourly run retries** (exactly one connection attempt) until it succeeds, after which no run that date opens one; on the next ICT date the first run at or after 02:00 opens one again. **Overlap case (race):** a refresh run and a window run overlap on `ops/alert-recipients.json`, driven by the conditional-write stub in both orders: (i) the run with the **older** `readAt` writes **after** the one with the newer `readAt`: its write does not overwrite the stored file, and the file keeps the newer set and `readAt`; (ii) both read the same ETag and both write with `If-Match`: the second write is refused with 412, the writer re-reads, and overwrites only if its own `readAt` is newer; (iii) in every interleaving the final file holds the Admin set of the **newer database read** (inject an Admin change between the two reads so the sets differ) and the **channel slots match the file as stored after the write**, not the set of the losing run, and no enabled slot holds a deactivated user; on staging the same race is run once against the real R2 bucket (conditional `PutObject` with `If-Match`); the alert policies reference only existing slots. On staging a forced backup failure produces an alert email to each active Admin and none to a deactivated one.
Expected: the people who get the alerts are exactly the people who can act on them (Q-049, Q-048).
Automated in: local part: apps/backend/src/jobs/ops/channels.spec.ts, recipients.spec.ts (the write race), run-ops.spec.ts (connection counts and window) and ops-job.int-spec.ts (refresh on Postgres). The staging part (real channel sync, real-bucket race, backup failure email) is manual: staging exit item, 5.2.1 (CTO #52).

TC-141 Parse time budget: OCR stops at the budget and drafts from the pages read
Covers: BE-032 (statement), BE-031 (statement), BE-032/AC3, FE-021/AC4
Level: integration (stub OCR with a configurable time per page; injected clock; `PARSE_BUDGET_*` configuration) · Priority: P0
Given a scanned 20-page PDF whose OCR takes 10 s a page (so it cannot finish in `min(30 s + 6 s x pages, 110 s)` = 110 s), a scanned 3-page PDF with a budget of 48 s, and a 20-page scan whose OCR takes 1 s a page. When parsed. Then the slow 20-page scan **stops OCR when the budget is spent and builds the draft from the pages read so far**: the item ends `PARSED` (when name and contact were found on those pages) or `FAILED` with the normal content reasons (`NAME_MISSING`, `CONTACT_MISSING`), **never `FAILED` for time**; the metric `pagesRead` is lower than the page count (and is logged without content), and `getParseItem` and `listParseItems` return **`pagesRead` and `totalPages`** (required, nullable integers: on `ParseItem` and on `ParseItemSummary`; `pagesRead <= totalPages`; both null while `PROCESSING` or when the file failed before its pages could be counted; equal for text-layer PDFs and DOC/DOCX; stored in the same transaction as the result; validated by the contract tests, TC-096) with `pagesRead` equal to the pages actually read, derived from the approved budget rule and not hard-coded: `pagesRead = min(totalPages, floor((budget - t0) / tPage))`, where `budget = min(30 s + 6 s x pages, 110 s)`, `t0` is the time the backend has already used before OCR starts (as it measures it, on the injected clock) and `tPage` the stub's time per page (so 11 of 20 in the slow fixture when `t0 = 0` and pages take 10 s; 20 of 20 in the fast one; revised in T-032 wave 2, the earlier "7 of 20" did not follow from the rule); the draft shows nothing from the unread pages; the budget is page-aware (the 3-page scan gets 48 s, the 20-page one 110 s, and a 21st page is `FILE_TOO_LONG` before any OCR, TC-122); the fast scan reads all 20 pages and `pagesRead = totalPages = 20`; the item is not retried and not left in `PROCESSING` (TC-067's 5-minute rule is not what ends it); the elapsed time is recorded for TC-068.
Expected: a long slow scan gives TA a partial draft to review instead of a failure (Q-056); the review screen says so, from the two fields above (TC-146, FE-021 AC4).
Automated in: tests/integration/ (filled during build)

TC-142 A time or memory limit hit ends `FILE_UNREADABLE` and is not retried
Covers: BE-032 (statement), BE-043 (statement), BE-042 (statement)
Level: integration (conversion stub that is killed by the time limit, by the memory limit, and that exits normally; fault-injecting queue) · Priority: P0
Given a DOC/DOCX conversion (or PDF rasterisation) child that (a) exceeds its time limit, (b) exceeds its memory limit and is killed by the kernel, (c) hits a decompression-bomb limit, (d) fails once with a transient error and succeeds on the second attempt, (e) crashes with an unexpected error three times. When the parse job runs. Then (a), (b) and (c) end the item `FAILED` / `FILE_UNREADABLE` on the **first attempt, with no retry** (the queue stub shows one delivery and the attempt counter is 1), no partial talent exists, the VI/EN message for `FILE_UNREADABLE` is shown; (d) is retried and succeeds (BE-042 retries are for transient errors only); (e) ends `PARSER_ERROR` after the 3 attempts (retry rule of TC-069); `PARSER_ERROR` is never the reason for a limit hit. The photo combine in the API is the other path: a time or memory limit hit there is 400 `UPLOAD_UNREADABLE` and creates no parse item (TC-123).
Expected: the reason code of a limit hit is fixed and distinct from a crash (Q-056; open point 11.2 #5 closed).
Automated in: tests/integration/ (filled during build)

TC-143 Test hooks cannot run in staging or production
Covers: NFR-005, BE-041 (statement)
Level: integration + static check · Priority: P0
Given the backend started with `ENABLE_TEST_HOOKS=true` and `APP_ENV` set to `local`, `ci`, `staging` and `production` in turn, and with `PARSER_IMPL` set to `hang`, `crash` and `fixed` in the same four environments, and the production build artefact (the container image built for staging/production). When the process starts and the routes are listed. Then in `staging` and `production` the process **refuses to start** (non-zero exit, a clear message that names the setting, no secrets printed) for `ENABLE_TEST_HOOKS=true` and for each of the three test parser values, whatever the other settings are; in `local` and `ci` they start and `POST /__test/clock` exists; in the **production build** no `/__test/*` route exists (the route table of the built image contains none and a request returns 404); the deployed staging service answers 404 on `/__test/clock`, through the Worker and directly.
Expected: the hooks that tests need (clock, hang/crash/fixed parsers) cannot be switched on where real data lives.
Automated in: apps/backend/src/config/test-hooks-guard.spec.ts (`test-hook guard (TC-143)`: refused in staging/production) and apps/backend/src/test-hooks/test-hooks.spec.ts (hooks mounted only with ENABLE_TEST_HOOKS), guard in apps/backend/src/config/config.ts; E2E use of the hook in tests/e2e/src/clock.ts and tests/e2e/specs/smoke/health.spec.ts (not reachable through the Worker). M1.0. CI image check: later.

TC-144 E2E mobile: a photo over 40 megapixels is refused with a message to use the camera's normal mode; the other thumbnails stay
Covers: FE-020/AC6, BR-014, NFR-008
Level: e2e-mobile (iPhone WebKit and Pixel Chromium profiles; synthetic 41-megapixel image under 10 MB) · Priority: P1
Given the mobile upload page with the "Take photos" capture of TC-083 and three synthetic photos: A (normal), B (41 megapixels, a flat-colour image that stays under the 10 MB per-photo limit) and C (normal), plus a synthetic photo of exactly 40 megapixels. Two paths are tested: **(1) the browser can read the image size** (JPEG and PNG in both profiles) and **(2) it cannot** (a synthetic HEIC in the desktop Chromium profile, or a profile where `createImageBitmap` is stubbed to fail). Scenarios: (1a) TA adds B to the capture; (1b) TA reorders so that B is second and presses Done; (2a) the same capture where the size cannot be read before upload; (2b) the same with the order changed (C, B, A) before Done; (3) the 40-megapixel photo; (4) one photo that cannot be decoded at all (`UPLOAD_UNREADABLE`) in a capture of three. Then:
- (1) **The check runs before upload** (Default (CTO)): no `createCvUpload`, no storage PUT and no `completeCvUpload` is sent for the capture (the network log of the test shows none); B is marked as too large on its thumbnail (not a generic error), the message in the user's language says the photo is too large and **asks TA to switch the camera to its normal photo mode** (the contract's `IMAGE_TOO_LARGE` texts already contain this advice: `message_vi` "Ảnh quá lớn (trên 40 megapixel). Hãy chuyển camera sang chế độ chụp thường và chụp lại." and `message_en` "Photo is too large (over 40 megapixels). Switch the camera to its normal photo mode and retake it."; the pre-upload message of path (1) carries the same advice; TC-020 checks both languages exist in the frontend catalogue; checked in Vietnamese and in English), **A and C stay on screen in their order** and can be reordered or removed, Done stays disabled (or refuses) until B is removed, and after B is removed Done uploads A and C (two pages, 202) without TA taking A and C again.
- (2) The bytes are uploaded, `completeCvUpload` answers **400 `IMAGE_TOO_LARGE` with `details.photoIndex` and `details.megapixels`** (both are required by the contract's `ErrorDetailsPhoto` rule for this code; `photoIndex` is the 0-based index into the `files[]` of `createCvUpload`, so B's position **in the order sent**) (so in (2b) the index is that of the reordered capture, not the order in which the photos were taken); incoming parts are deleted, no CV file, no parse item, no talent exists; the frontend marks **that thumbnail** (B) with the message and the advice, **keeps A and C**, shows no spinner, and after B is removed (or retaken in the normal mode) Done succeeds with the kept photos and a new B' (a new upload round; the first round left nothing behind, TC-052).
- (3) The 40-megapixel photo is accepted and parsed, with no notice (the boundary of Q-055).
- (4) `UPLOAD_UNREADABLE` for one undecodable photo carries `details.photoIndex` (and no `megapixels`); that thumbnail is marked with the contract text ("Không đọc được ảnh, hãy chụp lại." / "The photo cannot be read; please take it again."), the others stay; a combine child killed by its time or memory limit gives `UPLOAD_UNREADABLE` without details, and the page shows the same text for the whole capture.
- In every refusal the page lets TA continue (cancel, remove, retake) and shows a message that is not the generic upload error.
Expected: the 40 MP boundary the user kept (Q-055) is explained in words TA can act on, TA retakes only the one photo, and nothing is created by a refused capture (FE-020 AC6; R2-10).
Automated in: tests/e2e/ (filled during build)

### 8.14 Added in revision 4 (TC-145..TC-146)

TC-145 E2E: a 503 on the upload page shows the banner, retries once after 60 s, then offers "Try again"
Covers: FE-020/AC7, NFR-006
Level: e2e (fake browser clock; also run in the mobile profile of TC-083; backend replaced by the contract mock or a fault-injecting proxy) · Priority: P1
Given the upload page on desktop and the mobile "Take photos" capture, and a backend that answers **503 `SERVICE_UNAVAILABLE`** (`details.retryable = true`, `Retry-After: 60`, as in TC-136 and TC-139) to (a) `createCvUpload` once and then succeeds, (b) `completeCvUpload` once and then succeeds, (c) `createCvUpload` twice, (d) `completeCvUpload` twice, (e) a 503 without a `Retry-After` header, (f) a 503 whose `Retry-After` is 5. Cases (e) and (f) are **fault injection into the contract mock, not behaviour of the real backend**: the contract makes `Retry-After` a **required header with the value 60 on every 503** (round 3), so a conforming backend never omits it or sends another value; the real header is asserted on real responses by TC-136 and TC-139 and on every 503 definition by TC-096. They prove only that the frontend tolerates a violation: with the header missing it waits 60 s (the requirement's value), and with another value present the header wins (so the wait is not hard-coded). When TA uploads a synthetic PDF (desktop) or presses Done (mobile) and the fake clock is advanced. Then in every case the first 503 shows the banner **"Service temporarily unavailable, please try again in a minute"** (the Vietnamese text from the catalogue when the user's language is Vietnamese, TC-020), the progress spinner shows the waiting state, the selected file or the thumbnails **stay on screen**, and no talent, CV file or parse item is created by the failed call (TC-136 half-write check). (a), (b), (e): **exactly one automatic retry** is sent when the clock reaches 60 s after the 503 (no request at 59 s, one request at 60 s +/- 1 s), it succeeds, the banner disappears, and the flow continues to Processing and then Parsed as in TC-082 / TC-083; for (b) the retry is the same `completeCvUpload` call and gives one CV file and one parse item (idempotent, TC-048, TC-128). (c), (d): after the second 503 **no further automatic request is sent** (advance the clock by 10 minutes: the request count for that operation stays at 2), the banner is replaced by the error message with a **"Try again"** button, the spinner stops and the files stay on screen; pressing **Try again** sends a new request (a third), which succeeds when the fault is removed and continues the flow; if it fails with a 503 again, the banner shows again and the retry rule applies once more (one automatic retry, then the button). (f) waits 5 s for the retry. A 400 or 409 does not trigger the banner or the retry (TC-085, TC-144 still apply), a 503 on a page other than the upload page shows the global outage banner of TC-136, not this one, and a 503 while polling `getParseItem` after the upload follows the polling rule (polling continues, the 2-minute limit is not paused; TC-084).
Expected: a short outage costs TA one wait of about a minute and no re-selected files; a longer one ends in a clear button, never a silent loop or a lost capture (FE-020 AC7, Default (CTO)).
Automated in: tests/e2e/ (filled during build)

TC-146 E2E: the review screen says that only part of a long scan was read
Covers: FE-021/AC4, BE-032 (statement)
Level: e2e (parse items created by the slow-OCR stub of TC-141; Vietnamese and English) · Priority: P1
Given PARSED drafts for (a) a 20-page scan of which OCR read 7 pages (`pagesRead = 7`, `totalPages = 20`), (b) a 20-page scan fully read (`pagesRead = totalPages = 20`), (c) a DOCX or text-layer PDF where OCR was not used (`pagesRead = totalPages`, equal and not null, as the contract fixes them), (d) a 1-page photo (1 of 1), (e) a scan of which only the first page was read (`pagesRead = 1`, `totalPages = 20`), (f) an item created before the fields existed, or one whose pages could not be counted (both null). When TA opens each in the review queue (the FE-021 AC1 list, which carries both fields on `ParseItemSummary`, then the AC2 review screen). Then (a) the review screen shows **"Only pages 1–7 were read; check the rest by hand"** (N = `pagesRead` exactly; the en dash as written in FE-021 AC4; Vietnamese text in Vietnamese mode, English in English mode, TC-020), above or beside the editable fields where it is visible on opening at 1280 px and at a phone width, without scrolling past the draft; the CV preview still shows all 20 pages so that TA can check the rest; Approve and Back keep working and are **not blocked** by the notice (the AC says the screen says so, nothing more); the draft shows no field taken from pages 8-20 (TC-141); (b), (c), (d) and (f) show **no notice** and never show "null", "undefined" or "1–0"; (e) shows **"Only page 1 was read; check the rest by hand"** (the singular wording fixed by the CTO, decision #20 and FE-021 AC4; never "pages 1–1"); the notice contains no personal data (it is generated from two numbers) and does not appear on the failed list (FAILED items show their reasons instead, FE-022); after approval the notice is gone from the talent profile.
Expected: TA knows when a draft may be missing information from unread pages and checks the rest by hand (FE-021 AC4, Default (CTO)).
Automated in: tests/e2e/ (filled during build)

### 8.15 Added in revision 5 (TC-147..TC-151)

TC-147 Child processes start with an allow-listed environment and hold no secret; the parent's environment holds none either
Covers: NFR-005, BE-043/AC1, BE-043 (statement), BE-030 (statement)
Level: security (unit with a stub tool inside the built image; integration with the real tools; one probe on staging) · Priority: P0
Given the backend image (ADR-0011 round 3, plan S-01), a mounted secret file per role (`api`, `worker`) that holds **synthetic canary secrets** (strings such as `CANARY-DBURL-<random>`, never real credentials), a parent process whose own environment is deliberately polluted with decoy variables (`DATABASE_URL`, `R2_SECRET_ACCESS_KEY`, `RESEND_API_KEY`, `PROXY_SECRET`, `NEON_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `NODE_OPTIONS`, `LD_PRELOAD`, `HTTPS_PROXY`), and a stub tool that, instead of working, writes its environment, command line, working directory, process group, user ID and open file descriptors to a file. When (a) each kind of child is started through `spawnIsolated()` with the stub (`soffice`, `pdfinfo`, `pdftoppm`, `tesseract`, `vipsheader` or `heif-info`, `vips`, and `node combine-child.js`); (b) the real flows run on the real tools of the image: a DOCX conversion, a 3-page scan through `pdftoppm` and `tesseract`, and a 3-photo capture combine; (c) `/proc/<pid>/environ` and `/proc/<pid>/cmdline` of every child and of the API and worker processes themselves (read from inside the container) are scanned for the canary values and for the decoy names; (d) the T-036 spike result recorded in ADR-0011 is read. Then (a) the environment of every child has **exactly the allow-listed keys of ADR-0011** and nothing else: `PATH` (a fixed value), `HOME` and `TMPDIR` (both the private temp dir), `LANG=C.UTF-8`, `VIPS_CONCURRENCY=1`, `OMP_THREAD_LIMIT=1`, `TESSDATA_PREFIX` and `MALLOC_ARENA_MAX=2`; none of the decoys reaches it; the allow-list is one constant that the unit test reads, so adding a key to a spawn call without changing the list fails the test; the child's working directory is its private temp dir, it leads its own process group, its stdin is closed, and apart from the standard streams only its input and output files are open; (b) the real tools run normally with that environment (the DOCX converts, OCR reads the text, the combine gives the PDF of TC-128), so the scrubbing does not break valid files; (c) **no canary value appears in any child's environment, command line, `/proc/<pid>/environ` or open descriptors, and none in the parent's own environment block** (the secrets were read once from the mounted file at start-up and no environment variable carries one), and no canary reaches a log line (TC-113 scan); the same holds for a child killed by its time limit and for a child that crashes (its output goes to the log without the environment); (d) **where the spike adopted the extra layers**, a child cannot open a network connection (a connect to `169.254.169.254` or `metadata.google.internal`, and to a loopback listener started by the test, fails at once) and cannot read the secret file (permission denied: a separate user ID, or mode 0400 for the service user); where a layer was not adopted the TC records "not adopted" with the ADR-0011 reference and skips only that line, because the boundary is then the per-service identity of TC-148 and TC-149, which always run. On staging the same probe runs once on real Cloud Run (gen2), since user namespaces and the metadata server behave differently there than in Docker.
Expected: a compromised LibreOffice, Tesseract or image decoder starts with no secret in reach through its environment or command line; what it could still reach as the same user is bounded by TC-148 and TC-149.
Automated in: tests/security/ and tests/integration/ (stub tool and canary fixtures); tests/smoke/ (staging probe) (filled during build)

TC-148 Per-runtime identity: each service account, secret and R2 token holds exactly the rights of the ADR-0012 table (`pnpm iam:check`)
Covers: NFR-005, NFR-003 (statement)
Level: smoke-real (staging; production read-only before go-live) with an integration part for the checker and for the database roles · Priority: P0
Given the expected-rights table kept in the repository (one file derived from the ADR-0012 round-3 table: the runtimes `tahub-api`, `tahub-worker`, `tahub-ops` and `tahub-ops-refresh` (two job definitions, one service account and one `ops` secret, plan 12.2 item 16), `tahub-backup` and `tahub-restore-test`, **the two invoker service accounts `tahub-scheduler-<env>` and `tahub-tasks-<env>`**, the non-runtime "deployer" entry, their service accounts, their one secret each, their R2 tokens with bucket and permission, their database roles), staging after T-010 and the production project before go-live (T-059). When (a) `pnpm iam:check -- --env stg` runs against the real project (and `--env prod` at T-059); (b) the same table is read independently with `gcloud` (`gcloud projects get-iam-policy`, `gcloud secrets get-iam-policy`, `gcloud run services describe`, `gcloud run jobs describe`); (c) each R2 token is exercised with S3 calls on each of the three buckets; (d) the checker is run against recorded `gcloud` fixtures with one deliberate fault at a time: an extra role on the worker's account, an extra reader on the `ops` secret, a Neon key name inside the `worker` secret, a billing role on the `ops` account, a missing right, a second active secret version, an R2 token with a wider scope, **an overrides role (`run.jobsExecutorWithOverrides` or `run.developer`) on the Scheduler account, `run.invoker` for the API's account on `tahub-ops`, and an extra target (for example `tahub-ops-refresh`) for the Scheduler account**; (e) the migrations are applied to a scratch Postgres and the database roles are inspected. Then (a) exit 0 and a printed table that matches the ADR row by row (including the invoker accounts of (f)): **`tahub-api`**: `secretAccessor` on the `api` secret only, Cloud Tasks enqueuer on `parse-cv` plus `actAs` on the tasks-invoker account, `run.invoker` on the **`tahub-ops-refresh`** job only (no right on `tahub-ops`, none on any other job); **`tahub-worker`**: `secretAccessor` on the `worker` secret and log/metric writer, nothing else; **`tahub-ops` and `tahub-ops-refresh`** (the same account and the same secret): `secretAccessor` on the `ops` secret, `monitoring.notificationChannelEditor` and `monitoring.viewer`, **no billing role**; **`tahub-backup` and `tahub-restore-test`**: `secretAccessor` on the `backup` secret; (b) each of the four secrets per environment is readable by its own runtime's account only and has exactly one active version (8 across two environments, the cost basis of ADR-0012), and every Cloud Run service and job mounts it as a **file** with no secret in an environment variable (`describe` shows a volume mount and no `secretKeyRef`); the key names inside each secret (names only, listed once by the CTO or the user; the check never prints values) are exactly those of the table: `api`: app-role database URL, R2 token, Resend sending-only key, proxy secrets (current and next), session/token pepper; `worker`: app-role database URL and R2 token; `ops`: Neon project-scoped key, `tahub_ops_ro` URL, R2 token, Resend key, Cloudflare analytics token; `backup`: `tahub_backup` direct URL, R2 backups token, R2 ops read-only token, Resend key; so **no Neon key, Resend key, ops-bucket token or backups-bucket token is in the `worker` secret, no Neon key is in any secret but `ops`, and no migration database URL is in any runtime secret** (it lives only in the GitHub Environment of the migrate step); **`gcloud run jobs describe tahub-ops` shows the container argument `--mode=hourly` and `gcloud run jobs describe tahub-ops-refresh` shows `--mode=refresh`** (same image, same service account, same mounted `ops` secret in both, and no environment variable that sets or changes the mode); (c) R2 tokens: the `api` and `worker` tokens read, write and delete in `tahub-<env>-cv` and get AccessDenied on `-backups` and `-ops`; the `ops` token reads and writes `-ops` and is denied on `-cv` and `-backups`; the backups token reads and writes `-backups` and is denied on `-cv`; the backup jobs' ops token **reads** `-ops` and is denied a write or delete there; **no token can change bucket settings** (lifecycle, CORS and bucket deletion are denied); (d) every injected fault makes the checker exit 1 and name the account, secret or token and the extra or missing right, and the unchanged fixture exits 0 (so the check is not vacuous); **(f) invoker accounts and deployer (R3-02, rev 6, exact targets in rev 7):** both accounts are in the expected-rights file and in the `gcloud` reading of (b). **`tahub-scheduler-<env>`** (the OAuth/OIDC identity of the four Cloud Scheduler jobs) holds `roles/run.invoker` on **exactly** the `tahub-worker` service (`maintenance-hourly`) and the `tahub-ops`, `tahub-backup` and `tahub-restore-test` jobs, and nothing else: no `run.jobsExecutorWithOverrides`, no `run.developer`, no right on `tahub-ops-refresh`, no secret accessor, R2 token, database role, billing or monitoring role. **`tahub-tasks-<env>`** (the OIDC identity of the `parse-cv` queue) holds `roles/run.invoker` on the `tahub-worker` service only; the API's account holds `actAs` on it and no other account does. The right to start a job **with overrides** is held by no runtime or invoker account (only the CTO's staging identity, T-053); an extra role on each invoker account is among the fault fixtures of (d). The **deployer** (the identity that runs the T-010/T-059 scripts: the CTO or the user, never a runtime) holds `iam.serviceAccountUser` on the two invoker accounts and appears in the expected-rights file as a non-runtime "deployer" entry; no runtime account holds `iam.serviceAccountUser` on either invoker account, and a missing or extra deployer right fails the check like any other; **(g) lifecycle of the backups bucket (R3-01, rev 6, exact in rev 7):** the same read as TC-138 (l) (`get-bucket-lifecycle-configuration` of `tahub-stg-backups`, and of `tahub-prod-backups` read-only at T-059) shows **exactly one rule with an `Expiration`: prefix `daily/`, `Status: Enabled`, `Days = 45`**; R2's default multipart-abort rule is ignored; any other value (38 or less in particular), a second expiry rule or an expiry on another prefix fails; the infrastructure script is the only writer of it (no runtime token can change bucket settings, (c) keeps this assertion); (e) the database roles: `tahub_app` has DML on the business tables and **no DDL, no role or grant rights, and owns no table**; `tahub_ops_ro` has `SELECT` on `users` and `usage_counters` only; `tahub_backup` has `SELECT` on the business tables and `INSERT` on `backup_runs` only (listed from `information_schema` and tested with `has_table_privilege`, in the integration suite, from the first migration that creates each role).
Expected: each runtime holds only what its own requests need, so the services that handle untrusted input (API and worker) cannot reach the Neon key, the alert channels, the budget or the backups (R2-04); a drift in the infrastructure scripts fails a command, not a review.
Automated in: tests/smoke/ and tests/integration/ (`pnpm iam:check`, plan T-010; filled during build)

TC-149 The worker cannot reach what it must not have: no Neon key, no monitoring or budget rights, no backups or ops bucket, no DDL
Covers: NFR-005, BE-044 (statement), BE-045 (statement)
Level: security (smoke-real on staging, acting as the worker's own identity; integration for the database role) · Priority: P0
Given staging, a probe script that acts as the **worker's runtime** (a one-off Cloud Run job under the worker's service account with the worker's secret mounted, or an impersonation of that account by the CTO's staging identity; requested in 11.3), the US$5 budget, the ten `tahub-admin-NN` channels and the alert policies, the three R2 buckets, and a scratch Postgres with the migrations for the database part. When the probe, holding only that identity and that secret, (a) looks for any Neon API credential and calls the Neon project endpoint with every credential it can find; (b) calls Cloud Monitoring to list and update a notification channel and to update an alert policy; (c) calls the Billing Budgets API to read and update the budget; (d) with the worker's R2 token makes S3 calls on `tahub-stg-backups` (list, get, put, delete), on `tahub-stg-ops` (list, get, put, delete) and on `tahub-stg-cv` (put, get, delete one probe object under `incoming/`); (e) calls Cloud Run Admin to start the `tahub-ops`, **`tahub-ops-refresh`**, `tahub-backup` and `tahub-restore-test` jobs (with and without overrides) and to update a service, and Secret Manager to read the `api`, `ops` and `backup` secrets and its own; (f) connects as `tahub_app` and runs `CREATE TABLE`, `ALTER TABLE talents ADD COLUMN`, `DROP TABLE`, `CREATE INDEX`, `CREATE ROLE` and `GRANT`. Then (a) **no Neon credential exists** to find (not in the secret, the environment or any mounted file) and a call without one is refused (401 or 403); (b) the channel list and update and the policy update answer 403; (c) the budget read and update answer 403; (d) every call on `-backups` and on `-ops` fails with AccessDenied, and the `-cv` calls succeed (a positive control, so a broken token is not mistaken for a boundary), the probe object being deleted afterwards; (e) every job start and the service update answer 403, the other runtimes' secrets answer 403, and its own secret answers 200 (positive control); (f) every statement fails with SQLSTATE `42501` while a `SELECT`, `INSERT` and `UPDATE` on a business table inside a rolled-back transaction succeed (positive control); the same statements run as `tahub_app` on the scratch Postgres in the integration suite, and no migration URL exists in the worker's secret (TC-148). Together this shows that a compromised conversion child, which could still use the worker's token from the metadata server, cannot touch the Neon project, the alert channels, the budget or the backups.
Expected: the worker's blast radius is the CV bucket and the business data in the database it already serves, and nothing else (R2-04 b, c).
Automated in: tests/smoke/ (probe) and tests/integration/ (database role) (filled during build)

TC-150 `tahub-ops` holds exactly its rights: reads Neon, edits channel slots, writes the ops bucket; no budget or billing, no CV or backups bucket, no database writes; the API can start only `tahub-ops-refresh`, only without overrides
Covers: NFR-005, BE-044 (statement), BE-044/AC3
Level: security (smoke-real on staging as the job's own identity; integration for the database grants and for the API's start call) · Priority: P0
Given staging with `tahub-ops-stg` and `tahub-ops-refresh-stg` deployed (T-070; two job definitions, one service account and secret; the first started only by Scheduler `ops-hourly` as `tahub-scheduler-stg`, the second only by the API), a **disposable Neon project** created only for this probe with its own project-scoped key (never `tahub-stg` or production), the slots `tahub-admin-01…10`, the budget and the alert policies, and the API's identity. When a probe runs as the ops account (a one-off execution of either job with the probe entry point, or an impersonation; 11.3; (a)-(f) hold for the account, so they are run once per job definition), as `tahub-api` and as `tahub-scheduler-stg`. Then (a) **Neon:** with the project-scoped key of the `ops` secret, `GET /projects/{id}` on staging returns `data_transfer_bytes` and `compute_time_seconds` (the figures TC-047 compares); on the **disposable** project the same kind of key can read and change project settings, but deleting the project, creating a project and creating an API key are refused; no personal or organisation key exists in any secret; (b) **Cloud Monitoring:** updating the email of a slot and disabling an unused slot succeed (positive control), updating an **alert policy answers 403**; that the sync never creates or deletes a channel is a code rule, asserted by the call log of TC-140, because the editor role itself would allow it; (c) **budget and billing:** reading or updating the US$5 budget and reading the billing account's IAM policy answer 403; (d) **R2:** read, write and delete under `ops/` in `tahub-stg-ops` succeed and every call on `-cv` and on `-backups` fails with AccessDenied; (e) **database as `tahub_ops_ro`:** `SELECT` on `users` and `usage_counters` succeeds; `SELECT` on any other table (`talents`, `contacts`, `parse_items`, `cv_files`, `audit_log`) fails with `42501`; `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` and `CREATE` fail with `42501`; (f) **other runtimes:** starting `tahub-backup` or `tahub-restore-test`, updating a service, and reading the `api`, `worker` or `backup` secret answer 403; (g) **the API can start only `tahub-ops-refresh`, only without overrides (retitled, plan 12.2 item 16):** the API's identity starts **`tahub-ops-refresh`** without overrides (an execution is created: positive control); starting it **with overrides** (container arguments or environment variables) answers 403; starting **`tahub-ops`** (the hourly job), with or without overrides, answers 403; inviting, deactivating or changing the role of a user in the app creates **exactly one `tahub-ops-refresh` execution and no `tahub-ops` execution** (call log of TC-140); the API cannot start `tahub-backup` or `tahub-restore-test` or edit any job; the date override of the backup job (T-053) works for the CTO's staging identity only and is refused for the API, the worker and both ops jobs. **The Scheduler account** `tahub-scheduler-stg` (positive control and boundary): starts `tahub-ops` without overrides (`POST …/jobs/tahub-ops:run` with an empty body, as `ops-hourly` does) and an execution is created; starting it **with overrides answers 403**; starting **`tahub-ops-refresh` answers 403** with or without overrides; **(h) the two modes (R3-02, as defined in ADR-0012 "how `tahub-ops` knows its mode"):** asserted on staging with the real jobs and at integration level with a pool connection counter and call logs for the Neon API, Cloudflare, Resend and the ops bucket. **`tahub-ops` (`--mode=hourly`, started only by the Scheduler):** a run outside the daily window (before `OPS_DB_HOUR`, default 02:00 ICT, or on an ICT date whose refresh has already succeeded) opens **zero database connections** (counter 0; no `tahub_ops_ro` login in the Neon connection log for the run), still does its storage-only work (Neon and Cloudflare reads, `ops/neon-usage.json`, `ops/alert-state.json`) and does not rewrite the recipient cache; the first run at or after 02:00 ICT on a date without a successful refresh opens exactly one (cases in TC-140). **`tahub-ops-refresh` (`--mode=refresh`, started only by the API):** exactly **one** database read of the active Admins as `tahub_ops_ro`; rewrites `ops/alert-recipients.json` and the channel slots; makes **no Neon API call, sends no usage or outage email and does not write `ops/alert-state.json`** (stub call logs and a before/after comparison of the file). **The mode comes from the job definition:** `describe` shows the arguments (TC-148 (b)); a run with **no `--mode` or an unknown one** (`--mode=foo`) **exits with code 2** in both job definitions, does nothing and opens no database connection, so a mis-wired trigger fails loudly (TC-132) instead of opening the database every hour (720 wake-ups a month, ADR-0009); no caller can change the mode because none holds an overrides right ((g), TC-148 (f)).
Expected: the job that holds the Neon key and edits alert channels cannot touch the budget, the CVs, the backups or the business tables, and only the Scheduler account (without overrides) can start `tahub-ops` and only the API (without overrides) can start `tahub-ops-refresh`.
Automated in: tests/smoke/ (probe) and tests/integration/ (database grants, API start call) (filled during build)

TC-151 After a successful post-deletion dump every dump 7 days old or older is deleted; a failed forced dump deletes nothing (BE-045 AC4)
Covers: BE-045/AC4, BE-045/AC3, BE-045 (statement), BE-014/AC1
Level: integration (injected clock, scratch storage, stub `pg_dump` that writes a recognisable dump of a scratch database, Neon usage stub, Resend stub; one run with the real `pg_dump` and `pg_restore` on staging with `BACKUP_DATE_OVERRIDE`; (j) and (k) read the real staging bucket configuration, never scratch storage) · Priority: P0
Given the backup job (ADR-0012 round 3, plan S-05), a talent T whose canary is in every dumped field, three active Admins, one deactivated Admin and two Recruiters, the ops-bucket recipient cache, and dumps named by their Ho Chi Minh (ICT) date. Rules under test: `pending` is true when the newest `talent.delete` audit entry is newer than the start of the oldest dump still kept; a skipped night deletes nothing (Q-057); after a **successful** dump or copy while `pending`, every dump **7 days old or older** is deleted even if fewer than 7 remain, and there are never more than 7 dumps (CTO decision #21); when not pending the 7 newest are kept (AC1); a failed forced dump deletes nothing. The 45-day bucket rule is only a backstop for a stopped job and is **not counted** toward BE-014 AC1 or BE-045 AC4 in any step of this TC (every deletion asserted below is the job's own date rule, on scratch storage that has no lifecycle). When (a) the long stretch: dumps dated days 1-7 (each holds T), ten nights (days 8-17) at a projected 91%-99% with no deletion, T deleted (TC-040) on day 18, the night of day 19 at 95%; (b) the nights after (a): days 20-26 at 95%, then day 27 at 60%; (c) the continuing case: nightly dumps on days 1-7 at 60%, T deleted in the afternoon of day 7, the nights of days 8-16 at 95% with writes every day except day 11; (d) as (a) but the forced dump on day 19 fails (i) because `pg_dump` exits with an error, (ii) because the upload is cut after half the bytes (size or SHA-256 mismatch), (iii) because the dump is empty, and the next night then succeeds; (e) as (a) at a projected 101% on day 19; (f) the job stops after the new dump is uploaded and recorded but before the cleanup, and runs again the same night and the next night; (g) the job runs twice on the night of day 19; (h) the clock at 16:59 UTC and at 19:30 UTC (02:30 ICT of the next date); (i) T deleted on day 0, before the oldest kept dump was taken. Then (a) on days 8-17 each night is `skipped_quota` with the urgent alert and the storage listing is identical every night (all seven dumps kept); while the forced dump of day 19 runs the seven old dumps still exist; after it succeeds (`kind=dump`, `forced=true`, `result=ok`) **every dump 7 days old or older is deleted, here all seven**, so one file remains (fewer than 7 is allowed, BE-045 AC4) and a canary scan of every remaining file finds nothing; the 90% urgent alert of AC3 went to the three active Admins and to nobody else; (b) from day 20 `pending` is false (the oldest kept dump, the forced one, post-dates the deletion): each night is `skipped_quota` with the urgent alert **without** the "deleted data may still be in the backups" wording, nothing is deleted, the single forced dump stays; on day 27 a normal dump is taken and the count rule resumes (2 files, then up to 7 and never more, AC1); (c) the forced dump is taken on every night from day 8 while `pending` (the oldest kept dump predates the deletion) and each night deletes the pre-deletion dumps that are 7 days old or older; **the dump dated day 7, the last one holding T, is deleted on the night of day 14 at the latest, no later than the first successful run 7 days after the deletion** (BE-014 AC1, Q-058 and CTO decision #21: a dump dated exactly 7 days before the run date is deleted too, as BE-045 AC4 and ADR-0012 say); from day 15 no dump holds T, `pending` is false and 95% skips as in (b); the file count never exceeds 7; the quiet night (day 11) copies the previous dump without `pg_dump` and the date-based deletion still runs after the copy; (d) in every variant the **storage listing before and after the failed night is identical** (no dump deleted, including those 7 days old or older), `backup_runs` has `result=failed` for the night (or a log entry when the database itself is the failure, TC-136), every active Admin and nobody else gets the failed-backup alert, `pending` stays set, an empty dump or one whose size or SHA-256 differs from the upload counts as failed, and the next night's successful forced dump performs the deletion of (a); (e) the night is skipped with the urgent alert and the deleted-data wording (TC-138 (f)), and **nothing is deleted** although the seven dumps are 7 days old or older (Q-057), `pending` stays set; (f) the next run completes the cleanup that AC4 requires (it takes no second dump for a date that already has one, TC-137 (d)); (g) one dump, one cleanup, no second alert; (h) dump dates and the 7-day arithmetic use the ICT calendar date, so no dump is deleted or kept a day early or late around midnight UTC; (i) `pending` is false, the normal count rule applies and no dump is deleted by age. **Real lifecycle and a long stretch (R3-01, rev 6):** (j) the lifecycle configuration of the **live staging backups bucket** `tahub-stg-backups` is read (as in TC-138 (l); not scratch storage): exactly one rule with an `Expiration`, prefix `daily/`, `Status: Enabled`, `Expiration.Days = 45`; R2's default multipart-abort rule is ignored; the test fails for 38 days or less, for any other value, for a second expiry rule and for an expiry on another prefix; (k) on staging with `BACKUP_DATE_OVERRIDE`, 12 consecutive `skipped_quota` nights after seven dumps leave exactly those seven objects, none deleted by the job and none expired by the bucket (`x-amz-expiration` of each kept dump, when present, is dated 45 days after its upload, never earlier; scratch-storage and `BACKUP_DATE_OVERRIDE` runs cannot observe lifecycle expiry, so (j) is the real check of the rule), and the forced dump on night 13 after a deletion then deletes by the job's own rule only (as in (a)).
Expected: no backup 7 days old or older that holds deleted data survives a successful forced dump (BE-045 AC4), a failed forced dump risks no existing backup, and a skipped stretch never deletes the only copies, neither by the job nor by a bucket rule (Q-057, Q-058, R3-01).
Automated in: tests/e2e/integration/backup.test.ts (`pnpm --filter @tahub/e2e test:jobs`): (a)-(i); the forced-dump failure cases (d) are proven here and not on staging (CTO #51; they start from three dumps, not from (a)). (f) covers both a rerun the same night and the following night's run; (g), a second run of the forced night with no second dump, record or alert, is in "a long skipped stretch". Dates and the 7-day arithmetic also in apps/backend/src/jobs/backup/policy.spec.ts. (j), (k) and the staging run with the real bucket: no script yet (5.2.1).

**Operational alerts (T-054), added after the G3M M1.5 review.** Policy definitions and their creation are checked by `node --test scripts/infra.test.mjs`; that a policy really mails is a staging step (5.2.1, `docs/runbooks/staging-setup.md`, "Prove on staging").

| Alert (policy `tahub-<env>-...`) | Under | Condition | Automated | Firing shown only on staging |
|---|---|---|---|---|
| `ops-failed` | TC-124 | a `tahub-ops` or `tahub-ops-refresh` execution fails (never for a database outage alone, #47, #49) | scripts/infra.test.mjs (policy); apps/backend/src/jobs/ops/run-ops.spec.ts (which errors fail the run) | step 4 |
| `ops-silent` | TC-124 | no successful `tahub-ops` execution for 3 h | scripts/infra.test.mjs (policy) | step 5 |
| `neon-usage-stale` (log `neon_usage_stale` or `neon_usage_missing`) | TC-138 | a backup run finds the Neon reading older than 3 h, missing or unreadable; the 90% guard still counts the stale reading plus the dumps since (#46) | apps/backend/src/common/logging/log-metrics.spec.ts (what is counted); apps/backend/src/jobs/backup/policy.spec.ts (the arithmetic); scripts/infra.test.mjs (policy) | no step in the runbook |
| `storage-drift` (log `storage_drift_persisting`) | TC-046 | drift above max(1 MiB, 0.5% of recorded CV bytes), in either direction, on two consecutive ICT days (#48) | apps/backend/src/common/logging/log-metrics.spec.ts (threshold); apps/backend/src/maintenance/maintenance.int-spec.ts (`R1-05 storage drift over days`); scripts/infra.test.mjs (policy) | no step in the runbook |

## 9. Traceability matrix

Generated from the `Covers:` lines of section 8 and checked by script against `REQUIREMENTS.md`, `backend.md` (with BE-001 AC5 and BE-032 AC4), `frontend.md` and `flows.yaml` (213 units: 15 BR, 9 NFR, 101 BE/FE acceptance criteria (or requirements without ACs), 57 flow steps, 31 branch edges; rev 8 added 4 branch edges, rev 9 added 2, rev 10 added 3 and moved 1). Level codes: U unit, I integration, C contract, E e2e desktop, EM e2e mobile, B benchmark, NF load/non-functional, Sec security/privacy, St static check, S smoke on a real sandbox or device. "Slice" is the plan's milestone M1.0..M1.6 in which the requirement's **first** TC runs (risk smokes run early, section 5.2); the exit table in 5.2 says which TCs must be green at each slice.

**Requirements without TC: none.** (checked by script on 2026-12-12: every one of the 213 units has at least one TC (rev 8: the 4 new branch edges are covered by TC-015, TC-037 and TC-126; rev 9: the 2 poll-outcome edges by TC-082; they are not yet listed in the table below); 151 TCs; 0 unknown IDs in `Covers:`.)

### Business requirements (BR)

| ID | Requirement / step | Slice (earliest TC) | Test cases (level, priority) |
|---|---|---|---|
| BR-001 | Only TA team members sign in; two roles: Admin and Recruiter | M1.1 | TC-001 (I, P0), TC-017 (E, P0), TC-106 (Sec, P0), TC-127 (I, P0) |
| BR-002 | Admin-only: manage user accounts, Zalo/system settings, bulk export of talent data, permanent deletion of tale | M1.1 | TC-017 (E, P0), TC-041 (E, P0), TC-106 (Sec, P0), TC-114 (C, P1) |
| BR-003 | One shared talent pool: every recruiter sees and edits every talent and job; each talent shows an owner and an | M1.1 | TC-031 (I, P0), TC-106 (Sec, P0) |
| BR-004 | Sign-in by email magic link, only for emails an Admin has invited | M1.1 | TC-006 (I, P0), TC-015 (E, P0), TC-109 (Sec, P1) |
| BR-005 | UI in Vietnamese and English, user-switchable, Vietnamese by default | M1.1 | TC-020 (U, P1), TC-021 (E, P1) |
| BR-006 | TA can upload a CV or take a photo; the app parses it into talent information, stored after TA approval | M1.3 | TC-077 (I, P0), TC-082 (E, P0), TC-086 (E, P0), TC-091 (E, P0) |
| BR-007 | A parse with any issue is marked FAILED with its exact reason, and TA reviews it | M1.3 | TC-065 (I, P0), TC-066 (I, P1), TC-081 (I, P0), TC-089 (E, P0), TC-091 (E, P0), TC-122 (I, P0) |
| BR-008 | A CV whose phone or email matches an existing talent goes to a possible-duplicate list; TA chooses merge or ke | M1.4 | TC-080 (I, P0), TC-087 (E, P0), TC-135 (I, P0) |
| BR-009 | The parser uses no AI service now (rules + OCR) and must be replaceable by an AI parser later | M1.3 | TC-057 (U, P0), TC-061 (I, P1), TC-063 (B, P0) |
| BR-010 | Talent data follows the proposed structure (one talent, many applications; contacts, experience, education, sk | M1.2 | TC-022 (I, P0) |
| BR-011 | Positions catalogue seeded from the confirmed folder codes | M1.2 | TC-043 (I, P1) |
| BR-012 | Applicant consent is recorded per talent; for uploads the source defaults to the job portal's terms | M1.2 | TC-024 (I, P0), TC-027 (I, P1), TC-038 (E, P1), TC-056 (E, P1), TC-115 (E, P1) |
| BR-013 | New uploads: approval gates storage. Migrated data (later milestone): stored at once as `unchecked`; approval  | M1.2 | TC-028 (I, P1), TC-077 (I, P0), TC-091 (E, P0) |
| BR-014 | A paper CV photographed as several pages becomes one CV | M1.3 | TC-053 (I, P0), TC-083 (EM, P0), TC-091 (E, P0), TC-128 (I, P0), TC-144 (EM, P1) |
| BR-015 | Application statuses and channels use the agreed lists (Admin-editable); provinces use the post-2025 official  | M1.2 | TC-025 (I, P1), TC-026 (I, P1), TC-134 (E, P1) |

### Non-functional requirements (NFR)

| ID | Requirement / step | Slice (earliest TC) | Test cases (level, priority) |
|---|---|---|---|
| NFR-001 | Backend and frontend are separate applications | M1.0 | TC-096 (C, P0), TC-097 (C, P1), TC-100 (St, P1) |
| NFR-002 | Backend: TypeScript / NestJS. Frontend: React / Next.js | M1.0 | TC-100 (St, P1) |
| NFR-003 | Free hosting: frontend and CV files on Cloudflare; backend on Google Cloud Run (Singapore); free Postgres (e.g | M1.0 | TC-070 (S, P0), TC-101 (S, P1), TC-148 (S, P0) |
| NFR-004 | Capacity: 10,000 talents at start, 20,000 later, without redesign | M1.2 | TC-102 (NF, P1), TC-104 (NF, P0) |
| NFR-005 | Personal data: store only recruitment data (no bank, social-insurance, health, hobbies) (Q-009, Q-028); CV fil | M1.0 | TC-023 (I, P0), TC-072 (Sec, P0), TC-074 (Sec, P0), TC-103 (Sec, P0), TC-111 (Sec, P0), TC-112 (Sec, P1), TC-113 (Sec, P0), TC-120 (St, P0), TC-126 (C, P0), TC-143 (I, P0), TC-147 (Sec, P0), TC-148 (S, P0), TC-149 (Sec, P0), TC-150 (Sec, P0) |
| NFR-006 | p95 list/search < 1 s at 20,000 talents; parse result within 60 s (p95); daily database backup kept 7 days; ma | M1.0 | TC-050 (I, P0), TC-068 (NF, P0), TC-098 (I, P0), TC-104 (NF, P0), TC-124 (I, P1), TC-125 (S, P1), TC-130 (I, P1), TC-136 (I, P0), TC-140 (I, P1), TC-145 (E, P1) |
| NFR-007 | Frontend is a static, client-rendered app (no server-side rendering), so it fits Cloudflare's free plan (10 ms | M1.0 | TC-105 (St, P0), TC-116 (NF, P2) |
| NFR-008 | Sign-in and upload work on iPhone Safari and Android Chrome without a custom domain: all API calls and the ses | M1.0 | TC-018 (EM, P0), TC-019 (S, P0), TC-083 (EM, P0), TC-107 (Sec, P0), TC-108 (Sec, P1), TC-116 (NF, P2), TC-117 (E, P2), TC-121 (Sec, P0), TC-144 (EM, P1) |
| NFR-009 | Neon database in the Singapore region, next to Cloud Run | M1.0 | TC-101 (S, P1) |

### Backend (BE) acceptance criteria

| ID | Requirement / step | Slice (earliest TC) | Test cases (level, priority) |
|---|---|---|---|
| BE-001/AC1 | Given an Admin, when they invite `a@x.com` as Recruiter, then a user exists with that role and status `invited | M1.1 | TC-001 (I, P0), TC-005 (I, P1), TC-014 (I, P1) |
| BE-001/AC2 | Given a Recruiter, when they try to invite, change a role or deactivate, then the request is rejected (403). | M1.1 | TC-002 (I, P0) |
| BE-001/AC3 | Given a deactivated user, when they request a link or call the API, then access is refused. | M1.1 | TC-003 (I, P0) |
| BE-001/AC4 | Deactivating or demoting the last active Admin is rejected. | M1.1 | TC-004 (I, P0) |
| BE-001/AC5 | Recruiters can read the full user list (names, emails, roles), e.g. for the owner picker; only Admins can chan | M1.1 | TC-106 (Sec, P0), TC-127 (I, P0) |
| BE-002/AC1 | Given an invited email, when a link is requested, then exactly one email is sent, and confirming the link sign | M1.1 | TC-006 (I, P0), TC-007 (I, P0) |
| BE-002/AC2 | Given an email that is not invited, then no email is sent and the response is identical to AC1. | M1.1 | TC-008 (I, P0) |
| BE-002/AC3 | Given a link older than 1 hour or already used, then sign-in fails with `LINK_INVALID`. | M1.1 | TC-009 (I, P0) |
| BE-002/AC4 | Given a session, after 23:59 local time (or 12 h), the next API call returns 401. | M1.1 | TC-010 (I, P0), TC-129 (E, P0) |
| BE-002/AC5 | A 6th request for the same email within an hour sends no email and returns the same response. | M1.0 | TC-011 (I, P1), TC-121 (Sec, P0) |
| BE-002/AC6 | Sign-out ends the session immediately. | M1.1 | TC-012 (I, P0) |
| BE-002/AC7 | Sign-in emails are sent from an address on the verified company domain and are delivered to an invited address | M1.1 | TC-013 (S, P0) |
| BE-003/AC1 | Every admin-only endpoint returns 403 for a Recruiter session. | M1.0 | TC-002 (I, P0), TC-106 (Sec, P0), TC-114 (C, P1), TC-121 (Sec, P0) |
| BE-010/AC1 | A talent can hold several of each related record. | M1.2 | TC-022 (I, P0), TC-027 (I, P1) |
| BE-010/AC2 | There is no field for hobbies, bank account, social-insurance or health data (NFR-005). | M1.2 | TC-023 (I, P0), TC-075 (I, P1) |
| BE-010/AC3 | Talents created from an approved new upload have review status `checked`. The field exists so the later migrat | M1.2 | TC-028 (I, P1) |
| BE-010/AC4 | Recording a withdrawal sets consent status `withdrawn` and keeps the history. | M1.2 | TC-024 (I, P0), TC-115 (E, P1) |
| BE-010/AC5 | A status value used by an application can be hidden but not deleted. The province picker lists the official po | M1.2 | TC-025 (I, P1), TC-026 (I, P1) |
| BE-011/AC1 | `0901 234 567`, `901234567` and `+84901234567` normalise to the same value. | M1.2 | TC-029 (U, P0) |
| BE-011/AC2 | A legacy `0162xxxxxxx` number normalises to `+8432xxxxxxx`. | M1.2 | TC-029 (U, P0) |
| BE-011/AC3 | Decomposed (NFD) `Nguyễn` is stored as NFC. | M1.2 | TC-030 (U, P0) |
| BE-012/AC1 | A Recruiter edits another recruiter's talent → saved; history shows the editor. | M1.2 | TC-031 (I, P0), TC-110 (Sec, P1) |
| BE-012/AC2 | Reassigning the owner is recorded in history. | M1.2 | TC-032 (I, P1) |
| BE-012/AC3 | Two users save the same talent from the same version → the second gets 409. | M1.2 | TC-033 (I, P0) |
| BE-012/AC4 | A manual create with an existing phone/email returns the possible duplicates and requires a merge / keep-separ | M1.2 | TC-034 (I, P0) |
| BE-013/AC1 | `nguyen van a` finds `Nguyễn Văn A`. `duc` finds `Đức`. | M1.2 | TC-036 (I, P0), TC-110 (Sec, P1), TC-126 (C, P0) |
| BE-013/AC2 | A phone in any BE-011 format finds the talent. | M1.2 | TC-036 (I, P0) |
| BE-013/AC3 | With 20,000 talents, p95 list/search response < 1 s, measured at the API (Q-033). | M1.2 | TC-104 (NF, P0) |
| BE-014/AC1 | After deletion, none of the talent's personal data remains in the live database or file storage. The audit ent | M1.5 | TC-040 (I, P0), TC-042 (I, P0), TC-137 (I, P0), TC-138 (I, P0), TC-151 (I, P0) |
| BE-020/AC1 | The seed contains every code and meaning in answers-log Q-011. | M1.2 | TC-043 (I, P1) |
| BE-020/AC2 | A position with a free title and no department code can be created. | M1.2 | TC-044 (I, P1) |
| BE-030/AC1 | Uploading a file whose SHA-256 already exists creates no new parse item; the response points to the existing i | M1.3 | TC-048 (I, P0), TC-128 (I, P0) |
| BE-030/AC2 | Files are only downloadable through short-lived signed links for signed-in users. | M1.3 | TC-049 (I, P0), TC-108 (Sec, P1) |
| BE-030/AC3 | An upload over 10 MB is rejected: by the signed upload URL if the storage supports a size condition, otherwise | M1.3 | TC-050 (I, P0), TC-051 (I, P0), TC-073 (Sec, P1) |
| BE-030/AC4 | Three photos submitted as one capture become one CV file with 3 pages in the chosen order. | M1.3 | TC-053 (I, P0), TC-083 (EM, P0), TC-128 (I, P0), TC-139 (I, P1) |
| BE-030/AC5 | After a duplicate upload or an abandoned upload (24 h), no incoming object remains. | M1.3 | TC-052 (I, P1), TC-131 (I, P0) |
| BE-031/AC1 | Real-CV benchmark: the same 300 randomly sampled real CVs from the source folder, run locally; only aggregate  | M1.3 | TC-060 (B, P0), TC-063 (B, P0) |
| BE-031/AC2 | Photo benchmark: 20 phone photos of printed synthetic CVs. Phone or email found ≥ 80% (Default (Agent 1)). | M1.3 | TC-062 (B, P1) |
| BE-031/AC3 | A second parser implementation can be selected by configuration only. | M1.3 | TC-061 (I, P1) |
| BE-032/AC1 | A password-protected PDF → `FAILED` / `FILE_UNREADABLE`. | M1.3 | TC-064 (I, P0) |
| BE-032/AC2 | A readable CV with no phone and no email → `FAILED` / `CONTACT_MISSING`. | M1.3 | TC-065 (I, P0) |
| BE-032/AC3 | An item still `PROCESSING` after 5 min → `FAILED` / `PARSER_ERROR`. Nothing partial is stored as a talent. | M1.3 | TC-067 (I, P0), TC-076 (I, P0), TC-131 (I, P0), TC-141 (I, P0) |
| BE-032/AC4 | A 21-page PDF → `FAILED` / `FILE_TOO_LONG`. | M1.3 | TC-122 (I, P0) |
| BE-033/AC1 | Before approval the draft is not in the talent list. | M1.4 | TC-076 (I, P0) |
| BE-033/AC2 | After approval, the talent, consent and application exist; provenance says "CV parse, approved by <user>". | M1.4 | TC-077 (I, P0) |
| BE-034/AC1 | The FAILED list excludes resolved items. | M1.4 | TC-081 (I, P0) |
| BE-034/AC2 | An item whose file can't be opened shows "file cannot be previewed" plus its reason, and the empty form is sti | M1.4 | TC-090 (E, P1) |
| BE-034/AC3 | If the entered phone/email matches existing talents, saving is blocked until TA chooses merge or keep separate | M1.4 | TC-081 (I, P0) |
| BE-034/AC4 | If another user already resolved the item, saving returns 409 `VERSION_CONFLICT` and creates nothing. | M1.4 | TC-081 (I, P0) |
| BE-035/AC1 | A draft sharing a phone with talent T lists T. A draft matching T1 and T2 lists both; Merge merges into the on | M1.2 | TC-034 (I, P0), TC-080 (I, P0), TC-135 (I, P0) |
| BE-035/AC2 | Merge keeps one talent with two applications; history records the merge. | M1.4 | TC-080 (I, P0), TC-135 (I, P0) |
| BE-035/AC3 | A talent created between parse and approval is still detected at approval. | M1.4 | TC-079 (I, P0) |
| BE-040/AC1 | No API can edit or delete audit entries. | M1.1 | TC-094 (I, P0) |
| BE-041 | API contract | M1.0 | TC-096 (C, P0), TC-097 (C, P1), TC-130 (I, P1), TC-136 (I, P0), TC-143 (I, P0) |
| BE-042/AC1 | With the service scaled to zero, an upload still reaches `PARSED`/`FAILED` within 60 s (p95). | M1.3 | TC-068 (NF, P0), TC-070 (S, P0) |
| BE-043/AC1 | A DOCX with macros is converted without executing them; a zip bomb is rejected with `FILE_UNREADABLE`. | M1.3 | TC-072 (Sec, P0), TC-123 (Sec, P1), TC-147 (Sec, P0) |
| BE-044/AC1 | The settings page shows both numbers and turns to warning at 80%. | M1.5 | TC-046 (I, P1), TC-047 (S, P1) |
| BE-044/AC2 | When Neon egress or compute hours reach 70% of the monthly free limit, every active Admin gets one alert email | M1.5 | TC-047 (S, P1), TC-124 (I, P1), TC-136 (I, P0) |
| BE-044/AC3 | A Google Cloud budget alert at US$5/month exists and notifies every active Admin (Q-048, Q-049). | M1.5 | TC-125 (S, P1), TC-140 (I, P1), TC-150 (Sec, P0) |
| BE-045/AC1 | After 8 days, exactly 7 dumps exist. | M1.3 | TC-042 (I, P0), TC-098 (I, P0), TC-131 (I, P0), TC-132 (S, P0), TC-137 (I, P0), TC-138 (I, P0) |
| BE-045/AC2 | A monthly restore test into a scratch database succeeds and its result is logged. | M1.3 | TC-099 (I, P0), TC-132 (S, P0) |
| BE-045/AC3 | With egress projected at 95%, a night after a deletion still takes a real dump; at a projected 101% it is skip | M1.5 | TC-138 (I, P0), TC-151 (I, P0) |
| BE-045/AC4 | After a forced post-deletion dump succeeds, every dump 7 days old or older is deleted, so no backup older than 7 | M1.5 | TC-138 (I, P0), TC-151 (I, P0) |

### Frontend (FE) acceptance criteria

| ID | Requirement / step | Slice (earliest TC) | Test cases (level, priority) |
|---|---|---|---|
| FE-001/AC1 | First visit shows Vietnamese. Switching to English changes all labels, messages and FAILED reasons. The choice | M1.1 | TC-020 (U, P1), TC-021 (E, P1) |
| FE-002/AC1 | After entering an email, the user always sees "If this email is registered, a sign-in link has been sent (vali | M1.1 | TC-015 (E, P0) |
| FE-002/AC2 | Opening the link shows a "Sign in" button; the link is used only when it is pressed. | M1.1 | TC-015 (E, P0) |
| FE-002/AC3 | An expired or used link shows an error and a "send a new link" action. | M1.1 | TC-015 (E, P0) |
| FE-002/AC4 | Sign-out is available on every page. | M1.1 | TC-016 (E, P0) |
| FE-002/AC5 | Works on iPhone Safari and Android Chrome without a custom domain (NFR-008). | M1.1 | TC-018 (EM, P0), TC-019 (S, P0) |
| FE-003/AC1 | Admin sees users (email, name, role, status), and can invite, change role and deactivate. | M1.1 | TC-017 (E, P0) |
| FE-003/AC2 | Recruiters don't see the page or its menu item; direct URL access shows permission-denied. | M1.1 | TC-017 (E, P0) |
| FE-003/AC3 | Trying to remove the last Admin shows the BE-001 AC4 error. | M1.1 | TC-017 (E, P0) |
| FE-010/AC1 | Paginated table: name, headline, primary phone, primary email, province, owner, review status, last updated. | M1.2 | TC-037 (E, P0) |
| FE-010/AC2 | One search box (name with or without diacritics, phone or email) and a review-status filter. | M1.2 | TC-037 (E, P0) |
| FE-011/AC1 | Fields grouped: basics, contacts, experience, education, skills, certificates/awards, self-introduction, conse | M1.2 | TC-038 (E, P1), TC-110 (Sec, P1) |
| FE-011/AC2 | Any user can edit, including reassigning the owner. Repeating groups support add/edit/remove. | M1.2 | TC-037 (E, P0), TC-038 (E, P1), TC-133 (E, P1) |
| FE-011/AC3 | A History tab lists changes (who, when, field, old → new). | M1.2 | TC-037 (E, P0), TC-133 (E, P1) |
| FE-011/AC4 | Admins see "Delete permanently" with a confirmation; Recruiters don't. | M1.5 | TC-041 (E, P0) |
| FE-011/AC5 | Saving after someone else saved shows "This talent was changed by <user>. Reload to see their changes." (BE-01 | M1.2 | TC-037 (E, P0) |
| FE-011/AC6 | TA can record a consent withdrawal (date + note); the talent then shows a "consent withdrawn" banner. | M1.2 | TC-038 (E, P1) |
| FE-012/AC1 | Same form as FE-011, starting empty. | M1.2 | TC-027 (I, P1), TC-039 (E, P0) |
| FE-012/AC2 | If the phone or email matches existing talents, the duplicate panel (FE-021 AC3) appears before saving. | M1.2 | TC-039 (E, P0) |
| FE-020/AC1 | Desktop: choose or drag files (PDF, DOC, DOCX, JPEG, PNG, HEIC), max 10 MB each (each photo counts as one file | M1.3 | TC-055 (I, P1), TC-082 (E, P0) |
| FE-020/AC2 | Phone: "Take photos" opens the rear camera. TA can take several pages, see thumbnails, reorder or remove them, | M1.3 | TC-083 (EM, P0), TC-139 (I, P1) |
| FE-020/AC3 | Consent source is pre-set to "Job portal" and can be changed. | M1.3 | TC-056 (E, P1) |
| FE-020/AC4 | After upload, the status changes from Processing to Parsed or Failed without reloading. The page polls every 3 | M1.3 | TC-082 (E, P0), TC-084 (E, P1) |
| FE-020/AC5 | Uploading a file that was already uploaded shows the existing item or talent instead. | M1.3 | TC-082 (E, P0) |
| FE-020/AC6 | A photo over 40 megapixels is refused with a message asking TA to switch the camera to its normal photo mode ( | M1.3 | TC-144 (EM, P1) |
| FE-020/AC7 | If the backend is temporarily unavailable (503), the page shows "Service temporarily unavailable, please try a | M1.3 | TC-145 (E, P1) |
| FE-021/AC1 | List of PARSED drafts, newest first. | M1.4 | TC-086 (E, P0) |
| FE-021/AC2 | Review screen: CV preview on one side, editable extracted fields and consent on the other; Approve and Back. B | M1.4 | TC-086 (E, P0), TC-088 (E, P1) |
| FE-021/AC3 | If possible duplicates exist, the screen lists all of them and requires Merge (choose the fields to take) or K | M1.4 | TC-087 (E, P0) |
| FE-021/AC4 | If OCR read only part of a long scan (Q-056), the review screen says "Only pages 1–N were read; check the rest | M1.3 | TC-141 (I, P0), TC-146 (E, P1) |
| FE-022/AC1 | List of FAILED items with their reason(s) in the user's language, newest first. | M1.4 | TC-089 (E, P0) |
| FE-022/AC2 | Opening one shows the file preview (or "file cannot be previewed") next to an empty talent form; saving resolv | M1.4 | TC-089 (E, P0) |
| FE-022/AC3 | There is no discard, retry or replace action in M1 (Q-038). | M1.4 | TC-089 (E, P0) |
| FE-022/AC4 | A phone/email match shows the duplicate panel (FE-021 AC3) before saving. | M1.4 | TC-090 (E, P1) |
| FE-022/AC5 | If someone else resolved the item first, the user sees "Already resolved by <user>" and the list refreshes. | M1.4 | TC-090 (E, P1) |
| FE-030/AC1 | Everyone picks a position when creating an application. Admins can add or edit positions, including free-title | M1.2 | TC-044 (I, P1), TC-045 (E, P1), TC-134 (E, P1) |
| FE-040/AC1 | Admins can edit the application status and channel lists (Vietnamese and English label per value; values in us | M1.2 | TC-045 (E, P1) |
| FE-040/AC2 | Admins see database and file-storage usage against the free limits, with a warning at 80%. | M1.5 | TC-046 (I, P1) |

### Interaction steps and branches (INT, from flows.yaml)

| ID | Requirement / step | Slice (earliest TC) | Test cases (level, priority) |
|---|---|---|---|
| INT-001.1 | Enter email | M1.1 | TC-015 (E, P0) |
| INT-001.2 | Request sign-in link | M1.1 | TC-006 (I, P0), TC-015 (E, P0) |
| INT-001.3 | Send link email [external] | M1.1 | TC-006 (I, P0), TC-013 (S, P0), TC-015 (E, P0) |
| INT-001.4 | Open link and see Sign in button | M1.1 | TC-007 (I, P0), TC-015 (E, P0) |
| INT-001.5 | Confirm link and create session | M1.1 | TC-006 (I, P0), TC-015 (E, P0) |
| INT-001.5x | Link invalid, offer new link | M1.1 | TC-009 (I, P0), TC-015 (E, P0) |
| INT-001.5→INT-001.5x | branch: Link invalid | M1.1 | TC-009 (I, P0), TC-015 (E, P0) |
| INT-001.5x→INT-001.1 | branch: Send a new link | M1.1 | TC-015 (E, P0) |
| INT-002.1 | Sign out | M1.1 | TC-012 (I, P0), TC-016 (E, P0) |
| INT-003.1 | List users | M1.1 | TC-001 (I, P0), TC-017 (E, P0) |
| INT-003.2 | Invite user | M1.1 | TC-001 (I, P0), TC-017 (E, P0) |
| INT-003.3 | Send first sign-in link [external] | M1.1 | TC-013 (S, P0), TC-014 (I, P1) |
| INT-003.4 | Change role or status | M1.1 | TC-017 (E, P0) |
| INT-003.4x | Reject removing last Admin | M1.1 | TC-004 (I, P0) |
| INT-003.4→INT-003.4x | branch: Would leave no active Admin | M1.1 | TC-004 (I, P0) |
| INT-004.1 | List and search talents | M1.2 | TC-035 (I, P0), TC-037 (E, P0) |
| INT-004.2 | Open talent | M1.2 | TC-031 (I, P0), TC-037 (E, P0) |
| INT-004.3 | Save changes with version | M1.2 | TC-031 (I, P0), TC-037 (E, P0) |
| INT-004.3x | Version conflict, ask to reload | M1.2 | TC-033 (I, P0), TC-037 (E, P0) |
| INT-004.4 | Open history tab | M1.2 | TC-133 (E, P1) |
| INT-004.5 | Load users for owner picker | M1.2 | TC-133 (E, P1) |
| INT-004.3→INT-004.3x | branch: Stale version | M1.2 | TC-033 (I, P0), TC-037 (E, P0) |
| INT-005.1 | Create talent | M1.2 | TC-034 (I, P0), TC-039 (E, P0) |
| INT-005.1d | Possible duplicates returned | M1.2 | TC-034 (I, P0), TC-039 (E, P0), TC-135 (I, P0) |
| INT-005.2 | Create with duplicate decision | M1.2 | TC-034 (I, P0), TC-039 (E, P0) |
| INT-005.1→INT-005.1d | branch: Phone or email matches | M1.2 | TC-034 (I, P0), TC-039 (E, P0) |
| INT-005.1d→INT-005.2 | branch: TA decides | M1.2 | TC-034 (I, P0), TC-039 (E, P0) |
| INT-006.1 | Choose file or take photos | M1.3 | TC-082 (E, P0), TC-083 (EM, P0) |
| INT-006.2 | Create upload | M1.3 | TC-082 (E, P0) |
| INT-006.2x | Type or size rejected | M1.3 | TC-050 (I, P0), TC-085 (E, P0) |
| INT-006.3 | Upload bytes [external] | M1.3 | TC-082 (E, P0), TC-092 (I, P0), TC-093 (S, P0) |
| INT-006.4 | Complete upload and enqueue parse | M1.3 | TC-082 (E, P0) |
| INT-006.4r | Real type rejected, incoming object deleted | M1.3 | TC-051 (I, P0), TC-085 (E, P0) |
| INT-006.4s | Same file already uploaded, incoming object deleted | M1.3 | TC-048 (I, P0), TC-085 (E, P0) |
| INT-006.5 | Run parse job [external] | M1.3 | TC-067 (I, P0), TC-071 (I, P0), TC-093 (S, P0) |
| INT-006.5p | Draft appears in review queue | M1.3 | TC-071 (I, P0) |
| INT-006.5f | Item appears in failed list | M1.3 | TC-071 (I, P0) |
| INT-006.6 | Poll parse status | M1.3 | TC-082 (E, P0) |
| INT-006.2→INT-006.2x | branch: Not allowed | M1.3 | TC-050 (I, P0), TC-085 (E, P0) |
| INT-006.4→INT-006.4r | branch: Real type not allowed | M1.3 | TC-051 (I, P0), TC-085 (E, P0) |
| INT-006.4→INT-006.4s | branch: Same SHA-256 | M1.3 | TC-048 (I, P0), TC-085 (E, P0) |
| INT-006.5→INT-006.5p | branch: PARSED | M1.3 | TC-071 (I, P0) |
| INT-006.5→INT-006.5f | branch: FAILED | M1.3 | TC-071 (I, P0) |
| INT-006.5p→INT-007.1 | branch: Continue in review queue | M1.4 | TC-091 (E, P0) |
| INT-006.5f→INT-008.1 | branch: Continue in failed list | M1.4 | TC-091 (E, P0) |
| INT-007.1 | List parsed drafts | M1.4 | TC-086 (E, P0) |
| INT-007.2 | Open draft | M1.4 | TC-086 (E, P0) |
| INT-007.3 | Get CV preview link | M1.3 | TC-049 (I, P0), TC-086 (E, P0) |
| INT-007.4 | Approve | M1.4 | TC-077 (I, P0), TC-086 (E, P0) |
| INT-007.4d | Duplicate decision required | M1.4 | TC-079 (I, P0), TC-087 (E, P0), TC-135 (I, P0) |
| INT-007.4v | Already approved by someone else | M1.4 | TC-078 (I, P0), TC-087 (E, P0) |
| INT-007.2b | Back, draft stays in queue | M1.4 | TC-088 (E, P1) |
| INT-007.4→INT-007.4d | branch: Matches and no decision | M1.4 | TC-079 (I, P0), TC-087 (E, P0) |
| INT-007.4d→INT-007.4 | branch: TA chooses merge or keep separate | M1.4 | TC-079 (I, P0), TC-087 (E, P0) |
| INT-007.4→INT-007.4v | branch: Stale version | M1.4 | TC-078 (I, P0), TC-087 (E, P0) |
| INT-007.2→INT-007.2b | branch: TA presses Back before approving | M1.4 | TC-088 (E, P1) |
| INT-008.1 | List FAILED items | M1.4 | TC-089 (E, P0) |
| INT-008.2 | Get file link | M1.3 | TC-049 (I, P0), TC-089 (E, P0) |
| INT-008.3 | Enter data and save with version | M1.4 | TC-081 (I, P0), TC-089 (E, P0) |
| INT-008.3d | Duplicate decision required | M1.4 | TC-081 (I, P0), TC-090 (E, P1) |
| INT-008.3v | Already resolved by someone else | M1.4 | TC-081 (I, P0), TC-090 (E, P1) |
| INT-008.3→INT-008.3d | branch: Phone or email matches | M1.4 | TC-081 (I, P0), TC-090 (E, P1) |
| INT-008.3d→INT-008.3 | branch: TA chooses merge or keep separate | M1.4 | TC-081 (I, P0), TC-090 (E, P1) |
| INT-008.3→INT-008.3v | branch: Stale version | M1.4 | TC-081 (I, P0), TC-090 (E, P1) |
| INT-009.1 | Confirm delete | M1.5 | TC-041 (E, P0) |
| INT-009.2 | Delete CV files [external] | M1.3 | TC-040 (I, P0), TC-093 (S, P0) |
| INT-009.3 | Delete rows and history values, write audit | M1.5 | TC-040 (I, P0) |
| INT-010.0 | Load value lists and provinces | M1.2 | TC-134 (E, P1) |
| INT-010.1 | List positions | M1.2 | TC-045 (E, P1), TC-134 (E, P1) |
| INT-010.2 | Add or edit position | M1.2 | TC-045 (E, P1) |
| INT-010.3 | Edit status or channel list | M1.2 | TC-045 (E, P1) |
| INT-011.1 | Save language preference | M1.1 | TC-021 (E, P1) |
| INT-011.2 | Get usage | M1.5 | TC-046 (I, P1) |
| INT-012.1 | Get current session | M1.1 | TC-129 (E, P0) |
| INT-012.1x | No session, show sign-in | M1.1 | TC-129 (E, P0) |
| INT-012.1→INT-012.1x | branch: 401 | M1.1 | TC-129 (E, P0) |
| INT-012.1x→INT-001.1 | branch: Go to sign-in | M1.1 | TC-129 (E, P0) |
| INT-013.1 | Health check (no database call) | M1.0 | TC-130 (I, P1) |
| INT-014.1 | Hourly: incoming cleanup; daily: stuck-item sweep [external] | M1.3 | TC-124 (I, P1), TC-131 (I, P0), TC-132 (S, P0), TC-137 (I, P0), TC-138 (I, P0), TC-140 (I, P1) |

### Test case index

| TC | Title | Level | Prio | Slice |
|---|---|---|---|---|
| TC-001 | Admin invites a user; the user exists as `invited` | I | P0 | M1.1 |
| TC-002 | Recruiter cannot invite, change a role or deactivate | I | P0 | M1.1 |
| TC-003 | Deactivated user is refused at link request and on every API call | I | P0 | M1.1 |
| TC-004 | The last active Admin cannot be deactivated or demoted | I | P0 | M1.1 |
| TC-005 | First Admin is created from configuration at install | I | P1 | M1.1 |
| TC-006 | Link request sends exactly one email; confirming signs in once | I | P0 | M1.1 |
| TC-007 | Opening the link does not consume it (scanner-safe) | I | P0 | M1.1 |
| TC-008 | Non-invited email: no email, identical response | I | P0 | M1.1 |
| TC-009 | Expired, used or tampered links are rejected with `LINK_INVALID` | I | P0 | M1.1 |
| TC-010 | Session ends at 23:59 Asia/Ho_Chi_Minh or after 12 h, whichever is first | I | P0 | M1.1 |
| TC-011 | Link-request rate limit | I | P1 | M1.1 |
| TC-012 | Sign-out ends the session immediately | I | P0 | M1.1 |
| TC-013 | Sign-in email is sent from the verified company domain and is delivered to a non-owner address | S | P0 | M1.1 (may stay open until R-005 clears; must pass before M1.6) |
| TC-014 | Invite sends the first sign-in link automatically | I | P1 | M1.1 |
| TC-015 | E2E: sign in with a magic link, including an invalid link and a new link | E | P0 | M1.1 |
| TC-016 | E2E: sign-out from every page | E | P0 | M1.1 |
| TC-017 | E2E: Admin manages users; Recruiter does not see the page | E | P0 | M1.1 |
| TC-018 | E2E mobile viewports: sign-in and upload work without third-party cookies, all API calls on one origin | EM | P0 | M1.1 |
| TC-019 | Real iPhone Safari and Android Chrome: sign-in and upload on the staging address | S | P0 | M1.1 (sign-in; upload part M1.3; full M1.6) |
| TC-020 | Translation completeness | U | P1 | M1.1 |
| TC-021 | E2E: first visit in Vietnamese; switching to English changes all labels; the choice follows the account | E | P1 | M1.1 |
| TC-022 | Related records: a talent holds several of each | I | P0 | M1.2 |
| TC-023 | No fields for hobbies, bank, social-insurance or health data | I | P0 | M1.2 |
| TC-024 | Consent withdrawal sets status, keeps history, shows banner data | I | P0 | M1.2 |
| TC-025 | Status and channel values: bilingual, hide not delete | I | P1 | M1.2 |
| TC-026 | Province picker has the official post-2025 list | I | P1 | M1.2 |
| TC-027 | Consent is recorded on manual create and defaults to the job portal | I | P1 | M1.2 |
| TC-028 | Review status `unchecked` exists but M1 flows never create it | I | P1 | M1.2 |
| TC-029 | Phone normalisation, table-driven | U | P0 | M1.2 |
| TC-030 | Email and Unicode normalisation | U | P0 | M1.2 |
| TC-031 | Talent create, read, update with history; a Recruiter edits another's talent | I | P0 | M1.2 |
| TC-032 | Owner reassignment is recorded | I | P1 | M1.2 |
| TC-033 | Concurrent edit gets 409 `VERSION_CONFLICT` | I | P0 | M1.2 |
| TC-034 | Manual create with an existing phone or email requires a decision | I | P0 | M1.2 |
| TC-035 | List: pagination, sort by last update, review-status filter | I | P0 | M1.2 |
| TC-036 | Search: diacritics, `đ`, phone formats, email | I | P0 | M1.2 |
| TC-037 | E2E: find, open and edit a talent | E | P0 | M1.2 |
| TC-038 | E2E: profile layout, repeating groups and consent withdrawal banner | E | P1 | M1.2 |
| TC-039 | E2E: create a talent manually, with the duplicate panel | E | P0 | M1.2 |
| TC-040 | Permanent delete removes all personal data, files and history values | I | P0 | M1.5 |
| TC-041 | E2E: Admin permanently deletes a talent | E | P0 | M1.5 |
| TC-042 | Backups still holding deleted data expire within 7 days | I | P0 | M1.5 |
| TC-043 | Position seed has every code and meaning of Q-011 | I | P1 | M1.2 |
| TC-044 | Position without a department code and with a free title | I | P1 | M1.2 |
| TC-045 | E2E: positions and value lists | E | P1 | M1.2 |
| TC-046 | Usage indicator: numbers and the 80% warning | I | P1 | M1.5 |
| TC-047 | Real usage sources match the providers' consoles (database, R2, Neon egress and CU-hours) | S | P1 | M1.5 (week of data; repeat on the release candidate M1.6) |
| TC-048 | Duplicate file (same SHA-256) creates no new parse item | I | P0 | M1.3 |
| TC-049 | CV files are downloadable only through short-lived signed links for signed-in users | I | P0 | M1.3 |
| TC-050 | Over-size upload is rejected and leaves nothing behind | I | P0 | M1.3 |
| TC-051 | Real file type is checked by magic bytes; wrong types never become CV files | I | P0 | M1.3 |
| TC-052 | Duplicate, rejected and abandoned incoming objects are removed | I | P1 | M1.3 |
| TC-053 | Three photos become one 3-page PDF in the chosen order | I | P0 | M1.3 |
| TC-054 | Photo processing: orientation, HEIC, downscale | I | P1 | M1.3 |
| TC-055 | Allowed file types | I | P1 | M1.3 |
| TC-056 | Consent source defaults to "Job portal" and can be changed | E | P1 | M1.3 |
| TC-057 | Text-layer extraction on single- and two-column CVs | U | P0 | M1.3 |
| TC-058 | OCR for photos and pages without a text layer | I | P0 | M1.3 |
| TC-059 | DOC and DOCX are converted and parsed | I | P1 | M1.3 |
| TC-060 | Synthetic parser accuracy benchmark (regression gate) | B | P0 | M1.3 |
| TC-061 | A second parser implementation is selected by configuration only | I | P1 | M1.3 |
| TC-062 | Photo benchmark: 20 photos of printed synthetic CVs | B | P1 | M1.3 |
| TC-063 | Real-CV benchmark on 300 CVs (local only, aggregate numbers only) | B | P0 | M1.3 (sample A; gate on B at M1.6) |
| TC-064 | Password-protected PDF fails as `FILE_UNREADABLE` | I | P0 | M1.3 |
| TC-065 | Readable CV without name or without contact | I | P0 | M1.3 |
| TC-066 | `FILE_UNREADABLE` thresholds and corrupt files | I | P1 | M1.3 |
| TC-067 | An item stuck in `PROCESSING` for 5 minutes becomes `FAILED` / `PARSER_ERROR` | I | P0 | M1.3 |
| TC-068 | Parse result within 60 s for 95% of files | NF | P0 | M1.3 (smoke; full M1.6) |
| TC-069 | Parse jobs are idempotent and retried up to 2 times | I | P1 | M1.3 |
| TC-070 | Scale-to-zero: parsing completes after the upload request has returned | S | P0 | M1.3 (smoke; repeat M1.6) |
| TC-071 | Parse job outcomes feed the review queue and the failed list | I | P0 | M1.3 |
| TC-072 | Upload hardening: macro DOCX and decompression bomb | Sec | P0 | M1.3 |
| TC-073 | More upload abuse cases | Sec | P1 | M1.3 |
| TC-074 | CV content never appears in logs | Sec | P0 | M1.3 |
| TC-075 | Hobbies and other unwanted sections are not extracted | I | P1 | M1.3 |
| TC-076 | A draft is not talent data until approved; failed items store nothing partial | I | P0 | M1.4 |
| TC-077 | Approval creates talent, consent and application with provenance | I | P0 | M1.4 |
| TC-078 | Second approval of the same draft returns 409 | I | P0 | M1.4 |
| TC-079 | Duplicate check runs again at approval time | I | P0 | M1.4 |
| TC-080 | Duplicate lists and merge | I | P0 | M1.4 |
| TC-081 | Manual resolution of a FAILED item | I | P0 | M1.4 |
| TC-082 | E2E: upload a file on the desktop and follow it to the result | E | P0 | M1.3 |
| TC-083 | E2E mobile: take several photos, reorder, remove, Done | EM | P0 | M1.3 |
| TC-084 | E2E: polling interval and the "still processing" message | E | P1 | M1.3 |
| TC-085 | E2E: rejected uploads and duplicate files | E | P0 | M1.3 |
| TC-086 | E2E: review queue and approval | E | P0 | M1.4 |
| TC-087 | E2E: duplicate panel in review, with merge and keep separate; stale approval | E | P0 | M1.4 |
| TC-088 | E2E: Back leaves the draft in the queue | E | P1 | M1.4 |
| TC-089 | E2E: failed list and manual entry | E | P0 | M1.4 |
| TC-090 | E2E: failed item branches: no preview, duplicate panel, resolved by someone else | E | P1 | M1.4 |
| TC-091 | E2E journey: upload to approved talent, both outcomes (cross-flow) | E | P0 | M1.4 |
| TC-092 | Upload bytes go to private storage by signed URL | I | P0 | M1.3 |
| TC-093 | Real R2 and real queue smoke tests | S | P0 | M1.3 |
| TC-094 | Audit log is append-only | I | P0 | M1.1 |
| TC-095 | Audit entries are written for all listed events | I | P1 | M1.5 |
| TC-096 | Responses conform to `openapi.yaml` | C | P0 | M1.0 |
| TC-097 | Frontend is built and tested against mocks generated from the same contract | C | P1 | M1.0 |
| TC-098 | Daily backup keeps exactly 7 dumps | I | P0 | M1.5 |
| TC-099 | Monthly restore test into a scratch database, logged | I | P0 | M1.5 |
| TC-100 | Frontend and backend are separate applications | St | P1 | M1.0 |
| TC-101 | Hosting regions and free-tier set-up | S | P1 | M1.0 |
| TC-102 | Capacity: 20,000 talents fit the free database | NF | P1 | M1.2 (smoke; full M1.6) |
| TC-103 | Private CV storage and data minimisation | Sec | P0 | M1.3 |
| TC-104 | List and search p95 under 1 s at 20,000 talents | NF | P0 | M1.2 (smoke; full M1.6) |
| TC-105 | Frontend is a static client-rendered app | St | P0 | M1.0 |
| TC-106 | Authorisation matrix: every operation, every role, anonymous | Sec | P0 | M1.1 (extended every slice) |
| TC-107 | Session cookie and cross-site protections | Sec | P0 | M1.1 |
| TC-108 | Signed URLs: expiry, scope, no cookie | Sec | P1 | M1.3 |
| TC-109 | Magic-link tokens are stored hashed and cannot be guessed | Sec | P1 | M1.1 |
| TC-110 | Injection and script safety | Sec | P1 | M1.2 |
| TC-111 | Secrets and configuration | Sec | P0 | M1.0 |
| TC-112 | Dependency and image audit | Sec | P1 | M1.0 |
| TC-113 | No personal data in logs of any flow | Sec | P0 | M1.0 (first run M1.0; repeated every slice) |
| TC-114 | No automatic deletion and no export exist in M1 | C | P1 | M1.5 |
| TC-115 | Consent trail end to end | E | P1 | M1.4 |
| TC-116 | Core Web Vitals and bundle on a mid-range phone profile | NF | P2 | M1.6 |
| TC-117 | Accessibility basics | E | P2 | M1.6 |
| TC-118 | Workflow graph generator unit tests | U | P0 | M1.0 |
| TC-119 | Flows, requirements and contract stay consistent (CI check) | St | P0 | M1.0 |
| TC-120 | Repository guard: no personal data, aggregate files only | St | P0 | M1.0 |
| TC-121 | Proxy secret: a direct call to Cloud Run without the secret is refused; spoofed headers are ignored | Sec | P0 | M1.0 |
| TC-122 | PDF page cap: 20 pages pass, 21 pages fail as `FILE_TOO_LONG` | I | P0 | M1.3 |
| TC-123 | Conversion limits: DOCX bomb boundaries and the image pixel cap (API and worker) | Sec | P1 | M1.3 |
| TC-124 | Neon Free usage alerts at 70% go to every active Admin | I | P1 | M1.5 |
| TC-125 | Google Cloud spending alert at US$5 exists and notifies | S | P1 | M1.5 |
| TC-126 | Search text never appears in a URL | C | P0 | M1.2 |
| TC-127 | Recruiters read the full user list; only Admins change it | I | P0 | M1.1 |
| TC-128 | Photo capture identity: SHA-256 of the combined PDF | I | P0 | M1.3 |
| TC-129 | E2E: opening the app restores the session; without a session the sign-in page opens | E | P0 | M1.1 |
| TC-130 | Health check: anonymous, minimal, no database call | I | P1 | M1.0 |
| TC-131 | `runMaintenance` accepts only the scheduler identity and sweeps what BE-030/BE-032 require | I | P0 | M1.3 |
| TC-132 | Cloud Scheduler observed firing in staging and in production | S | P0 | M1.3 (staging M1.3 and M1.5; production firing M1.6) |
| TC-133 | E2E: history tab and owner picker on the talent profile | E | P1 | M1.2 |
| TC-134 | E2E: value lists, provinces and positions are loaded for the pickers without deviating the host step | E | P1 | M1.2 |
| TC-135 | A draft or manual create that matches several talents merges into the one talent TA picks | I | P0 | M1.4 |
| TC-136 | Database outage or Neon suspension: 503, banner, one alert, recovery without restart | I | P0 | M1.5 (503 mapping from M1.0; alert and recovery M1.5) |
| TC-137 | Backup egress controls: unchanged days copy the previous dump; a deletion forces a real dump | I | P0 | M1.5 |
| TC-138 | Backup is skipped above 90% of the monthly Neon egress, with an urgent alert (Q-057); a deletion forces the next dump unless it would exceed 100% (Q-058) | I | P0 | M1.5 |
| TC-139 | Combine slot busy: the second capture waits 20 s, then gets a retryable 503; its parts are kept; the frontend retries once | I | P1 | M1.3 |
| TC-140 | Alert channels follow the active Admin set after the daily sync | I | P1 | M1.5 |
| TC-141 | Parse time budget: OCR stops at the budget and drafts from the pages read | I | P0 | M1.3 |
| TC-142 | A time or memory limit hit ends `FILE_UNREADABLE` and is not retried | I | P0 | M1.3 |
| TC-143 | Test hooks cannot run in staging or production | I | P0 | M1.0 |
| TC-144 | E2E mobile: a photo over 40 megapixels is refused with a message to use the camera's normal mode; the other thumbnails stay | EM | P1 | M1.3 |
| TC-145 | E2E: a 503 on the upload page shows the banner, retries once after 60 s, then offers "Try again" | E | P1 | M1.3 |
| TC-146 | E2E: the review screen says that only part of a long scan was read | E | P1 | M1.4 |
| TC-147 | Child processes start with an allow-listed environment and hold no secret; the parent's environment holds none either | Sec | P0 | M1.3 |
| TC-148 | Per-runtime identity: each service account, secret and R2 token holds exactly the rights of the ADR-0012 table (`pnpm iam:check`) | S | P0 | M1.0 (re-run with the ops and backup identities live at M1.5; production before go-live) |
| TC-149 | The worker cannot reach what it must not have: no Neon key, no monitoring or budget rights, no backups or ops bucket, no DDL | Sec | P0 | M1.0 |
| TC-150 | `tahub-ops` holds exactly its rights: reads Neon, edits channel slots, writes the ops bucket; no budget or billing, no CV or backups bucket, no database writes; the API can start only `tahub-ops-refresh`, only without overrides | Sec | P0 | M1.5 |
| TC-151 | After a successful post-deletion dump every dump 7 days old or older is deleted; a failed forced dump deletes nothing (BE-045 AC4) | I | P0 | M1.5 |

## 10. Workflow confirmation graph: how it is produced and used

Spec: `docs/harness/WORKFLOW-GRAPH.md` (the path the role file and CLAUDE.md use). I own the generator in `tests/tools/workflow-graph/`. It is built in M1.0 (plan task T-004, before the M1.1 exit, because every later gate uses it) and is proven by TC-118 and TC-119.

**What M1 contains.** 14 flows (INT-001..INT-014), 57 steps and 31 branch edges in `flows.yaml` (rev 10), after the G2-02 additions (INT-004.4, INT-004.5, INT-010.0, INT-012, INT-013, INT-014). All 204 units of section 9 are traced.

### 10.1 Producing it
1. **Inputs.** `flows.yaml` (steps; `operationId` and `extraOperationIds` filled by Agent 3 from the contract: `flows.planned.yaml` has them, `flows.yaml` has empty strings, so the generator must fail on `flows.yaml` until they are filled), `openapi.yaml` (operations, `x-roles`, `x-internal`), this plan's `Covers:` lines (the machine-readable link TC -> requirement/step/branch), JUnit XML of backend/frontend suites, the Playwright JSON report, `test-results/flow-trace/*.json`, and `STATE.md` for gate data.
2. **`Covers:` grammar** (kept stable so it can be parsed): `Covers:` followed by comma-separated items; an item is `BR-nnn`, `NFR-nnn`, `BE-nnn`, `FE-nnn`, `BE-nnn/ACn`, `FE-nnn/ACn`, an INT step ID (`INT-006.4r`) or a branch edge `INT-006.4→INT-006.4r`. Items in parentheses or marked `(statement)` are descriptive only. The `Level:` line tells the generator the evidence kind (`e2e`, `integration`, `smoke-real`, ...).
3. **`flowStep(stepId, fn)`** (E2E helper, in `tests/tools/workflow-graph/`): wraps one step; records every request the page makes while `fn` runs, maps method + path to an `operationId` through `openapi.yaml`, and writes `{flow, step, status, operations[], test, durationMs}`. Every E2E TC in section 8 wraps its steps in it. **Optional step fields the generator supports (spec `docs/harness/WORKFLOW-GRAPH.md` §1; all four are now in the spec and `flows.yaml` uses `extraOperationIds`, `repeat` and `ambient`):** step keys outside `id, actor, action, from, to, operationId, extraOperationIds, external, branch, repeat, ambient` fail the generator, and `repeat`, `branch`, `ambient` must be booleans.
   - `extraOperationIds: [id, ...]`. A step may list further operations that its screen legitimately calls together with `operationId` (example: INT-010.0 has `operationId: listValueLists`, `extraOperationIds: [listProvinces]`). **Every listed operation (the main one and all extras) is expected in the step**: all observed, in any order = VERIFIED; one not observed = DEVIATED "missing"; an observed operation that is in neither field (and is not ambient, below) = DEVIATED "extra". An unknown ID in either field fails the generator (exit code non-zero).
   - `repeat: true`. A polling step (INT-006.6, `getParseItem` every 3 s, TC-084) may observe its operation **one or more times**; repeats are not "extra". Without the marker a second call of the same operation in one step is "extra".
   - `branch: true`. The step happens only on an alternative path: it is not "missing" in a trace of the main path, and is proven by the TC that covers the branch edge.
   - **`ambient: true` (new in rev 3).** The step's operations (`operationId` and `extraOperationIds`) may appear inside **any other step's trace** and are then **never counted as extra** there: they are removed from the other step's "observed" list before the comparison, whatever the number of repeats (INT-012.1 `getCurrentSession`, INT-010.0 `listValueLists` and `listProvinces`, and, since rev 4, INT-010.1 `listPositions`, which every form with a position picker loads: profile, manual create, review and manual resolve). Rules: (1) the ambient step itself is still proven in its **own** window and still needs all its operations there (missing = DEVIATED), so `ambient` does not make the step easier to pass; (2) an ambient operation that another step **expects** (listed in that step's own `operationId` or extras) is still expected there, ambient only forgives extras; (3) ambient only forgives calls made inside some `flowStep` window: an ambient call outside any window is still "unattributed" (error under `--strict`), which is why the E2E fixtures wrap app boot and the pickers in their steps (TC-129, TC-134); (4) `deviations.md` lists forgiven ambient calls per step under a separate heading "ambient (allowed)" so that nothing disappears from the report; (5) the status of the step that hosts the ambient call is not changed by it, and the ambient step's own colour is decided only by its own window; (6) `ambient: true` on a step with no operation is allowed and has no effect; (7) the generator prints the list of ambient operation IDs at the start of a run. These rules are what TC-118 tests (fixture with an ambient call inside another step, an ambient step with a missing operation, an ambient call outside any window, and an extra non-ambient call that still deviates).
   - Calls to operations marked `x-internal` (`runParseJob`, `runMaintenance`) are never expected from a browser, so they are ignored in browser traces; their steps are proven by integration TCs (item 4). A request made by the page outside any `flowStep` window is "unattributed": listed in `deviations.md`, an error with `--strict` (the default for G3M and G4). The E2E fixtures wrap the app boot in `flowStep('INT-012.1')` (TC-129) so the session call does not land outside a step; with `ambient: true` it is also harmless if it appears inside another step.
4. **Steps that cannot be proven in the browser** (external or BE-only) are proven by integration TCs that list the step ID in `Covers:` and are read from JUnit results:

| Step | Integration / stub TC | Real sandbox TC that removes the "stub" badge |
|---|---|---|
| INT-001.3 Send link email (EMAIL) | TC-006, TC-015 (stub) | TC-013 |
| INT-003.3 First sign-in link (EMAIL) | TC-014 | TC-013 |
| INT-006.3 Upload bytes (STORAGE) | TC-092, TC-082 | TC-093 |
| INT-006.5 Run parse job (QUEUE) | TC-067, TC-071 | TC-070, TC-093 |
| INT-009.2 Delete CV files (STORAGE) | TC-040 | TC-093 |
| INT-014.1 Hourly incoming cleanup, daily stuck-item sweep (SCHEDULER → `runMaintenance`); the usage alerts, backups and channel sync of the same scheduled-maintenance family run in the `tahub-ops` and backup jobs (ADR-0012) and stay linked to this step | TC-131, TC-124, TC-137, TC-138, TC-140 | TC-132 (staging and production Scheduler jobs seen firing) |
| INT-006.5p, INT-006.5f, INT-009.3 (BE to BE) | TC-071, TC-040 | not external, no badge |

5. **Command** : `pnpm workflow-graph -- --run <M1.0|M1.1|M1.2|M1.3|M1.4|M1.5|M1.6|release>` (the plan's name; same run IDs as the E2E tags `@M1.n`). Deterministic, offline, read-only; exits non-zero when `flows.yaml` and `interactions.md` disagree, a step ID is duplicated, an `operationId` is not in the contract, or a `Covers:` ID does not exist.
6. **Outputs** under `docs/reports/workflow-graph/<run>/`: `harness.mmd`, `flows/INT-nnn.mmd` (14 files), `overview.mmd`, `traceability.mmd`, `deviations.md`, `summary.json`, `index.html`.
7. **Status rules** (spec §4): VERIFIED needs a passing linked TC and matching `operationId`s; DEVIATED = passed but observed calls differ; FAILED = a linked TC failed; UNTESTED = no linked TC or none ran. A "stub" badge stays on an external step until a passing `smoke-real` TC covers it.

### 10.2 Using it
- **Every CI run after E2E:** on a pull request the generator runs in consistency mode (flows, contract, TC IDs); on main and nightly it runs in status mode; both upload the output as an artifact. A PR that adds a step, an operation or a requirement without a TC shows as UNTESTED or fails the consistency check.
- **G3M (each sub-milestone):** the CTO runs `/workflow-graph M1.n` on the output of the full E2E run (nightly or main). Pass condition: every flow of the milestone fully VERIFIED, zero DEVIATED, earlier flows still VERIFIED. Stub badges are allowed. I check `deviations.md` for each flow before the CTO shows the user `index.html`.
- **G4 (release):** `/workflow-graph release`: `overview.mmd` all green, no stub badge (TC-013, TC-070, TC-093, TC-132 passed in staging and production; TC-019 passed on devices), `traceability.mmd` without red requirement. The CTO links `index.html` from the completion report.
- **Review:** Agent 2 reviews the graph; I answer questions about any step by pointing to its TC in section 9.
- **Consistency of the plan itself:** TC-119 fails CI if a requirement unit in section 9 has no TC; section 9 below is generated from the `Covers:` lines and checked against `REQUIREMENTS.md`, `backend.md`, `frontend.md` and `flows.yaml` at the time of writing.


## 11. Open points

### 11.1 Numbers
No test number waits for approval: T-01..T-22 come from the requirements and the user's answers, and P-01..P-17 were approved in Q-053. Values written inside TC-008, TC-049, TC-068, TC-104 and TC-113 are the approved P-numbers.

### 11.2 Questions where the requirements do not say what to expect
1. **BE-031 AC1, "the same 300":** was the seed or list of the Q-030 sample kept? If not, baselines are re-measured (7.6). Sample B is defined as the 300 of AC1.
2. **BE-031 AC1, meaning of "found":** no ground truth exists for real CVs. 7.6 proposes validity rules (P-16).
3. **BE-032, "readable words":** definition missing (P-13).
4. **BE-032, "within 60 s of upload":** start point not defined (P-02: from the response of `completeCvUpload`).
5. ~~BE-043 / BE-030: which reason code a time-limit or memory-limit hit gets.~~ **Closed in rev 3 (Q-056):** `FILE_UNREADABLE`, no retry, on the worker path; 400 `UPLOAD_UNREADABLE` on the API photo path; a slow OCR drafts from the pages read (TC-141, TC-142, TC-073, TC-123). PDF over 20 pages stays `FILE_TOO_LONG` (Q-052).
6. **BE-011:** the full 2018 legacy-prefix table and what happens to landlines and foreign numbers. The table in 7.4 is from public sources and needs confirmation.
7. **BE-010 AC5:** the official post-2025 province list is not in the requirements. I expect 34 units from public sources; the seed must cite its source (TC-026).
8. **BE-001:** behaviour when the first-Admin configuration is missing (TC-005); what happens to an invite whose email fails to send (TC-014).
9. **BE-040:** are denied or failed actions written to the audit log? (TC-095).
10. **BE-045:** is retention counted in days or in files if the job runs twice a day? (TC-098).
11. **BE-030 AC3:** whether the signed URL can enforce size depends on the upload ADR; the TC accepts either mechanism. WEBP photos are not in the allowed list; phones sometimes produce them.
12. ~~flows.yaml: `repeat: true` and the new step fields.~~ **Closed in rev 3** (spec fields in `docs/harness/WORKFLOW-GRAPH.md` §1 and `flows.yaml`) and **in rev 4 (CTO decision #12, 2026-12-12)**: an ambient call outside any `flowStep` window is **not** forgiven; it stays "unattributed" (10.1 rule 3).
13. ~~BE-044 alerts without their own AC.~~ **Closed in rev 3:** BE-044 AC2 (70% alert to every active Admin) and AC3 (US$5 budget alert) exist and are covered by TC-124 and TC-125 (and TC-136, TC-140, TC-047).
14. **INT-014.1** has `external: true` but is called by Cloud Scheduler (staging and production; a CI call is only a quick check) and nobody else; the stub badge stays until TC-132 has seen the real Scheduler fire.
15. ~~FE-020 AC6 / BE-030, what TA sees next.~~ **Closed in rev 4 (Default (CTO), FE-020 AC6; R2-10):** the other thumbnails stay; the pixel size is checked before upload where the browser can read it; the contract's `IMAGE_TOO_LARGE` message carries the camera-mode advice and `details.photoIndex` names the photo (TC-144).
16. ~~BE-032 partial OCR (Q-056): does the review screen tell the reviewer?~~ **Closed in rev 4 (Default (CTO), FE-021 AC4):** "Only pages 1-N were read; check the rest by hand", N from `ParseItem.pagesRead` (TC-141 for the API fields, TC-146 for the screen).
17. ~~Banner wording, the `Retry-After` value and the screen after a second failed retry.~~ **Closed in rev 4 (Default (CTO), FE-020 AC7):** banner "Service temporarily unavailable, please try again in a minute", `Retry-After: 60`, one automatic retry, then the error with a "Try again" button (TC-145; TC-136 and TC-139 name the header value). The global outage banner of TC-136 now uses the same FE-020 AC7 wording (ADR-0012 review 3, R3-04).
18. ~~Contract, merge decision: the code for a bad merge target.~~ **Closed in rev 4 (Default (CTO), BE-035 AC1):** 400 `VALIDATION_FAILED` (TC-135 (d)).
19. ~~Backups during a long skipped stretch (Q-057 with Q-058): do older dumps holding deleted data have to go?~~ **Closed in rev 5 (CTO decision #19, BE-045 AC4, ADR-0012 round 3):** after a forced post-deletion dump succeeds, every dump older than 7 days is deleted (fewer than 7 may remain for a while); if the forced dump fails nothing is deleted and every active Admin is alerted. TC-138 (k) is now a hard assertion and TC-151 holds the other cases.
20. ~~FE-020 AC7 / FE-021 AC4 corners.~~ **Closed in rev 5 (CTO decision #20, FE-020 AC4, FE-021 AC4):** (a) polling continues after a 503 on `getParseItem` and the 2-minute limit keeps counting, it is not paused (TC-084; whether a banner shows during a poll 503 is still unspecified and not asserted); (b) for one page the notice is "Only page 1 was read; check the rest by hand" (TC-146 (e)).
21. ~~BE-045 AC4, the 7-day boundary and the file count.~~ **Closed in rev 6 (CTO decision #21, 2026-12-12):** a dump that is 7 days old or older is deleted, and there are never more than 7 dumps; ADR-0012 must match (Agent 3). TC-151 (c) asserts exactly this and its title and rules use the same words.
22. ~~Run-type signal of `tahub-ops` (rev 6, R3-02).~~ **Closed in rev 7 (plan P2-003e, ADR-0012 "how `tahub-ops` knows its mode"):** there is no signal; the mode is fixed by two job definitions. `tahub-ops` (`--mode=hourly`, started only by Scheduler `ops-hourly`) opens the database only for the first run at or after `OPS_DB_HOUR` (02:00 ICT) on a date without a successful refresh; `tahub-ops-refresh` (`--mode=refresh`, started only by the API after a user change) makes one database read, no Neon call, no usage email and no `alert-state.json` write; a missing or unknown mode exits 2; the recipient cache is written with `If-Match` and `readAt`, newest read wins. TC-150 (g)-(h), TC-140, TC-148, TC-132 and TC-131 now name them.

### 11.3 Test hooks and tasks I request from the CTO (not built by me; `apps/*` is not my area)
Several P0 TCs need these and G2-07 found that the plan had no task for them. Each one needs a task with a Verify line and the TC IDs shown:
1. Backend-wide injectable clock (test configuration only), in M1.0 (plan T-061; tasks now exist): TC-009, TC-010, TC-052, TC-067, TC-084, TC-098, TC-124, TC-131, TC-136..TC-138, TC-141, TC-151, TC-145 (browser fake clock for the 60 s wait; no server clock needed). The start guard of TC-143 is part of T-061; the fault-injecting queue and the hang/crash/fixed parsers are T-062 (TC-142, TC-069); fault injection on the database connection (SQLSTATE `53000`, storage cap, unreachable) for TC-136 and a stub of the Neon API and of the Cloud Monitoring API for TC-124, TC-138 and TC-140 go with T-070 and T-054; a combine stub that can hold the slot for TC-139 goes with T-069.
2. Configuration overrides: Resend base URL, storage endpoint, queue adapter, rate-limit values, TTLs, parse timeout, Neon usage source and limits (Q-053): TC-011, TC-046, TC-067, TC-124.
3. The parser interface selectable by configuration (BE-031 AC3) with test implementations that hang, crash or return fixed results, with T-038: TC-061, TC-067, TC-069.
4. `flowStep` request recording needs same-origin API calls with predictable paths (follows from the contract); search as a POST body (TC-126).
5. `tests/tools/synthdata/` generator with labelled CVs, photo simulation and canaries, in M1.0 before T-013 (owner: me; the task is Agent 3's to schedule): TC-022..TC-120.
6. The 500-CV labelled synthetic benchmark and baseline (TC-060), in M1.3.
7. CI stage for dependency and image vulnerability scanning (TC-112), from M1.0.
8. The aggregate-schema guard (TC-120) in pre-commit and CI, with T-002.
9. Real-CV benchmark paths and format as in 7.6 (T-042, T-060; G2-16).
10. A test seed/reset endpoint is **not** requested; seeding goes through the generator and SQL `COPY` on staging.
11. Identity and secret probes (TC-147..TC-150), tasks to be named by Agent 3: a way to act as each runtime's service account on staging (the CTO's staging identity gets `roles/iam.serviceAccountTokenCreator` on the runtime accounts, or a one-off Cloud Run job per runtime runs `tests/smoke/iam-probe/`; with T-010); a **disposable Neon project** with its own project-scoped key for the boundary check of TC-150 (a) (with T-068; never the real project); the `spawnIsolated()` test seam (a stub tool that dumps its environment, command line, descriptors and user ID) and a canary secret mount (with T-036/T-069); the `pg_dump` stub that writes a scannable dump and the `BACKUP_DATE_OVERRIDE` run for TC-151 (with T-053); a call-recording Cloud Monitoring stub for TC-140 and TC-150 (with T-054/T-070).
12. **M1.5 job interface and hooks (T-048; tasks T-049..T-054, T-070).** `tests/e2e/integration/job-contract.ts` is the single description of how the specs start the backup, restore-test and ops jobs: entry points under `apps/backend/dist/jobs/<backup|restore-test|ops>/main.js`, environment, exit codes, object keys, the `backup_runs` columns and the restore log line. Names the plan and ADR-0012 do not fix are marked (T-048) there. Test hooks asked for, all refused in staging and production like every hook (TC-143): `TEST_NOW` (the job's clock), `PG_DUMP_BIN`, `BACKUP_TEST_UPLOAD_FAULT=truncate`, `RESTORE_SCRATCH_ADMIN_URL` (initdb refuses to run as root), and base-URL settings for the Neon, Cloud Monitoring, metadata and Cloudflare APIs. CI: `pnpm --filter @tahub/e2e test:jobs` (needs the backend build, PostgreSQL and a `pg_dump`/`pg_restore` at least as new as the server) has to be added to the PR and nightly workflows by the owner of `.github/` when the jobs are built; its JUnit file is `test-results/junit/jobs-int.xml`.

### 11.4 Risks to the test programme
- Playwright WebKit is not iOS Safari; mitigated only by TC-019 on real devices.
- The 60 s parse target on a free, scale-to-zero CPU with Tesseract may fail for photos and scans; TC-068 reports OCR cases separately so the CTO can see it early (T-02 is agreed and is not relaxed by me).
- Neon free-tier performance varies with its compute pausing; TC-104 reports cold start separately and runs on the staging stack, not on a local database.
- R-005 (sending domain) blocks TC-013 and therefore the release; it also blocks the first real-user sign-in of the M1.1 demo unless T-058 starts in M1.0. Until then TC-019 uses the Resend account owner's mailbox.
- Neon Free limits (egress 5 GB, CU-hours 100) suspend the database for the rest of the month (R-006). TC-102 projects both at 20,000 talents; TC-124 alerts at 70%.
- The identity and secret tests (TC-148..TC-150) need real GCP, R2 and Neon credentials and run only on staging (production gets the read-only `pnpm iam:check`); the Neon boundary check uses a disposable project so no test can delete the real one. A probe that only read configuration would pass while a right was wrong, so each probe has a positive control, a call that must succeed.
- Early smokes (TC-104, TC-068, TC-070, TC-063 on sample A) can fail at M1.2/M1.3: that is the purpose, and a failure is a finding for the CTO, not a number to relax.
