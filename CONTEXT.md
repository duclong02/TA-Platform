# Glossary (TA Talent Hub)

**Talent**: one real person in the shared pool. Has contacts, experience, education, skills, items, consents and one or more applications. *Avoid*: candidate (use only for an application), profile.

**Application**: one time a talent applied (or was considered) for a position, with its date, channel, status and the CV file sent then.

**Application status**: New, Not decided, Not suitable, Interview, Offer, Hired, Withdrawn (editable by Admins).

**Channel**: where an application came from: Facebook, Chợ Tốt, TikTok, LinkedIn, Referral, Job portal, Other (editable by Admins).

**Position**: an entry in the positions catalogue: level code (e.g. CVCC = Chuyên viên cao cấp) + department code (e.g. KTQT = Kế toán quản trị) + title. The department code may be empty (unmapped).

**CV file**: an uploaded document, or several photos combined into one PDF, stored privately and identified by its SHA-256.

**Capture session**: the photos TA takes of one paper CV before pressing Done; they become one CV file.

**Parse item**: the result of reading one CV file: `PROCESSING`, `PARSED` (a draft waiting for approval), `FAILED` (with reasons), `APPROVED` or `RESOLVED_MANUALLY`.

**Draft**: the fields a parser extracted, not yet talent data.

**Approval**: a TA user confirming a draft (after edits). For new uploads it decides whether the data is stored at all.

**Review status**: `checked` or `unchecked` on a talent. New uploads are `checked` when approved; migrated talents (later milestone) start `unchecked`.

**Consent**: a talent's agreement to the processing of their data for recruitment, with source (job portal, email, form, other) and dates. Consent status: `given`, `unknown`, `withdrawn`.

**FAILED reason**: why a parse failed: file unreadable, parser error, name missing, contact missing.

**Possible duplicate**: a draft or new talent whose normalised phone or email matches an existing talent; TA decides merge or keep separate.

**Owner**: the TA user responsible for a talent (who created or approved it; reassignable by anyone). Not an access restriction.

**Admin / Recruiter**: the two user roles.
