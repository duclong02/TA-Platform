# Backend requirements (BE-): Milestone 1 · round 3

Owner: Agent 1. Stack: NestJS on Google Cloud Run (Singapore), Postgres (Neon, Singapore region), private files on Cloudflare R2 (NFR-002/003).
Tags: **Source** = user's words (§0 or a Q-ID). **Default (Agent 1)** = a reasoned default the user has not stated. It is listed for confirmation at G2 and can be changed without re-grilling.

## Users and access

### BE-001 Invite-only users
Priority: MVP · Source: Q-001, Q-002, Q-005
Statement: An Admin creates a user with email, display name and role (Admin | Recruiter). Only invited, active users can sign in. The first Admin is created at install from configuration (Default (Agent 1), needed because sign-up is invite-only). There is always at least one active Admin (Default (Agent 1)).
- AC1 Given an Admin, when they invite `a@x.com` as Recruiter, then a user exists with that role and status `invited`.
- AC2 Given a Recruiter, when they try to invite, change a role or deactivate, then the request is rejected (403).
- AC3 Given a deactivated user, when they request a link or call the API, then access is refused.
- AC4 Deactivating or demoting the last active Admin is rejected.
- AC5 Recruiters can read the full user list (names, emails, roles), e.g. for the owner picker; only Admins can change it (Q-051).

### BE-002 Magic-link sign-in
Priority: MVP · Source: Q-004, Q-005, Q-031, Q-032 · Depends on: BE-001
Statement: A user enters an email. If it belongs to an active invited user, a single-use sign-in link valid for **1 hour** is emailed through **Resend** (Q-031). The session ends at the end of the working day (Q-032: "1 working day"); the exact cut-off time is a Default (Agent 1): 23:59 Asia/Ho_Chi_Minh, or 12 h after sign-in, whichever is first. The link is consumed only when the user confirms on the sign-in page, not on the first GET, so email link scanners don't use it up (Default (Agent 1)). Link requests are rate-limited per email and per IP (Default (Agent 1): 5 per email per hour, 20 per IP per hour; the client IP is taken from the header set by the Cloudflare forwarder), to protect the free email quota. Emails are sent from the **company email domain**, verified in Resend by company IT adding its DNS records (Q-044); this is a go-live dependency (R-005).
- AC1 Given an invited email, when a link is requested, then exactly one email is sent, and confirming the link signs the user in once.
- AC2 Given an email that is not invited, then no email is sent and the response is identical to AC1.
- AC3 Given a link older than 1 hour or already used, then sign-in fails with `LINK_INVALID`.
- AC4 Given a session, after 23:59 local time (or 12 h), the next API call returns 401.
- AC5 A 6th request for the same email within an hour sends no email and returns the same response.
- AC6 Sign-out ends the session immediately.
- AC7 Sign-in emails are sent from an address on the verified company domain and are delivered to an invited address that is not the Resend account owner.

### BE-003 Role enforcement on the server
Priority: MVP · Source: Q-002
Statement: Admin-only actions (user management, system settings, bulk export, permanent deletion) are enforced by the backend. **Bulk export and an audit-log viewer are not in M1** (Default (Agent 1): no M1 screen needs them; the BR-002 permission is reserved for when they are built).
- AC1 Every admin-only endpoint returns 403 for a Recruiter session.

## Talents

### BE-010 Talent data model
Priority: MVP · Source: Q-028, Q-036, Q-037, Q-039, Q-043, data-discovery §2/§4
Statement: Store talents with: full name, headline, summary, birth date (+ precision: day | month | year), gender (male | female | unspecified), province (official list after the 2025 merger, Q-043), ward/district text as written, location text as written, self-introduction text, source channel, owner, **consent status** (`given` | `unknown` | `withdrawn`), **review status** (`checked` | `unchecked`), version (for concurrency), and provenance per field. Related records:
- contacts: type phone | email, normalised value, primary flag
- experiences: company, title, start month, end month, date precision, is current, bullets
- educations: level enum, school, major, start, end
- skills: raw text, canonical skill, category hard | soft | tool | language, level
- items: certificate | award; name, issuer, year
- **consents**: purpose (`recruitment`), source (`job_portal` | `email` | `form` | `other`), granted date, withdrawn date, evidence note (Q-036, data-discovery §4)
- applications: position, applied date, channel, status, CV file

