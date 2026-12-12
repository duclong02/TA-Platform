# Frontend requirements (FE-): Milestone 1 · round 3

Owner: Agent 1. Stack: React / Next.js as a **static, client-rendered app** (no server-side rendering) on Cloudflare's free plan (NFR-007). Every screen has loading, empty, error and permission-denied states. All text in Vietnamese and English (BR-005). Tags as in backend.md.

### FE-001 Language switch
Priority: MVP · Source: Q-006
- AC1 First visit shows Vietnamese. Switching to English changes all labels, messages and FAILED reasons. The choice is saved on the user's account, so it follows them to other devices (Default (Agent 1)).

### FE-002 Sign-in and sign-out
Priority: MVP · Source: Q-004, Q-005, Q-032 · Backend: BE-002
- AC1 After entering an email, the user always sees "If this email is registered, a sign-in link has been sent (valid 1 hour)".
- AC2 Opening the link shows a "Sign in" button; the link is used only when it is pressed.
- AC3 An expired or used link shows an error and a "send a new link" action.
- AC4 Sign-out is available on every page.
- AC5 Works on iPhone Safari and Android Chrome without a custom domain (NFR-008).

### FE-003 User management (Admin)
Priority: MVP · Source: Q-002 · Backend: BE-001
- AC1 Admin sees users (email, name, role, status), and can invite, change role and deactivate.
- AC2 Recruiters don't see the page or its menu item; direct URL access shows permission-denied.
- AC3 Trying to remove the last Admin shows the BE-001 AC4 error.

### FE-010 Talent list
Priority: MVP · Source: USER-ORIGINAL · Backend: BE-013
- AC1 Paginated table: name, headline, primary phone, primary email, province, owner, review status, last updated.
- AC2 One search box (name with or without diacritics, phone or email) and a review-status filter.

### FE-011 Talent profile view and edit
Priority: MVP · Source: Q-028, Q-003, Q-034, Q-036 · Backend: BE-010, BE-012
- AC1 Fields grouped: basics, contacts, experience, education, skills, certificates/awards, self-introduction, consent, applications (position, date, channel, status, CV link).
- AC2 Any user can edit, including reassigning the owner. Repeating groups support add/edit/remove.
- AC3 A History tab lists changes (who, when, field, old → new).
- AC4 Admins see "Delete permanently" with a confirmation; Recruiters don't.
- AC6 TA can record a consent withdrawal (date + note); the talent then shows a "consent withdrawn" banner.
- AC5 Saving after someone else saved shows "This talent was changed by <user>. Reload to see their changes." (BE-012 AC3).

### FE-012 Create talent manually
Priority: MVP · Source: USER-ORIGINAL, Q-035
- AC1 Same form as FE-011, starting empty.
- AC2 If the phone or email matches existing talents, the duplicate panel (FE-021 AC3) appears before saving.

### FE-020 Upload CV / take photos
Priority: MVP · Source: USER-ORIGINAL, Q-016, Q-036, Q-041 · Backend: BE-030
- AC1 Desktop: choose or drag files (PDF, DOC, DOCX, JPEG, PNG, HEIC), max 10 MB each (each photo counts as one file).
- AC2 Phone: "Take photos" opens the rear camera. TA can take several pages, see thumbnails, reorder or remove them, then press Done; they are sent as one CV.
- AC3 Consent source is pre-set to "Job portal" and can be changed.
- AC4 After upload, the status changes from Processing to Parsed or Failed without reloading. The page polls every 3 s (Default (Agent 1)). After 2 min without a result it shows "Still processing, you'll find it in the review or failed list". A 503 during polling doesn't stop or pause the 2-minute limit (Default (CTO)).
- AC5 Uploading a file that was already uploaded shows the existing item or talent instead.
- AC6 A photo over 40 megapixels is refused with a message asking TA to switch the camera to its normal photo mode (Q-055). The other thumbnails of the capture stay on screen; where the browser can read the image size, the check runs before upload (Default (CTO)).
- AC7 If the backend is temporarily unavailable (503), the page shows "Service temporarily unavailable, please try again in a minute" and retries once after the `Retry-After` time (60 s). If that also fails, it shows the error with a "Try again" button (Default (CTO)).

### FE-021 Review queue (parsed drafts)
Priority: MVP · Source: BR-006, Q-019 · Backend: BE-033, BE-035
- AC1 List of PARSED drafts, newest first.
- AC2 Review screen: CV preview on one side, editable extracted fields and consent on the other; Approve and Back. Back leaves the draft in the queue.
- AC3 If possible duplicates exist, the screen lists all of them and requires Merge (choose the fields to take) or Keep separate before Approve.
- AC4 If OCR read only part of a long scan (Q-056), the review screen says "Only pages 1–N were read; check the rest by hand" ("Only page 1 was read…" when N = 1) (Default (CTO)).

### FE-022 Failed list and manual entry
Priority: MVP · Source: Q-017, Q-018, Q-020, Q-021, Q-038 · Backend: BE-032, BE-034
- AC1 List of FAILED items with their reason(s) in the user's language, newest first.
- AC2 Opening one shows the file preview (or "file cannot be previewed") next to an empty talent form; saving resolves the item.
- AC3 There is no discard, retry or replace action in M1 (Q-038).
- AC4 A phone/email match shows the duplicate panel (FE-021 AC3) before saving.
- AC5 If someone else resolved the item first, the user sees "Already resolved by <user>" and the list refreshes.

### FE-030 Positions
Priority: MVP · Source: Q-011 · Backend: BE-020
- AC1 Everyone picks a position when creating an application. Admins can add or edit positions, including free-title positions without a department code.

### FE-040 Admin settings: lists and usage
Priority: MVP · Source: Q-043; usage indicator Default (Agent 1) · Backend: BE-010, BE-044
- AC1 Admins can edit the application status and channel lists (Vietnamese and English label per value; values in use can be hidden, not deleted).
- AC2 Admins see database and file-storage usage against the free limits, with a warning at 80%.
