# G2 review 4. Verdict: PASS

Reviewer: Agent 2 (requirements-reviewer) · Date: 2026-12-12 · Milestone 1 · Round 4
Location: `/home/claude/p2/G2-review-4.md`, next to rounds 1–3, as the CTO brief asked (the role file's default is `docs/review/`).

There are no open findings: 0 BLOCKER, 0 MAJOR, 0 MINOR. All four round-3 findings are resolved, every cross-check passes, and the P2-003e / TEST_PLAN rev 6–7 material adds no new problem.

Reviewed (sha256 prefixes; no git repo):
- `docs/plan/IMPLEMENTATION_PLAN.md` round 4, P2-003e (64b5364be370), 75 tasks, §0.00 and the change-log row "1.0.0-draft (round 4, P2-003e)"
- `docs/plan/CTO-decisions-2026-12-12.md` (51ae188090ca, unchanged since round 3)
- `docs/adr/0009` (33337cbd8e42), `0012` (795ac32de052), `0017` (7f56cbaebb11) changed; `0011` (ac2462c4362e) unchanged; the others read as needed
- `contracts/openapi.yaml` 1.0.0-draft (0034ae0799d4), 30 operations
- `docs/test/TEST_PLAN.md` rev 7 (e9cde8933883), 151 TCs, changes in rev 6 and rev 7
- `docs/requirements/{REQUIREMENTS (c81683e2b257), backend (bf7f5faef043), frontend (e0274c4faff2), interactions (8b789e419857)}.md`, `flows.yaml` (86bddd37d36d), `flows.planned.yaml` (407667f17471), `answers-log.md` (196cb213102b, up to Q-058). None of these changed since round 3

## Cross-checks re-run (`/tmp/rv/xc.py`, `/tmp/rv/exit.py`, `/tmp/rv/val.py` + ad-hoc checks)
| Check | Result |
|---|---|
| Every requirement unit (156 BR/NFR/BE/FE + AC), flow step (57) and branch edge (22) has ≥ 1 TC | **Pass.** None missing |
| Every unit has ≥ 1 task | **Pass.** None missing. As in rounds 2 and 3, 4 ACs are reached only through a bare requirement mention (BE-010/AC4, BE-032/AC1, BE-044/AC2, BE-044/AC3). This is acceptable |
| Every task has a Verify line that names existing TCs | **Pass.** 75/75 have a Verify line. Every TC they name exists (TC-001..TC-151). No "TC needed", N-0x or S-0x placeholder is left in any Verify line. The 12 grep hits for those strings are all in change-log or mapping text |
| Contract ops → `x-roles` + flows.planned | 30/30 have `x-roles`; 30/30 appear in a flow step. `x-flow-steps` also lists branch steps (unchanged and fine) |
| flows.planned == flows.yaml except operationIds | **Identical** with `operationId`/`extraOperationIds` masked |
| Error examples | **22/22 valid** (2020-12). Every `ErrorCode` has an example, and my 4 negatives are rejected. The contract has no success-response or schema-level examples other than `Error`, so there is nothing else to validate |
| `ParseItemSummary` required fields | `required: [id, status, createdAt, uploadedBy, version, pagesRead, totalPages]`. Both fields are `type: [integer, 'null'], minimum: 0`, the same as `ParseItem` |
| Plan exit vs TEST_PLAN exit per M1.x | **Consistent by construction.** For every slice, plan §3 points to "TEST_PLAN §5.2 row M1.n", so plan-only = ∅ for M1.0..M1.6 |

## Status of round-3 findings

| ID | Status | Evidence |
|---|---|---|
| R3-01 (MAJOR) | **RESOLVED** | ADR-0012: "**Backstop lifecycle rule (round 3, review 3, R3-01): `daily/` expires after 45 days** … the job's own rules (steps 4–5 below) stay the **only normal deletion path**, and BE-014 AC1 / BE-045 AC4 are met by the job, never by this rule." The ADR also gives the reason: "the oldest of the 7 kept dumps is at most 31 + 7 = 38 days old when the next dump is taken; 45 days leaves 7 days of margin including R2's 24 h removal lag". T-010 Verify and T-053 Verify both run the same check on `tahub-stg-backups`: `aws s3api get-bucket-lifecycle-configuration … jq -e '[.Rules[] \| select(.Expiration.Days != null)] \| length == 1 and (…Prefix) == "daily/" and .[0].Expiration.Days == 45'`. T-059 runs it on `tahub-prod-backups`, and the release checklist says "backups-bucket lifecycle is `daily/` 45 days and nothing else expires there". TC-138 (l)/(m), TC-151 (j)/(k) and TC-148 (g) read the **live** staging configuration: "exactly one rule with an `Expiration` … prefix `daily/`, `Status: Enabled` and **`Expiration.Days = 45`** … fails for `Days` of 38 or less". They also state that "Scratch-storage runs and `BACKUP_DATE_OVERRIDE` runs cannot observe lifecycle expiry", and that "no assertion of this TC counts the 45-day bucket backstop toward BE-014 AC1 or BE-045 AC4". Q-057/Q-058 are unchanged |
| R3-02 (MINOR) | **RESOLVED** | ADR-0012 "Round 3 (review 3) — how `tahub-ops` knows its mode" defines two job definitions with fixed arguments: `tahub-ops` `--mode=hourly` ("Scheduler `ops-hourly` (account `tahub-scheduler-<env>`)", "**Only in the daily DB window**") and `tahub-ops-refresh` `--mode=refresh` ("the API after each committed user change", "**Yes, once per run**"). It also says: "A run started with any other argument, or none, exits 2". The rights table now has the rows "Invoker `tahub-scheduler-<env>` … `roles/run.invoker` on exactly: the `tahub-worker` service … and the `tahub-ops`, `tahub-backup` and `tahub-restore-test` jobs … **No** `run.jobsExecutorWithOverrides` or `run.developer`, no right on `tahub-ops-refresh`" and "Invoker `tahub-tasks-<env>` … `roles/run.invoker` on the `tahub-worker` service only". The API row reads "`run.invoker` on the **`tahub-ops-refresh` job** only". T-014: "start the **`tahub-ops-refresh`** job … a failed start is logged and the daily ops run catches up". TC-148 (d)/(f) have fault fixtures for an overrides role on the Scheduler account and `run.invoker` for the API on `tahub-ops`. TC-150 (g)/(h) and TC-140 assert, with a connection counter, "a `tahub-ops-refresh` run opens **exactly one** database connection … an hourly run at 01:00 ICT opens **none**". TC-132 (e) runs both jobs once without `--mode` |
| R3-03 (MINOR) | **RESOLVED** | Contract: `ParseItemSummary: … required: [id, status, createdAt, uploadedBy, version, pagesRead, totalPages]`. The `info.description` change note: "G2 review 3 (R3-03: `ParseItemSummary.pagesRead` / `totalPages` required, nullable)" |
| R3-04 (MINOR) | **RESOLVED** | (1) TEST_PLAN 11.2: "21. ~~BE-045 AC4, the 7-day boundary and the file count.~~ **Closed in rev 6 (CTO decision #21…)**". The TC-151 title reads "every dump 7 days old or older is deleted", and its rules say "every dump **7 days old or older** is deleted". The "differs from the ADR wording" clause is gone, and the rev 7 counts say "TC-001..TC-151, 151 distinct IDs". The phrase "older than 7 days" is left only in historical change-log rows. (2) ADR-0012: "The FE shows the bilingual banner of FE-020 AC7 ("Service temporarily unavailable, please try again in a minute" …; the same text as the contract's 503 convention and TC-145)" |

Summary: BLOCKER 0 · MAJOR 0 · MINOR 0. Round-3 findings: 4 RESOLVED, 0 PARTIALLY, 0 OPEN.

## New material in P2-003e / TEST_PLAN rev 6–7, checked with no finding
- **The 45-day backstop reasoning.** I argued against it and it holds.
  - Skips (`kind=skipped_quota`) are triggered only by projected egress > 90%. Month-to-date egress resets with the Neon period. A CU-hour suspension (failed runs, nothing deleted) also ends at the reset. A storage-cap hit does not stop `pg_dump`. So a legitimate stretch is ≤ 31 days.
  - I walked the resumption: last dump on day D, skipped D+1..D+31, dump on D+32. The count rule then deletes one pre-stretch dump per night, and the oldest kept object never exceeds 38 days.
  - R2 rounds expiry up to midnight and removes objects within 24 h. That only lengthens object life, and TC-138 (m) / TC-151 (k) accept an `x-amz-expiration` "45 days after its upload date (never earlier)".
  - The only stretch longer than one period is when `tahub-ops` has also stopped writing `ops/neon-usage.json`: the stale-reading rule keeps skipping, and the backup alert fires daily. The ADR names this as the backstop's purpose. It is a "job stopped working" case, not a Q-057 night, so I raise no finding.
  - Removing the backstop was rejected for a correct reason (a broken job would keep deleted data forever).
- **`tahub-ops` vs `tahub-ops-refresh`.**
  - The mode is in the reviewed job definition, and no caller holds an overrides right. That is stronger than the argument-override option I suggested, and the ADR records that option as rejected with a sound reason.
  - The API → refresh path costs one Neon wake-up per user change. The hourly job wakes Neon at most once a day (`lastRecipientRefreshDate`, with a retry after a failed window run, TC-140). So ADR-0009's CU-hour budget no longer carries up to 720 wake-ups.
  - Only the hourly job writes `alert-state.json`, including the "more than 10 Admins" email, so the two jobs do not compete for that file.
  - TC-149 (e) adds `tahub-ops-refresh` to the jobs the worker cannot start.
- **Invoker accounts.** Scheduler → job uses OAuth with `run.invoker` (the ADR cites the Cloud Run "Execute jobs on a schedule" page). Scheduler → worker and Tasks → worker use OIDC. The API needs `actAs` on `tahub-tasks-<env>` to create OIDC tasks. The deployer needs `iam.serviceAccountUser` on both invoker accounts, and TC-148 (f) has it as a non-runtime "deployer" entry. The only identity that can start a job with overrides is the CTO's staging identity, which TC-148 and T-053 use for `BACKUP_DATE_OVERRIDE` and TC-132 (e) uses for the no-mode run.
- **If-Match cache.** I checked the claim against the official source: Cloudflare's R2 S3 API compatibility page marks `If-Match`/`If-None-Match` on PutObject as implemented, "evaluated atomically against the committed bucket state" (developers.cloudflare.com/r2/api/s3/api/). The same page lists `GetBucketLifecycleConfiguration` as implemented, which the T-010/T-053/T-059 Verify lines need. The `readAt` "newest read wins" rule plus "channel sync always runs from the file as stored after the write" covers the overlap. TC-140 (iii) asserts that in every interleaving the final file and the slots hold the newer read's Admin set, including a real-R2 run on staging. A late slot sync from the losing run would at worst be stale until the next refresh, and TC-140 (iii) forbids it. An implementation detail for T-070: the very first write of `ops/alert-recipients.json` has no ETag to match, so it needs `If-None-Match: *`. TC-140's staging run will expose this if it is missed. It is not a design gap.
- **Cosmetic, below MINOR, not a finding.** Plan §11.3 still says "TEST_PLAN rev 5 (TC-001…TC-151)". The TC ID set has not changed since rev 5, so the statement is still true.

## Contract freeze
**`contracts/openapi.yaml` is ready to freeze as 1.0.0.** No open finding touches it. R3-03 is applied, and the error examples, `x-roles` and flow traceability all pass. The only change needed is bumping `info.version` from `1.0.0-draft` to `1.0.0`. After the freeze, contract changes follow the CLAUDE.md change process.

## (a) Items for the USER
None.

## (b) Fixes for agents
None required. Optional for Agent 3 at the next edit: update the "TEST_PLAN rev 5" reference in plan §11.3 to rev 7.
