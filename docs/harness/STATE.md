# Harness board (owned by Agent 0, the CTO)

Current phase: 3 Build: M1.0–M1.4 local DONE (staging/real devices/real-CV benchmark/photo set wait for user). Repo: /Users/long/workspace/TA-Platform
Contract: 1.0.2 (2026-12-22, x-flow-steps metadata only; wire format unchanged since 1.0.0)

## Gates
| Gate | Status | Round | Review file | Date |
|---|---|---|---|---|
| G1 Requirements (M1) | PASSED | 3 | docs/review/G1-review-3.md | 2026-12-11 |
| G2 Plan + Test plan + Contract | PASSED, contract frozen 1.0.0 | 4 | docs/review/G2-review-4.md | 2026-12-12 |
| G4 Release | PENDING | 0 | – | – |

## Milestones
| ID | Name | Status | G3M |
|---|---|---|---|

## Tasks
Status values: TODO · IN_PROGRESS · IN_REVIEW · DONE (verified by the CTO) · BLOCKED · NEEDS_DECISION

| Task | Owner | Covers | Status | Evidence (re-run by CTO) | Date |
|---|---|---|---|---|---|
| T-001 | backend-engineer | NFR-001, NFR-002 | DONE | clean clone: install, lint, typecheck, build, unit, boundary check | 2026-12-12 |
| T-003, T-061, T-065 | backend-engineer | BE-041, NFR-001, NFR-005 | DONE (T-065 image scan waits for T-010) | contract lint/selftest/gen/check-apps, 55 unit tests, scan selftest, scan:deps | 2026-12-12 |
| T-005, T-006 | backend-engineer | BE-041, BE-040, BE-001, BE-013, NFR-005, NFR-008, INT-013 | DONE (migrate deploy on PG17 to prove in CI) | 183 backend tests, DB int 18/18 on PG16, audit_log append-only checked by CTO | 2026-12-13 |
| T-002 | backend-engineer | NFR-001, NFR-002, NFR-005 | DONE | hooks:selftest 5/5 | 2026-12-13 |
| T-009 | backend-engineer | NFR-001, BE-041, NFR-005 | DONE locally (GitHub runs wait for the repo) | actionlint, fast-job steps on fresh clone, guards | 2026-12-13 |
| T-015, T-020 | backend + frontend | BR-004, BE-002, BE-003, FE-001, INT-001/002/011/012 | DONE | 237 unit + 101 int; M1.1 e2e 28 passed; graph M1.1 gate PASS | 2026-12-15 |
| T-018 follow-up | frontend-engineer | E2E ids | DONE | – | 2026-12-14 |
| T-071 | test-planner | TC-019 | BLOCKED (HITL: real phones + staging) | – | 2026-12-15 |
| T-021, T-022…T-031, #24, #25, #26 | all | M1.2 (BE-010…BE-014, BE-020, FE-010…FE-012, FE-030, FE-040, INT-004/005/010) | DONE | 351 BE unit, 293 int, 186 FE; fresh-DB e2e 48 passed; graph M1.2 gate PASS (artifact published) | 2026-12-16 |
| T-032, CR1, T-033…T-041, T-062, T-064, T-069, #27–#30 | all | M1.3 (BE-030…BE-035, BE-042/043, FE-020/021, INT-006, INT-014) | DONE locally (R2, Cloud Tasks, image/HEIC, WebKit, real-CV benchmark, photo set wait for HITL) | 444 int; fresh-DB e2e 69 passed; graph M1.3 gate PASS; benchmark 100/98.8/0 | 2026-12-18 |
| T-043…T-047 | all | M1.4 (BE-033…BE-035, FE-021…FE-023, INT-007, INT-008) | DONE locally (redone after the workspace loss) | 467 int, 253 FE; fresh-DB e2e 93 passed; graph M1.4 gate PASS | 2026-12-22 |
| T-010, T-067, T-068, T-058 | backend / test-planner | M1.0 | BLOCKED (HITL: user accounts, IT DNS) | – | 2026-12-13 |
| T-013 | test-planner | M1.1 | DONE | M1.1 specs; now green against T-015 | 2026-12-15 |
| FU-001, T-016, T-014, T-017 | backend-engineer | BE-001, BE-002, BE-040, NFR-005 | DONE | 226 unit + 61 int tests | 2026-12-13 |
| T-018 | frontend-engineer | FE-001, FE-002 AC1–AC4, INT-001/002/012 | DONE (E2E part waits for T-013 specs + T-015) | 72 FE tests, fresh typecheck, smoke e2e, INT-012.1 VERIFIED | 2026-12-13 |
| T-019 | frontend-engineer | FE-003, BR-001, INT-003 | DONE | 94 FE tests; E2E INT-003 green | 2026-12-15 |
| T-007, T-012, T-008 | frontend-engineer | NFR-007, NFR-008, BR-005, FE-001, FE-002 AC4, FE-020 AC7 | DONE | FE build, 42 FE + 21 edge tests, i18n:check, boundaries, guard:repo | 2026-12-12 |
| T-063, T-066 | test-planner | NFR-005, TC-120 | DONE | synthdata tests + determinism, fixtures:verify, guard tests, guard pass + planted fail | 2026-12-12 |
| T-004 | test-planner | BE-041, NFR-001, INT-001…014 | DONE | 60 tests, byte-identical runs, consistency OK | 2026-12-13 |
| T-011 | test-planner | NFR-008, FE-002 AC5, BE-041, INT-013 | DONE (mobile-safari NOT RUN until CI) | e2e @smoke 5 passed on 2 Chrome projects; INT-013.1 VERIFIED | 2026-12-13 |

## Decisions waiting for the user
| ID | Question | Recommended | Raised by | Date |
|---|---|---|---|---|
