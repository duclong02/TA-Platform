# Open questions (Agent 1 appends; resolved questions move to answers-log.md)

_Batch 1 (Q-001…Q-007) answered: see answers-log.md._

## Batch 2
### Q-008 Source Google Sheet(s): structure
Why it matters: talent fields, cleaning rules and duplicate rules (checklist items 1–2) must come from the real data, not guesses.
Ask: link(s) to the sheet(s), or the header row plus a few rows with fake values; how many sheets/tabs and roughly how many rows.
Recommended: share the link so the columns and value formats can be read directly (read-only; no personal data copied into the repo).
Depends on: Q-007

## Batch 3 (from data discovery, docs/research/data-discovery.md)
_All of batch 3 resolved (Q-009..Q-021, see answers-log.md)._
### Q-009 Sensitive data in the source files
Why it matters: the sheet "Cập nhật Số TK UV" holds bank account and social-insurance numbers; one form holds eyesight (health) answers. PDP Law 91/2025 applies.
Options: A) Do not migrate them  B) Migrate into a separate restricted area  C) Migrate with everything else
Recommended: A: not needed for recruitment; onboarding/payroll data belongs in HR systems.
Depends on: none
### Q-010 Which years of CVs to migrate
Why it matters: 2019–2026 files; Art. 25 requires deleting non-hired applicants' data unless they agreed otherwise; the sheets show the consent columns empty.
Options: A) Last 2 years only  B) All years, then ask old candidates for consent  C) All years as-is
Recommended: decide with counsel; technical default = A plus a consent campaign.
Depends on: Q-009
### Q-011 Position codes in folder names
Why it matters: folders like CV / CVCC / QLN / NV / KTSX / KHNVL map CVs to positions and levels.
Ask: a list of code → meaning (level and department).
Depends on: none
### Q-012 Approval rule for the bulk migration
Why it matters: TA approval per CV was required for new uploads; ~4,650 unique historic CVs.
Options: A) Approve every CV  B) Auto-accept high-confidence parses as "unreviewed", review the rest  C) Import as searchable drafts, approve when a talent is first used
Depends on: Q-010
### Q-013 Column meanings of the Facebook/Google-Form sheet
Why it matters: no header row; columns shift between form versions.
Ask: the form's questions (or a copy of the form).
Depends on: Q-009

## Batch 5 (M1 sign-off)
### Q-031 Email service for magic links
Why it matters: BE-002 cannot send links without one. Options: free tiers of Resend / Brevo / Amazon SES, or the company's SMTP server.
### Q-032 Sign-in link lifetime and session length
Recommended: link valid 15 min, single use; session 8 h of inactivity, max 7 days.
### Q-033 Performance, backup and file-size targets
Recommended: list/search < 1 s at 20,000 talents; parse result < 60 s; daily backup; max upload 10 MB.
### Q-034 Talent owner rule
Recommended: owner = the user who created/approved the talent; any user can reassign; change recorded in history.
### Q-035 Duplicate check on manual entry
Recommended: same possible-duplicate rule as uploads (Q-019).
_Batch 5 resolved (Q-031..Q-035, see answers-log.md)._

## Batch 6 (from G1 review round 1: docs/review/G1-review-1.md)
Q-036 consent on new uploads (G1-01) · Q-037 R-001 legal owner + go-live gate (G1-02) · Q-038 Discard/Retry for FAILED and abandoned drafts (G1-03) · Q-039 "unchecked" status for migrated talents (G1-04) · Q-040 company domain for FE + BE (G1-06) · Q-041 multi-page photo capture (G1-08) · Q-042 cross-border assessment / DPA owner (G1-12) · Q-043 value lists: application status, channel, province list (G1-13)
