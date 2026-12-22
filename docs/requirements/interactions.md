# Interactions (INT-): Milestone 1 · round 4 (G2 fixes: G2-02)

Owner: Agent 1. How the frontend (FE), backend (BE) and outside services (EMAIL = Resend, STORAGE = private file storage, QUEUE = background job mechanism from BE-042) work together. Operation names are proposals; Agent 3 fixes them in `contracts/openapi.yaml`. Every numbered step below appears in `flows.yaml` with the same ID.

## Conventions
- JSON over HTTPS. **All API calls and the session use one origin.** The FE's Cloudflare address also serves the API path and forwards it to the backend, so the session cookie is first-party (works on iPhone Safari without a custom domain: Q-040, NFR-008). The forwarder passes the real client IP to the backend. File bytes are the exception: they go directly to and from storage through short-lived signed URLs, which need no cookie. The exact mechanism is an ADR for Agent 3.
- Errors: `{ code, message_vi, message_en, details? }`. Lists are paginated (`page`, `pageSize`, `total`). Updates send `version`; a stale one gets 409 `VERSION_CONFLICT`.
- Parsing runs in the background (BE-042); FE polls every 3 s for up to 2 min.

## INT-001 Sign in
1. User → FE: enter email.
2. FE → BE `requestSignInLink(email)` → always 202.
3. BE → EMAIL: send the link (only if the email is invited, active and under the rate limit).
4. User opens the link → FE shows a "Sign in" button.
5. FE → BE `confirmSignInLink(token)` → 200 with session + user + role.
   - 5x. Token invalid, expired or used → 401 `LINK_INVALID` → FE offers "send a new link" (back to step 1).

## INT-012 Open the app (restore session)
1. FE → BE `getCurrentSession()` when any page loads → user, role and language. (Ambient: may happen during any other flow.)
   - 1x. No valid session → 401 → FE shows the sign-in page (INT-001, step 1).

## INT-002 Sign out
1. FE → BE `signOut()` → session ended → FE shows the sign-in page.

## INT-003 Admin manages users
1. FE → BE `listUsers()`.
2. FE → BE `inviteUser(email, name, role)`.
3. BE → EMAIL: send the first sign-in link to the new user (Default (Agent 1): yes, sent automatically).
4. FE → BE `updateUser(id, role | status)`.
   - 4x. Would leave no active Admin → 409 `LAST_ADMIN`.

## INT-004 Find and edit a talent
1. FE → BE `listTalents(query, reviewStatus, page)`.
2. FE → BE `getTalent(id)`.
3. FE → BE `updateTalent(id, changes, version)`.
   - 3x. Stale version → 409 `VERSION_CONFLICT` → FE asks the user to reload.
4. FE → BE `listTalentHistory(id)` when the History tab is opened.
5. FE → BE `listUsers()` to fill the owner picker (Recruiters can read the full list: Q-051).

## INT-005 Create a talent manually
1. FE → BE `createTalent(fields)`.
   - 1d. Phone/email matches → 409 `DUPLICATE_DECISION_REQUIRED` with the matches → TA decides (step 2).
2. FE → BE `createTalent(fields, duplicateDecision)` → 201.

## INT-006 Upload a CV or photos → parse
1. TA → FE: choose a file, or take several photos and press Done.
2. FE → BE `createCvUpload(fileName(s), mimeType, size, consentSource)` → upload target(s) + `uploadId`.
   - 2x. Type or size not allowed → 400.
3. FE → STORAGE: upload the bytes to the private incoming area (signed URL, max 10 MB).
4. FE → BE `completeCvUpload(uploadId)` → BE checks magic bytes and SHA-256, combines photos into one PDF, creates a parse item `PROCESSING`, and enqueues the job.
   - 4r. Real type not allowed → 400; the incoming object is deleted.
   - 4s. Same SHA-256 already exists → 200 with the existing item/talent; no new parse; the incoming object is deleted.
5. QUEUE → BE `runParseJob(parseItemId)` (internal): run the parse (extract / OCR / rules / normalise / duplicate check) → `PARSED` or `FAILED` + reasons. Retried up to 2 times; still `PROCESSING` after 5 min → `FAILED` / `PARSER_ERROR`.
   - 5p. `PARSED` → the draft appears in the review queue (INT-007, step 1).
   - 5f. `FAILED` → the item appears in the failed list (INT-008, step 1).
6. FE → BE `getParseItem(id)` every 3 s until not `PROCESSING` (max 2 min).

## INT-007 Review and approve a parsed draft
1. FE → BE `listParseItems(status=PARSED)`.
2. FE → BE `getParseItem(id)` → fields, consent and possible duplicates.
3. FE → BE `getCvFileLink(cvFileId)` → short-lived link for the preview.
4. FE → BE `approveParseItem(id, fields, consent, duplicateDecision?, version)` → BE re-runs the duplicate check, creates or merges the talent (`checked`), consent and application → 200 `talentId`.
   - 4d. Matches exist and no decision → 409 `DUPLICATE_DECISION_REQUIRED` → TA chooses → step 4 again.
   - 4v. Already approved by someone else → 409 `VERSION_CONFLICT`.
   - 2b. After opening the draft, TA presses Back (any time before approving) → nothing changes; the draft stays in the queue.

## INT-008 Resolve a FAILED item by hand
1. FE → BE `listParseItems(status=FAILED)`.
2. FE → BE `getParseItem(id)` (reasons, cvFileId) and `getCvFileLink(cvFileId)` (may report "cannot be previewed").
3. FE → BE `resolveParseItemManually(id, talentFields, consent, duplicateDecision?, version)` → talent + application; item `RESOLVED_MANUALLY`.
   - 3d. Phone/email matches → 409 `DUPLICATE_DECISION_REQUIRED` → TA chooses → step 3 again.
   - 3v. Already resolved by someone else → 409 `VERSION_CONFLICT`.

## INT-009 Admin permanently deletes a talent
1. FE → BE `deleteTalent(id)` (Admin).
2. BE → STORAGE: delete the talent's CV files.
3. BE: delete the rows and history values; write the audit entry (ID only) → 204 → FE returns to the list.

## INT-010 Positions and lists
0. FE → BE `listValueLists()` and `listProvinces()` (everyone) when a talent or application form opens. (Ambient: may happen during any other flow.)
1. FE → BE `listPositions()` (everyone). (Ambient: loaded by any form with a position picker.)
2. FE → BE `upsertPosition(...)` (Admin).
3. FE → BE `updateValueList(kind=status|channel, values)` (Admin).

## INT-011 Settings: language and usage
1. FE → BE `updateMyPreferences(language)`.
2. FE → BE `getUsage()` (Admin) → database and storage size vs free limits.

## INT-013 Health check
1. Monitor → BE `getHealth()` → 200 with status and version when the backend is running (no database call; used by uptime checks).

## INT-014 Scheduled maintenance
1. SCHEDULER → BE `runMaintenance()` (internal), hourly: delete abandoned incoming uploads. The database part (stuck items older than 5 min → `FAILED` / `PARSER_ERROR`) runs once a day, and stuck items are also swept whenever a parse item is read. Free-tier usage checks and alert emails to all active Admins are done by a separate scheduled ops job (ADR-0012), not by this call.

## Parse item lifecycle
`PROCESSING` → `PARSED` → `APPROVED`
`PROCESSING` → `FAILED` → `RESOLVED_MANUALLY`
(No `DISCARDED` state in M1: Q-038.)