Application **status** values: New, Not decided, Not suitable, Interview, Offer, Hired, Withdrawn. **Channel** values: Facebook, Chợ Tốt, TikTok, LinkedIn, Referral, Job portal, Other. Admins can edit both lists (Q-043). Each value has a Vietnamese and an English label; a value already in use can be renamed or hidden but not deleted (Default (Agent 1)). Provinces: seeded with the official post-2025 list (Q-043). The default status **New** can be renamed but never removed or hidden (CTO decision #25; the API answers 409 VALUE_IN_USE).

**Consent rules** (Q-036; details Default (Agent 1)):
- Approving an upload, or creating a talent manually, records a consent with the chosen source (default "Job portal"), and sets consent status `given`.
- TA can record a withdrawal (date + note). This sets status `withdrawn` and shows a banner on the talent. Deleting the data stays an Admin decision (BE-014); there is no automatic deletion in M1.
- `unknown` is used only for migrated talents (later milestone, Q-037).
- AC1 A talent can hold several of each related record.
- AC2 There is no field for hobbies, bank account, social-insurance or health data (NFR-005).
- AC3 Talents created from an approved new upload have review status `checked`. The field exists so the later migration can create `unchecked` talents (Q-039).
- AC4 Recording a withdrawal sets consent status `withdrawn` and keeps the history.
- AC5 A status value used by an application can be hidden but not deleted. The province picker lists the official post-2025 provinces.

### BE-011 Contact normalisation
Priority: MVP · Source: derived from Q-019 (matching by phone/email needs one canonical form) and Q-033 (search) · Rules from build-plan-report "Data cleaning notes"
Statement: Phones are stored in E.164 (+84…) after removing spaces/dots/leading `'`, restoring a lost leading 0, and converting the 2018 legacy 11-digit mobile prefixes. Emails are trimmed and lower-cased. All text is Unicode NFC.
- AC1 `0901 234 567`, `901234567` and `+84901234567` normalise to the same value.
- AC2 A legacy `0162xxxxxxx` number normalises to `+8432xxxxxxx`.
- AC3 Decomposed (NFD) `Nguyễn` is stored as NFC.

### BE-012 Talent create / read / update
Priority: MVP · Source: USER-ORIGINAL, Q-003, Q-034, Q-035
Statement: Any signed-in user can create, view and edit any talent. Every change is recorded in an edit history (who, when, field, old → new). The owner is the user who created or approved the talent; anyone can reassign it, and the change is recorded (Q-034). Creating a talent by hand runs the possible-duplicate check (Q-035, same as BE-035). Updates carry the version they were based on; a stale version is rejected (409 `VERSION_CONFLICT`) (Default (Agent 1), because the pool is shared, BR-003).
- AC1 A Recruiter edits another recruiter's talent → saved; history shows the editor.
- AC2 Reassigning the owner is recorded in history.
- AC3 Two users save the same talent from the same version → the second gets 409.
- AC4 A manual create with an existing phone/email returns the possible duplicates and requires a merge / keep-separate decision.

### BE-013 Talent list and simple search
Priority: MVP · Source: USER-ORIGINAL, Q-033
Statement: Paginated list sorted by last update, filterable by review status; keyword search on name (with or without diacritics, including `đ`), phone and email.
- AC1 `nguyen van a` finds `Nguyễn Văn A`. `duc` finds `Đức`.
- AC2 A phone in any BE-011 format finds the talent.
- AC3 With 20,000 talents, p95 list/search response < 1 s, measured at the API (Q-033).

### BE-014 Permanent deletion (Admin)
Priority: MVP · Source: Q-002, NFR-005
Statement: Only an Admin can permanently delete a talent. This deletes its contacts, related records, consents, applications, CV files in storage, linked parse items, and the old/new values in its edit history. The audit log keeps action, talent ID, actor and time only.
- AC1 After deletion, none of the talent's personal data remains in the live database or file storage. The audit entry exists with ID only. Daily backups that still contain the data expire within 7 days (BE-045).

## Positions

### BE-020 Positions catalogue
Priority: MVP · Source: Q-011 (codes). Editing: Default (Agent 1)
Statement: A position = level code + department code + free title. Seeded with the confirmed codes: levels CV, CVCC, NV, GS, QL, QLN, KY SU; departments KHNVL, KHNLSX, KHDN, KDTT, KDS, KTQT, KTSX, C&B, ATMT, ATLĐ, XLDL, KCS, TK3D, with their meanings. A position may have no department code ("unmapped", e.g. folder names like "QL KHO VẬN") and carries the free title. Admins can add or edit positions.
- AC1 The seed contains every code and meaning in answers-log Q-011.
- AC2 A position with a free title and no department code can be created.

## CV upload and parsing

### BE-030 CV upload
Priority: MVP · Source: USER-ORIGINAL, Q-016, Q-033, Q-036, Q-041
Statement: Accept PDF, DOC, DOCX and photos (JPEG, PNG, HEIC) (file types: Default (Agent 1), from the source-folder mix and phone cameras), max **10 MB per uploaded file, i.e. per photo** (Q-033). The combined multi-photo PDF is limited by the page limit, not by 10 MB (Default (Agent 1)). Several photos taken in one capture session (Q-041) are submitted together and combined, in TA's order, into **one PDF = one CV file** before parsing (page limit Default (Agent 1): 10). Photos over 40 megapixels are refused (Q-055). Photos are downscaled/compressed before storing (Default (Agent 1), for free-storage headroom, G1-16). Bytes are uploaded to a private **incoming** area using a short-lived signed upload URL limited to 10 MB. Only after `completeCvUpload` checks the real type (magic bytes) and computes the SHA-256 does the file become a CV file (Default (Agent 1), G1-27). Incoming objects are deleted when the check rejects them, when the file is a duplicate, and when an upload is not completed within 24 hours. The upload records consent: source defaults to "Job portal" (Q-036), and TA can change it.
- AC1 Uploading a file whose SHA-256 already exists creates no new parse item; the response points to the existing item or talent.
- AC2 Files are only downloadable through short-lived signed links for signed-in users.
- AC3 An upload over 10 MB is rejected: by the signed upload URL if the storage supports a size condition, otherwise at `completeCvUpload`, which deletes the incoming object (to be settled in Agent 3's upload ADR). A file whose real type isn't in the list is rejected at completion and its incoming object deleted; it never becomes a CV file.
- AC5 After a duplicate upload or an abandoned upload (24 h), no incoming object remains.
- AC4 Three photos submitted as one capture become one CV file with 3 pages in the chosen order.

### BE-031 No-AI parser behind an interface
Priority: MVP · Source: Q-029, Q-030
Statement: Parsing uses:
- text extraction from the PDF text layer; DOC/DOCX are converted to PDF; HEIC is converted to JPEG;
- OCR (Tesseract, Vietnamese + English) for photos and pages with no text layer;
- rules that find name, phones, emails, birth date, address and the sections (experience, education, skills, certificates).

The parser sits behind one interface (`parse(file) → ParseResult`), so an AI parser can replace it by configuration (Q-030 "AI option later").
- AC1 Real-CV benchmark: the same 300 randomly sampled real CVs from the source folder, run locally; only aggregate numbers are kept in the repo. Results:
  - phone or email found ≥ 95%,
  - name + contact found ≥ 85%,
  - FAILED ≤ 12%.

  (Baselines from Q-030; the thresholds are a Default (Agent 1).)
- AC2 Photo benchmark: 20 phone photos of printed synthetic CVs. Phone or email found ≥ 80% (Default (Agent 1)).
- AC3 A second parser implementation can be selected by configuration only.

### BE-032 Parse statuses and FAILED reasons
Priority: MVP · Source: Q-016, Q-017, Q-018, Q-021, Q-033
Statement: A parse item ends as `PARSED` (draft waiting for approval) or `FAILED` with reason codes:
- `FILE_UNREADABLE`: corrupt or password-protected file, or OCR produced fewer than 30 readable words or a mean confidence below 50 (thresholds Default (Agent 1)).
- `PARSER_ERROR`: crash, or still `PROCESSING` after **5 minutes** (Default (Agent 1)).
- `NAME_MISSING`.
- `CONTACT_MISSING`: no phone and no email.
- `FILE_TOO_LONG`: a PDF with more than 20 pages (Q-052).

A time or memory limit hit while reading a file ends `FILE_UNREADABLE` with no retry. If OCR runs out of time on a long scan, the draft is built from the pages read so far (Q-056).

Each reason has a VI/EN message. The result is ready within 60 s of upload for 95% of files (Q-033).
- AC1 A password-protected PDF → `FAILED` / `FILE_UNREADABLE`.
- AC2 A readable CV with no phone and no email → `FAILED` / `CONTACT_MISSING`.
- AC3 An item still `PROCESSING` after 5 min → `FAILED` / `PARSER_ERROR`. Nothing partial is stored as a talent.
- AC4 A 21-page PDF → `FAILED` / `FILE_TOO_LONG`.

### BE-033 Approval of a parsed draft
Priority: MVP · Source: USER-ORIGINAL, Q-039
Statement: For new uploads, a `PARSED` draft becomes talent data only when a TA user approves it, after optional edits (approval gates storage). Approving creates (or merges, per BE-035) the talent with review status `checked`, the consent record and an application linked to the CV file. Migrated data follows a different rule (stored as `unchecked`; Q-039) and is out of M1 scope. Approval uses the draft's version; a second approval of the same draft gets 409.
- AC1 Before approval the draft is not in the talent list.
- AC2 After approval, the talent, consent and application exist; provenance says "CV parse, approved by <user>".

### BE-034 FAILED items: manual entry only (M1)
Priority: MVP · Source: Q-020, Q-038
Statement: For a `FAILED` item, TA fills the talent form by hand while viewing the file (when it can be opened). Saving creates the talent and application and marks the item `RESOLVED_MANUALLY`. **No discard, retry or replace in M1** (Q-038). Items that can't be resolved stay listed with their reason, and their files are kept. A later solution will auto-fill the form from the file for an Admin to correct (Q-038), so the item stores the file reference in a way a future parser can re-read. Residual risk R-002 (see REQUIREMENTS.md).
- AC1 The FAILED list excludes resolved items.
- AC2 An item whose file can't be opened shows "file cannot be previewed" plus its reason, and the empty form is still available.
- AC3 If the entered phone/email matches existing talents, saving is blocked until TA chooses merge or keep separate (BE-035).
- AC4 If another user already resolved the item, saving returns 409 `VERSION_CONFLICT` and creates nothing.

### BE-035 Possible duplicates
Priority: MVP · Source: Q-019, Q-035
Statement: When a draft's (or a manual create's) normalised phone or email matches existing talents, saving is blocked until TA chooses, for the listed matches: **merge into one** (add the application + CV and apply the fields TA picks) or **keep separate**. The check runs again at approval time.
- AC1 A draft sharing a phone with talent T lists T. A draft matching T1 and T2 lists both; Merge merges into the one talent TA picks, and the other stays separate (Q-054). A merge target that is missing or not among the matches is rejected with 400 `VALIDATION_FAILED` (Default (CTO)).
- AC2 Merge keeps one talent with two applications; history records the merge.
- AC3 A talent created between parse and approval is still detected at approval.

## Platform

### BE-040 Audit log
Priority: MVP · Source: Q-003, Q-002
Statement: Append-only log of sign-ins, user changes, talent creates/edits/merges/deletions, approvals and manual resolutions, with actor and time.
- AC1 No API can edit or delete audit entries.

### BE-041 API contract
Priority: MVP · Source: NFR-001
Statement: All frontend access goes through a documented HTTP API (OpenAPI), owned by Agent 3.

### BE-042 Background parsing must finish without an open request
Priority: MVP · Source: Q-026 (scale-to-zero hosting) + Q-033 (60 s target) · G1-05
Statement: Parsing must run to completion even after the upload request has returned, on Cloud Run's free, scale-to-zero setup. The mechanism is an ADR for Agent 3 (e.g. Cloud Tasks calling an internal endpoint, or a Cloud Run job). Jobs are idempotent and retried up to 2 times before `PARSER_ERROR` (Default (Agent 1)).
- AC1 With the service scaled to zero, an upload still reaches `PARSED`/`FAILED` within 60 s (p95).

### BE-045 Daily database backup
Priority: MVP · Source: Q-033 (NFR-006) · Mechanism Default (Agent 1), because Neon's free plan keeps only a few hours of history (G1-26)
Statement: A scheduled job dumps the database once a day to a private backup area separate from CV files, keeps the last 7 dumps and deletes older ones. Backup size counts in the usage indicator (BE-044). If a dump would take Neon egress over 90% of the monthly free limit, that night's dump is skipped and every active Admin gets an urgent alert; the last 7 dumps are kept (Q-057). **Exception:** after any permanent deletion (BE-014), the next night's dump always runs unless it would exceed 100% of the egress limit, so deleted data leaves backups within 7 days (Q-058).
- AC1 After 8 days, exactly 7 dumps exist.
- AC2 A monthly restore test into a scratch database succeeds and its result is logged.
- AC3 With egress projected at 95%, a night after a deletion still takes a real dump; at a projected 101% it is skipped and Admins are alerted (Q-058).
- AC4 After a forced post-deletion dump succeeds, every dump that is 7 days old or older is deleted, so no backup holds the deleted data 7 days after the deletion, and there are never more than 7 dumps. If the forced dump fails, nothing is deleted and Admins are alerted (Q-058; Default (CTO)).

### BE-043 Upload hardening
Priority: MVP · Source: NFR-005 (personal data), G1-21 · Default (Agent 1)
Statement: Check the real file type by magic bytes. Convert DOC/DOCX with macros disabled, in an isolated process with time and memory limits. Reject decompression bombs. Never log CV content.
- AC1 A DOCX with macros is converted without executing them; a zip bomb is rejected with `FILE_UNREADABLE`.

### BE-044 Free-tier usage indicator
Priority: MVP · Source: USER-ORIGINAL ("expand to premium later"), G1-16 · Default (Agent 1)
Statement: Admins can see database size and file-storage size against the free limits, with a warning at 80%. Limits are configuration values (Q-053). Neon egress and compute hours are tracked too, and alert emails go to every active Admin (Q-047, Q-049). A Google Cloud budget alert is set at US$5/month (Q-048).
- AC1 The settings page shows both numbers and turns to warning at 80%.
- AC2 When Neon egress or compute hours reach 70% of the monthly free limit, every active Admin gets one alert email for that month (Q-047, Q-049).
- AC3 A Google Cloud budget alert at US$5/month exists and notifies every active Admin (Q-048, Q-049).
