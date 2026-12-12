# TA Talent Hub: Requirements

Owner: Agent 1 (requirements-analyst). Status: **M1 · G1 PASSED with conditions cleared (round 3)** (2026-12-11; fixes for docs/review/G1-review-2.md). Later milestones (jobs, matching, Zalo, folder-migration scripts) are still being grilled.

## §0 Original request from the user (verbatim, source tag `USER-ORIGINAL`)

> As a talent acquisition (TA) team, I wanted to make a plan to build a system that will have the following feature:
> - Manage the talents.
> - Clean the talent data by getting data from google sheet to store it into database.
> - Manage the jobs.
> - search the talent by doing the filter to calculate the matching between job and talent.
> - Allow the TA take the photo, upload CV of talent, then the application will parse as a Talent information to store into databases by get approval of TA.
> - Integrate with Zalo to send the message and manage the reply of user to know the talent status to be available for Job.
> - the app will be host as website.
> - select the techstack to be faster to maintenance and deploy.
> - plan to deploy on hosting free and expand to use the premium hosting later. Target to manage 10000 talents at quite beginning time. And expand to manage 20000 in future.

> The app will separate for Backend services and frontend applications.

## §1 Scope

### Milestone 1 (this draft)
Sign-in/sign-out and users · talent profiles (create, view, edit, list, simple search, consent, review status) · positions catalogue and value lists · CV upload / multi-page phone photos → no-AI parse → TA approval · FAILED parses with reasons → manual entry · possible-duplicate review · Vietnamese/English UI · free-tier usage indicator · deployment on free hosting.
Not in M1: bulk export and audit-log viewer (BE-003), discard/retry of FAILED items (Q-038), migrated data (later).

### Later milestones (not in M1; grilling continues)
| Item | Source | Status |
|---|---|---|
| Folder migration scripts (4,851 CVs + sheets) | Q-027 | After FE + BE work; rules decided in Q-009–Q-021 |
| Job management | USER-ORIGINAL | Not yet grilled |
| Filters + job–talent match score | USER-ORIGINAL | Not yet grilled |
| Zalo messaging and reply handling | USER-ORIGINAL | Not yet grilled |
| AI parser plug-in | Q-030 | Later, optional |
| Premium hosting move | USER-ORIGINAL | Later |

### Out of scope (decided)
Hiring-manager and talent logins (Q-001) · bank account, social-insurance and eyesight data (Q-009) · hobbies (Q-028, data-discovery §2).

## §2 Business requirements (BR-)

| ID | Requirement | Source |
|---|---|---|
| BR-001 | Only TA team members sign in; two roles: Admin and Recruiter | Q-001, Q-002 |
| BR-002 | Admin-only: manage user accounts, Zalo/system settings, bulk export of talent data, permanent deletion of talent data. Recruiters do all daily work | Q-002 |
| BR-003 | One shared talent pool: every recruiter sees and edits every talent and job; each talent shows an owner and an edit history | Q-003 |
| BR-004 | Sign-in by email magic link, only for emails an Admin has invited | Q-004, Q-005 |
| BR-005 | UI in Vietnamese and English, user-switchable, Vietnamese by default | Q-006 |
| BR-006 | TA can upload a CV or take a photo; the app parses it into talent information, stored after TA approval | USER-ORIGINAL, Q-016 |
| BR-007 | A parse with any issue is marked FAILED with its exact reason, and TA reviews it | Q-016, Q-017, Q-018, Q-021 |
| BR-008 | A CV whose phone or email matches an existing talent goes to a possible-duplicate list; TA chooses merge or keep separate | Q-019 |
| BR-009 | The parser uses no AI service now (rules + OCR) and must be replaceable by an AI parser later | Q-029, Q-030 |
| BR-010 | Talent data follows the proposed structure (one talent, many applications; contacts, experience, education, skills, items; provenance) | Q-028, data-discovery §2/§4 |
| BR-011 | Positions catalogue seeded from the confirmed folder codes | Q-011 |
| BR-012 | Applicant consent is recorded per talent; for uploads the source defaults to the job portal's terms | Q-036 |
| BR-013 | New uploads: approval gates storage. Migrated data (later milestone): stored at once as `unchecked`; approval marks it `checked` | Q-039, Q-012, Q-014 |
| BR-014 | A paper CV photographed as several pages becomes one CV | Q-041 |
| BR-015 | Application statuses and channels use the agreed lists (Admin-editable); provinces use the post-2025 official list | Q-043 |

## §3 Non-functional requirements (NFR-)

