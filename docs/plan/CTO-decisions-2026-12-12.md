# CTO defaults for TEST_PLAN rev 3 open points (§11.2 #12, #15–#18)

Marked "Default (CTO)" in the requirements. The user can change them at the M1.1 demo without re-planning.

| # | Question | Decision | Where |
|---|---|---|---|
| 12 | Forgive ambient calls outside any flowStep window? | No. They stay "unattributed" (the test plan's rule) | TEST_PLAN §10 |
| 15 | After a >40 MP refusal: keep thumbnails? Check pixels before upload? Message? | Keep the other thumbnails. Check before upload where the browser can read the size. The contract's IMAGE_TOO_LARGE message now includes the "normal camera mode" advice (VI/EN) | FE-020 AC6, openapi.yaml |
| 16 | Tell TA that only part of a long scan was read? | Yes: "Only pages 1–N were read; check the rest by hand" | FE-021 AC4 |
| 17 | Outage banner, Retry-After, second failure | Banner "Service temporarily unavailable, please try again in a minute"; Retry-After 60 s; one automatic retry, then error with a "Try again" button | FE-020 AC7 |
| 18 | Merge target missing or not a match | 400 VALIDATION_FAILED | BE-035 AC1 |

## Round-2 follow-ups (TEST_PLAN rev 4 §11.2 #19, #20)

| # | Question | Decision | Where |
|---|---|---|---|
| 19 | After a long skipped stretch, a forced post-deletion dump rotates out only the oldest dump; others older than 7 days may still hold deleted data | Q-058 says the 7-day rule must hold. So after a forced dump succeeds, every dump older than 7 days is deleted too (fewer than 7 may remain for a while). If the forced dump fails, nothing is deleted and Admins are alerted | BE-045 AC4, ADR-0012 |
| 20 | 503 while polling `getParseItem`; does the 2-minute rule pause? Wording for `pagesRead = 1` | Polling keeps going after a 503 and the 2-minute limit keeps counting (no pause). Notice text for one page: "Only page 1 was read; check the rest by hand" | FE-020 AC4, FE-021 AC4 |

## Test plan rev 5 follow-up (§11.2 #21)

| # | Question | Decision | Where |
|---|---|---|---|
| 21 | 7-day boundary of BE-045 AC4: ">7 days" or "≥7 days"? May there be 8 files? | Strict reading: a dump that is 7 days old or older is deleted, and there are never more than 7 dumps. ADR-0012 must match | BE-045 AC4, TC-151(c) |

## Build decisions (M1.1–M1.2)

| # | Question | Decision | Where |
|---|---|---|---|
| 22 | TC-014: invitation email cannot be sent | Keep the invited user; inviteUser answers 503 SERVICE_UNAVAILABLE (Retry-After 60, retryable); a retry gets 409 EMAIL_ALREADY_EXISTS; the UI says the user was added without email and does not auto-retry | T-014, T-019 |
| 23 | TC-109: per-IP limit on confirm attempts | None in M1: the contract has no 429 on confirmSignInLink and the TA team shares one office IP; protection is 256-bit single-use hashed tokens with 1 h expiry | T-015, TEST_PLAN TC-109 |
| 24 | Idle DB connections vs Neon suspend | Pool min 0, idle timeout 10 s, explicit in config | T-006 follow-up |
| 25 | Can the default status NEW be removed or hidden? | No: it can be renamed only; updateValueList answers 409 VALUE_IN_USE with codes ["NEW"]; the UI offers no delete/hide for it | backend.md, T-026, T-030 |
| 26 | Workflow graph: a once-per-session cached ambient call missing from a later step | Satisfied if the same test already observed it in an earlier step; still missing otherwise | WORKFLOW-GRAPH.md §6 |

User answers on 2026-12-16 (answers-log Q-061..Q-064): standard 2018 mobile prefix table; landline and foreign numbers kept as entered, not used for matching or phone search; Vietnamese status/channel labels kept as seeded; "Talent" is "Ứng viên" in Vietnamese.
