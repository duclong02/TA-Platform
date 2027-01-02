# CTO decisions, 2026-12-23 to 2026-12-27

Continues `CTO-decisions-2026-12-12.md` (#22–#30). Each line: number, decision, why, where it lands.
User answers in the same period are in `docs/requirements/answers-log.md` (Q-065–Q-068).

| # | Decision | Why | Lands in |
|---|---|---|---|
| 31 | Contact indexes: plain btree plus GIN trigram (migration 0008), `text_pattern_ops` dropped | Prisma cannot round-trip `text_pattern_ops`; CI `migrate diff` failed | ADR-0014 |
| 32 | Backend image base is Debian 13 trixie (`node:24-trixie-slim`), not bookworm | bookworm left 7 of 8 Critical CVEs unfixed; trixie is current stable | ADR-0011, T-036 |
| 33 | vips HEIC child runs under the 768 MiB RSS watchdog instead of `--as`; `VIPS_BLOCK_UNTRUSTED=1` for isolated vips children | 40 MP HEIC peaked at 79% of the `--as` limit on bookworm (rule: < 70%); untrusted loaders unreachable from uploads | ADR-0011 |
| 34 | Nightly: image scan runs after the benchmark upload; benchmark builds the backend first | a failed scan stopped the benchmark from measuring | `nightly.yml` |
| 35 | The deploy account keeps `run.developer` on the two ops jobs, the only allowed overrides right | CI must update their image; `iam:check` names it as the one exception | ADR-0012 rights table, `expected-rights.json` |
| 36 | Extra secret `tahub-smoke-<env>` (proxy key only) for the staging smoke | the smoke step needs the key and nothing else | ADR-0012, T-010 |
| 37 | No session/token pepper | sign-in and session tokens are 256-bit random; SHA-256 without pepper is enough; no code read it | ADR-0012 api row, TC-148 |
| 38 | api max instances 3 (worker stays 3); both services gen2 | cost cap on the public service; isolation needs gen2 (jobs are gen2 only) | T-010, `70-run.sh` |
| 39 | Database sessions are UTC: role and database defaults (migration 0011) and `-c TimeZone=UTC` on the app pool | the pg adapter shifts `timestamptz` by the session offset without converting | ADR-0012, T-010 |
| 40 | Usage page at `/admin/usage`; the delete confirmation phrase is the frontend's choice, shown in the dialog (`xóa` / `delete`) | not fixed by any document | T-050, T-052 |
| 41 | Permanent delete: storage deletes inside the DB transaction; failure rolls back, 503, retry finishes; no outbox | TC-040 and INT-009: never report deleted while a file remains | T-049 (replaces the outbox text) |
| 42 | `backup_runs` keeps `raw_bytes`, `kept_bytes`, `write_marker`, `table_rows`; the restore test needs every table count equal and at least one user; backup jobs have no retries | Agent 5's reading where the plan was silent | T-053 |
| 43 | Ops: an outage ends after 24 h with no 503 signal (an "unreachable" one also once the database has been read since); Cloudflare and Monitoring read failures mailed once a day; Admins fill alert slots from 01 | documents silent | T-070 |
| 44 | 5xx policy over 1 h, excluding 503; parse duration from upload completion to result; the backup policy also covers restore-test and crashed jobs; "queue retries" = attempt > 1 | documents silent | T-054 |
| 45 | An outage starts after `db_unavailable` on 3 distinct minutes within 10, or at once on `db_quota_suspended` | one transient 503 mailed every Admin (G3M R1-10) | ADR-0012, TC-136 |
| 46 | A stale `ops/neon-usage.json` (> 3 h) alerts like a missing one, but the backup guard still counts the stale reading plus real dumps since | treating it as missing would weaken the 90% guard | ADR-0012, T-053 |
| 47 | A database outage does not fail `tahub-ops` (hourly); it logs `db_unavailable` and the step exits 0 | Admins get only the single outage mail. Known consequence: an unreachable database with no API traffic sends no outage mail | ADR-0012, T-070 |
| 48 | Storage drift alerts only above max(1 MiB, 0.5% of recorded CV bytes) on two consecutive ICT days | one orphan object would mail every Admin daily (G3M R2-01) | T-051, T-054 |
| 49 | The ops refresh mode handles a database outage like the hourly mode (#47) | G3M R2-02 | T-070 |
| 50 | No manual `cv_files` edit to silence the drift alert; a lost CV file is uploaded again from the talent | a faked size would make the record lie | `docs/runbooks/database-backup.md` |
| 51 | M1.5 is DONE locally; its staging-only evidence becomes staging exit items (TC-099 on staging, TC-132, TC-148/TC-149/TC-150 live, TC-138 (l)(m), TC-151 (j)(k), TC-047, T-054 fault injection, T-059 rollback rehearsal). The T-053 forced-dump failure cases are proven by the local/CI job specs, not on staging | staging hooks are refused there by design (G3M R1-03) | plan §M1.5, STATE.md |
| 52 | TC-125 (budget test notification) and the staging part of TC-140 join the #51 staging exit list | neither can run locally | TEST_PLAN 5.2.1 |
| 53 | The PostgreSQL 17 server stays in the one shared image for now (restore test); revisit before production: separate job image (ADR-0011 option C) | one image keeps CI and deploys simple on the free tier; the server is not started by the api or worker | ADR-0011 round 4, G4 checklist |
| 54 | The deploy account also has run.developer on the backup and restore-test jobs; main.yml updates all four job images with the services | their image would otherwise drift from the services | ADR-0012 rights table, expected-rights.json, main.yml |
| 55 | `tahub-smoke-<env>` exists in production too (production smoke after deploy) | same smoke step after each production deploy | ADR-0012, 50-secrets.sh |
| 56 | The deploy account gets `roles/iam.serviceAccountUser` on `tahub-backup-<env>` (needed to update the backup jobs, #54). Accepted risk: CI on `main` could run code as the backup identity | the WIF binding allows only `main`, which can already deploy any api code; branch protection is the control | ADR-0012 rights table, TC-148 |
| 57 | Local Web Vitals evidence is the HTTP/2 run; TC-116 stays gated on staging (Cloudflare serves HTTP/2) | the local wrangler dev serves HTTP/1.1 only | T-075, TEST_PLAN TC-116 |
| 58 | The production WIF provider also requires `assertion.environment=='production'`; staging stays repository + main | otherwise any workflow on main could act as the production deploy account without approval | T-059, 40-wif.sh, expected-rights.json |