| ID | Requirement | Source |
|---|---|---|
| NFR-001 | Backend and frontend are separate applications | USER-ORIGINAL |
| NFR-002 | Backend: TypeScript / NestJS. Frontend: React / Next.js | Q-022, Q-023 |
| NFR-003 | Free hosting: frontend and CV files on Cloudflare; backend on Google Cloud Run (Singapore); free Postgres (e.g. Neon) | Q-024, Q-026 |
| NFR-004 | Capacity: 10,000 talents at start, 20,000 later, without redesign | USER-ORIGINAL |
| NFR-005 | Personal data: store only recruitment data (no bank, social-insurance, health, hobbies) (Q-009, Q-028); CV files private (Default (Agent 1)) | Q-009, Q-028 |
| NFR-006 | p95 list/search < 1 s at 20,000 talents; parse result within 60 s (p95); daily database backup kept 7 days; max upload 10 MB | Q-033 |
| NFR-007 | Frontend is a static, client-rendered app (no server-side rendering), so it fits Cloudflare's free plan (10 ms CPU per request) | Q-024, Q-026 (G1-07) |
| NFR-008 | Sign-in and upload work on iPhone Safari and Android Chrome without a custom domain: all API calls and the session cookie use one origin (no third-party cookies); file bytes go to and from storage through short-lived signed URLs | Q-040 (G1-06, G1-28) |
| NFR-009 | Neon database in the Singapore region, next to Cloud Run | Q-026 (G1-12) |

## §3b Risks

| ID | Risk | Owner | Gate | Source |
|---|---|---|---|---|
| R-001 | Migrating all years (2019–2026) without a consent step may breach PDP Law 91/2025 Art. 25 | User + legal/HR | Migrated data goes live only after written legal/HR confirmation; migrated talents start with consent `unknown` | Q-010, Q-037 |
| R-002 | FAILED items that can't be resolved by hand (unreadable or non-CV files), and PARSED drafts nobody approves, keep their files (personal data) indefinitely, because M1 has no discard | User | **Accepted by the user 2026-12-11** (Q-045); revisit with the later auto-fill solution | Q-038, Q-045 |
| R-003 | Offshore hosting (Singapore, Cloudflare): the transfer impact assessment and vendor data agreements are stated as already handled by the company; who handles them was not stated | User / company | Name the owner before go-live | Q-042 |
| R-005 | Sign-in emails need the company email domain verified in Resend (company IT adds DNS records); without it no invited user receives a link | User + company IT | Go-live (and first real-user test) blocked until verified | Q-044 |
| R-004 | Free-tier headroom at 20,000 talents (Neon 1 GB storage, 5 GB egress, 100 CU-hours; R2 10 GB; all limits configurable, Q-053) | CTO | Usage indicator warns at 80% → premium move | NFR-004, BE-044 |

## §4 Index
- Backend: [`backend.md`](backend.md) · Frontend: [`frontend.md`](frontend.md) · Interactions: [`interactions.md`](interactions.md) · Machine-readable flows: [`flows.yaml`](flows.yaml) · Glossary: [`/CONTEXT.md`](../../CONTEXT.md)

## §5 Coverage checklist (M1 view)

| # | Item | Status |
|---|---|---|
| 1 | Talent management | M1: resolved (Q-003, Q-028) |
| 2 | Sheet → database cleaning | Rules resolved (Q-007, Q-009–Q-015); build after M1 (Q-027) |
| 3 | Job management | Open (later milestone) |
| 4 | Search, filter, match score | M1: simple search only; matching open |
| 5 | Photo / CV → parse → approval | M1: resolved (Q-016–Q-021, Q-029, Q-030) |
| 6 | Zalo | Open (later milestone) |
| 7 | Hosting | Resolved (Q-024, Q-026) |
| 8 | Stack, BE/FE separation | Resolved (Q-022, Q-023) |
| 9 | Scale | Resolved (USER-ORIGINAL, Q-033) |
| 10 | Users and roles | Resolved (Q-001–Q-005) |
| 11 | Personal data | M1 resolved (Q-009, Q-036, Q-042); risks R-001…R-003 |
| 12 | UI language, devices | Language resolved (Q-006); phone camera implied by USER-ORIGINAL |
| 13 | Notifications, audit, reports | Edit history resolved (Q-003); rest open |
| 14 | Migration and go-live | Rules resolved; schedule open |
| 15 | BE↔FE interaction | M1 resolved in interactions.md (one origin, background parse, polling) |

## Open questions blocking M1 sign-off
None. Q-031…Q-043 are answered (answers-log.md). Items tagged **Default (Agent 1)** in backend.md and frontend.md are listed for confirmation at G2.
