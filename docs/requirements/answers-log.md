# Answers log (written by the CTO, verbatim user answers)

Format:
```
## Q-NNN <title>   (batch n, asked YYYY-MM-DD)
Answer: "<user's words, verbatim>"
Chosen option: <letter | custom | delegated to CTO → decision + reason>
```

## Q-001 Who logs in to the system   (batch 1, asked 2026-12-02)
Question: Who will log in to the TA Talent Hub website?
Answer: "TA team only (Recommended)"
Chosen option: A (Admin + TA recruiters; hiring managers and a talent portal are not in scope for now)

## Q-002 Roles inside the TA team   (batch 1, asked 2026-12-02)
Question: Same permissions for everyone, or some actions admin-only (user accounts, Zalo/system settings, bulk export, permanent deletion)?
Answer: "Admin + Recruiter (Recommended)"
Chosen option: A (Admin: user accounts, Zalo/system settings, bulk export, permanent deletion. Recruiter: all daily work: talents, jobs, CVs, matching, messaging)

## Q-003 Sharing the talent pool   (batch 1, asked 2026-12-02)
Question: Which talents can each recruiter see and edit?
Answer: "All shared (Recommended)"
Chosen option: A (one team pool: every recruiter sees and edits every talent and job; each talent shows an owner and an edit history)

## Q-004 Login method   (batch 1, asked 2026-12-02)
Question: How should TA users sign in?
Answer: "Email magic link"
Chosen option: D (user enters email, clicks a one-time sign-in link). Recommended option (Google company account) was not chosen.

## Q-005 Who can receive a magic link   (batch 1, asked 2026-12-02)
Question: Which email addresses are allowed to receive a sign-in link?
Answer: "Invited only (Recommended)"
Chosen option: A (an admin adds each user's email and role first; any other email gets no link)

## Q-006 Website language   (batch 1, asked 2026-12-02)
Question: Which language(s) should the website's screens, buttons and messages be in?
Answer: "Vietnamese + English (Recommended)"
Chosen option: A (user can switch; Vietnamese by default)

## Q-007 Google Sheet usage after go-live   (batch 1, asked 2026-12-02)
Question: After the website goes live, will the team keep adding talents in Google Sheets, or does the website replace the sheet?
Answer: "One-time move (Recommended)"
Chosen option: A (import and clean the sheet(s) once; afterwards the website is the only place to add/edit talents; extra sheets can still be imported by hand)

## Q-008 Source data structure   (batch 2, answered 2026-12-08)
Answer: "there are the data which I will use to migrate as data source using in TA platform. you can pick one of file to discover the way how to migrate that data into database and TA platform will use it to build the functions and feature in TA platform. Base on that CV of talent, you can suggest the solution to store the talent info in database."
Chosen option: custom: user connected ~/workspace/HR_Platform/DATA (4,851 PDF CVs + 4 xlsx). Findings and the proposed storage design: docs/research/data-discovery.md (PROPOSAL, pending Q-009..Q-013).

## Q-009 Sensitive data in the source files   (batch 3, asked 2026-12-08)
Question: Bank account / social-insurance numbers (sheet "Cập nhật Số TK UV") and eyesight (health) answers in a form: what should the migration do?
Answer: "Don't migrate (Recommended)"
Chosen option: A (leave them out entirely)

## Q-010 Which years of CVs to migrate   (batch 3, asked 2026-12-08)
Question: CVs span 2019–2026; PDP Law 91/2025 Art. 25 requires deleting non-hired applicants' data unless they agreed; consent columns are empty. Which CVs go into the new platform?
Answer: "All years as-is"
Chosen option: C (migrate all years with no consent step). Recommended option (A: last 2 years + consent ask) was not chosen.
CTO note: user was told this carries legal risk. Logged as risk R-001 for Agent 2 (G1 review) and for legal/HR confirmation before go-live.

## Q-012 Approval rule for the bulk migration   (batch 3, asked 2026-12-08)
Question: For the ~4,650 historic CVs, how should TA approval work?
Answer: "Approve every CV"
Chosen option: C (TA reviews every migrated CV before it becomes talent data; ~150 h at 2 min/CV was stated in the option). Recommended option (A) was not chosen.

## Q-014 Use of migrated CVs before approval   (batch 3, asked 2026-12-08)
Question: What can TA do with a migrated CV that hasn't been approved yet?
Answer: "Fully usable"
Chosen option: C (works like approved data; approval only marks it as checked). Recommended option (A: searchable with "Not approved" badge, no Zalo/job until approved) was not chosen.
CTO note: together with Q-012 this means, for migrated data, approval is a quality check, not a gate. Flag for Agent 2 at G1: confirm this differs from new uploads (approval gates storage, per USER-ORIGINAL).

## Q-015 Review queue order   (batch 3, asked 2026-12-08)
Question: In what order should the review queue show the ~4,650 migrated CVs?
Answer: "Newest first (Recommended)"
Chosen option: A (2026 back to 2019)

## Q-016 (user-initiated) CV upload → parse → failed status   (stated 2026-12-08)
Answer: "TA platform have function that will allow TA upload CV and parse data from it to store in database. If any issue to parse it should mark as failed then TA will review"
Chosen option: user statement (refines USER-ORIGINAL feature "take photo / upload CV → parse → store after TA approval"): a parse with any issue is marked FAILED and goes to TA review. Failure criteria: see Q-017.

## Q-011 Position codes in folder names   (batch 3, asked 2026-12-08)
Question: Is this reading of the folder codes right? Levels: CV=Chuyên viên, CVCC=Chuyên viên cao cấp, NV=Nhân viên, GS=Giám sát, QL=Quản lý, QLN=Quản lý nhóm, KY SU=Kỹ sư. Departments: KHNVL=Kế hoạch nguyên vật liệu, KHNLSX=Kế hoạch năng lực sản xuất, KHDN=Khách hàng doanh nghiệp, KDTT=Kinh doanh trực tuyến, KDS=Kinh doanh sỉ, KTQT=Kế toán quản trị, KTSX=Kỹ thuật sản xuất, C&B=Lương thưởng phúc lợi, ATMT=An toàn môi trường, ATLĐ=An toàn lao động, XLDL=Xử lý dữ liệu, KCS=Kiểm tra chất lượng sản phẩm, TK3D=Thiết kế 3D.
Answer: "All correct"
Chosen option: A (use this list as the position code catalogue)

## Q-013 Facebook/Google-form free-text column   (batch 3, asked 2026-12-08)
Question: One column has answers like "Không", "Không có", "Có", "Chợ Tốt". What did that question ask?
Answer: "collect information of talent how does they know the company and explain their information and experience."
Chosen option: custom: free-text column where the candidate explains how they know the company and describes themselves / their experience. Migrate as free text (self-introduction), not as yes/no.

## Q-017 What marks a parse as FAILED   (batch 3, asked 2026-12-08)
Question: Which problems should mark an uploaded CV/photo parse as FAILED and send it to TA review?
Answer: "Can't read file (Recommended), if any failed to migrate data from my folder, it has to mark as failed to let me review later."
Chosen option: A only (file can't be read: corrupt/password file, unreadable scan/blurry photo, AI service error/timeout) + custom: any item that fails during the folder migration is also marked FAILED for later review. Not selected: missing name/contact, low confidence, possible duplicate (handling asked in Q-018/Q-019).

## Q-018 Readable but incomplete CV (no name, or no phone and no email)   (batch 3, asked 2026-12-08)
Answer: "mark details Why is it failed?"
Chosen option: custom: interpreted as "mark it FAILED and record the detailed reason why it failed". Interpretation confirmed in Q-021.

## Q-019 Duplicate talent (same phone or email)   (batch 3, asked 2026-12-08)
Answer: "Ask TA to confirm"
Chosen option: B (put in a "possible duplicate" list; TA chooses merge or keep separate). Recommended option (A: merge automatically) was not chosen.

## Q-020 Actions on a FAILED item   (batch 3, asked 2026-12-08)
Answer: "Enter data by hand (Recommended)"
Chosen option: B only (TA fills the talent form while viewing the CV side by side). Not selected: retry parse, replace file, discard.

## Q-021 Confirm interpretation of Q-018   (batch 3, asked 2026-12-08)
Question: A CV with no name, or with neither phone nor email, is also marked FAILED, and every FAILED item shows the exact reason (e.g. "Unreadable scan", "No phone or email found", "AI service timeout"). Right?
Answer: "Yes, exactly"
Chosen option: A. FAILED criteria (combined Q-016/017/018/021): file unreadable (corrupt/password/blurry/scan unreadable), AI service error/timeout, any folder-migration error, name missing, or both phone and email missing. Every FAILED item stores and shows its reason. TA resolves it by entering data by hand (Q-020).

## Q-022 Backend language   (batch 4, asked 2026-12-08)
Answer: "TypeScript / NestJS (Recommended)"
Chosen option: A

## Q-023 Frontend framework   (batch 4, asked 2026-12-08)
Answer: "React / Next.js (Recommended)"
Chosen option: A

## Q-024 Where to run while building   (batch 4, asked 2026-12-08)
Answer: "free cloud like cloudfare."
Chosen option: custom: free cloud hosting (Cloudflare named). Fit with NestJS resolved in Q-026.

## Q-025 AI service for CV parsing   (batch 4, asked 2026-12-08)
Answer: "I wanted to build the scripts for that."
Chosen option: custom: clarified in Q-027. AI vendor for parsing still OPEN.

## Q-026 Backend hosting (NestJS + free Cloudflare do not fit: Workers Free 10 ms CPU/request, Containers not on free plan, D1 is SQLite 500 MB)   (batch 4, asked 2026-12-08)
Answer (1st): "you can recommend is there any free host which applicable for my BE application?"
Answer (2nd, after options: Cloud Run / Render / Oracle VM / Koyeb): "Google Cloud Run (Recommended)"
Chosen option: A: NestJS backend on Google Cloud Run (free monthly allowance, scale to zero, Singapore region, card on file). Frontend and CV files on Cloudflare (free); free Postgres database (e.g. Neon), as stated in the question.

## Q-027 Meaning of "build the scripts" (Q-025)   (batch 4, asked 2026-12-08)
Answer: "I mean after we build application success for both FE and BE. You will create the scripts which parse CV and store into database"
Chosen option: custom: the folder-migration scripts (parse CVs from ~/workspace/HR_Platform/DATA and store into the database) are built AFTER the FE and BE applications work.

## Q-028 Talent profile fields   (batch 4, asked 2026-12-08)
Question: Proposed profile: name, headline, summary, birth date, gender, province/district, phones & emails (several), work history (company, title, from/to month, bullets), education (level, school, major, dates), skills (incl. languages, level), certificates & awards, self-introduction text, source channel, owner, applications (position, date, status, CV file). Hobbies not stored.
Answer: "Build it as the proposed database structure for talent data,"
Chosen option: A (use the proposed structure in docs/research/data-discovery.md §2 and §4)

## Q-029 AI service for in-app CV upload   (batch 4, asked 2026-12-08)
Answer: "Can we build the scripts to do that without the AI?"
Chosen option: custom: user prefers no AI; feasibility measured and asked in Q-030.

## Q-030 Parser without AI   (batch 4, asked 2026-12-08)
Question: No-AI test on 300 random CVs: phone or email 95%; name + contact ~89% (upper estimate); section headings 85–93%; no text ~4% (needs OCR, Tesseract). ~1 in 10 FAILED; work-history structure less reliable on two-column CVs.
Answer: "No AI now, AI option later"
Chosen option: B (rule-based parser + free OCR now; parser behind a swappable interface so an AI service can be plugged in later)

## Q-031 Email service for magic links   (batch 5, asked 2026-12-08)
Answer: "Resend free (Recommended)"
Chosen option: A (Resend free tier; company domain must be verified)

## Q-032 Sign-in link lifetime and session length   (batch 5, asked 2026-12-08)
Answer: "1 h link, 1 working day"
Chosen option: C (link valid 1 hour, single use; signed out daily at the end of the session). Recommended option (A) was not chosen.

## Q-033 Performance, backup and file-size targets   (batch 5, asked 2026-12-08)
Answer: "Yes, use these (Recommended)"
Chosen option: A (list/search < 1 s at 20,000 talents; parse result within 60 s of upload; daily DB backup kept 7 days; max upload 10 MB per file)

## Q-034 + Q-035 Talent owner rule and duplicate check on manual entry   (batch 5, asked 2026-12-08)
Answer: "Yes to both (Recommended)"
Chosen option: A (owner = user who created or approved the talent; anyone can reassign; change recorded in history. Manual creation also uses the possible-duplicate check of Q-019)

## Q-036 How applicants give consent (G1-01)   (batch 6, asked 2026-12-11)
Answer: "Job portal terms (Recommended)"
Chosen option: A (consent given through the job portal's terms when applying; TA records "consent via portal" on upload)

## Q-037 Risk R-001: migrating all years (G1-02)   (batch 6, asked 2026-12-11)
Question: Keep "all years" but log it as risk R-001 owned by user + legal/HR; migrated talents start with consent "unknown"; migrated data only goes live after written legal/HR confirmation.
Answer: "Yes (Recommended)"
Chosen option: A

## Q-038 Extra actions on FAILED items (G1-03)   (batch 6, asked 2026-12-11)
Question: Which extra actions for FAILED items that manual entry can't fix (Discard, Retry, Replace file, none)?
Answer: "Taken note, then we will try later with the solution that will use it to fill the form and then admin will modify or update it manaly"
Chosen option: custom: no extra actions in M1. FAILED items stay in the list (noted). A later solution will auto-fill the form from the file, and an Admin then edits/updates it manually. Discard/Retry not chosen.

## Q-039 Migrated vs new CVs (G1-04)   (batch 6, asked 2026-12-11)
Question: New uploads stored only after approval; migrated CVs stored straight away as "unchecked", approval marks them "checked".
Answer: "Yes (Recommended)"
Chosen option: A. Note on Q-012: the user's words were "Approve every CV"; in the dialog that was the 3rd option ("TA reviews all ~4,650 before they're usable"). The option letters in open-questions.md differed from the dialog; the words are authoritative.

## Q-040 Company domain (G1-06)   (batch 6, asked 2026-12-11)
Answer: "No domain for now"
Chosen option: C (use free Cloudflare/Google addresses for now). Consequence stated in the question: cookie-based sign-in on iPhone/Safari would not work across two domains. Requirement added: sign-in and upload must still work on iPhone Safari without a custom domain (design must avoid third-party cookies).

## Q-041 Multi-page photo CVs (G1-08)   (batch 6, asked 2026-12-11)
Answer: "Yes, combine pages (Recommended)"
Chosen option: A (TA takes page 1, 2, 3… then Done; parsed as one CV)

## Q-042 Offshore data: transfer impact assessment and data agreements (G1-12)   (batch 6, asked 2026-12-11)
Answer: "Already handled"
Chosen option: B (the company has this covered). Who handles it was not stated.

## Q-043 Value lists (G1-13)   (batch 6, asked 2026-12-11)
Answer: "Yes, use these (Recommended)"
Chosen option: A. Application status: New, Not decided, Not suitable, Interview, Offer, Hired, Withdrawn. Channels: Facebook, Chợ Tốt, TikTok, LinkedIn, Referral, Job portal, Other. Provinces: official list after the 2025 merger. Admins can edit statuses and channels later.

## Q-044 Sending domain for sign-in emails (G1-25)   (batch 7, asked 2026-12-11)
Question: Resend only delivers to other people once a sending domain is verified (SPF/DKIM DNS records). How should sign-in emails be sent?
Answer: "IT adds Resend DNS (Recommended)"
Chosen option: A (company IT adds Resend's DNS records to the company email domain; emails come from e.g. no-reply@<company domain>; go-live depends on it)

## Q-045 Accept risk R-002 (G1-31)   (batch 7, asked 2026-12-11)
Question: Failed items AND parsed drafts that nobody approves keep their files (personal data) until the later auto-fill solution. Accept this risk for now?
Answer: "Accept for now"
Chosen option: A (risk accepted by the user on 2026-12-11; revisit when the auto-fill solution is built)

## Q-046 Architecture decisions D-01..D-10 (ADR-0008..0017)   (batch 8, G2 round 1, asked 2026-12-12)
Answer: "Approve all (Recommended)"
Chosen option: A: ADR-0008..0017 become Accepted, with the review's fixes applied.

## Q-047 Neon free-plan suspension risk (G2-04, D-05, R-006)   (batch 8)
Question: Neon Free suspends the database for the rest of the month after 5 GB egress. Nightly backups at 20,000 talents could reach that.
Answer: "Compress + auto-upgrade (Recommended)"
Chosen option: A (compressed nightly backups; alert at 70% of the limit; user upgrades Neon to paid before suspension)

## Q-048 Small hosting costs (G2-12, D-16, D-18)   (batch 8)
Answer: "Accept, alert at $5 (Recommended)"
Chosen option: A (small Google Cloud charges accepted, card on file; spending alert at US$5/month)

## Q-049 Alert recipients (D-20)   (batch 8)
Answer: "All Admins (Recommended)"
Chosen option: A (every active Admin's email receives system alerts)

## Q-050 Multi-photo CV fingerprint and where photos are combined (G2-06, D-11)   (batch 8)
Answer: "Keep original"
Chosen option: B (combine photos into one PDF in the main backend; SHA-256 of the combined PDF). Recommended option (A: combine in the worker) was not chosen. Consequence for Agent 3: the API must get isolation and pixel/size caps for HEIC decoding and combining.

## Q-051 What Recruiters see of the user list (G2-09, D-13)   (batch 8)
Answer: "Full list"
Chosen option: B (Recruiters can read names, emails and roles; managing users stays Admin-only). Recommended option (A: names only) was not chosen.

## Q-052 PDF page cap (G2-15)   (batch 8)
Answer: "Yes, 20 pages (Recommended)"
Chosen option: A (PDFs over 20 pages end FAILED with reason "file too long"; TA enters them by hand)

## Q-053 Remaining defaults and test targets (G2-13, D-19, D-21, D-22, P-01..P-17)   (batch 8)
Answer: "Approve all (Recommended)"
Chosen option: A. Storage limits configurable (Neon free now 1 GB); at approval position/channel optional, status defaults to "New"; editing phone/email does not run the duplicate check; all "Default (Agent 1)" items confirmed; proposed test targets P-01..P-17 approved. Note: the question text said "≤85% name+contact" by mistake; the approved rule is BE-031 AC1 as written (name + contact found ≥ 85%).

## Q-054 Duplicate matches several talents (D-12)   (batch 9, G2 round 2, asked 2026-12-12)
Answer: "Merge into one chosen (Recommended)"
Chosen option: A (TA picks one talent to merge into; the other matches stay separate)

## Q-055 Photo pixel cap (D-23a)   (batch 9)
Answer: "Keep 40 MP"
Chosen option: B (cap stays 40 MP; photos above it are refused with IMAGE_TOO_LARGE and TA must use the camera's normal mode). Recommended option (raise to 50 MP) was not chosen.

## Q-056 Time/memory limits and partial OCR (D-23b/c)   (batch 9)
Answer: "Yes to both (Recommended)"
Chosen option: A (a time/memory limit hit ends FAILED / FILE_UNREADABLE, no retry; OCR that runs out of time drafts from the pages read so far)

## Q-057 Skip backup near the Neon limit (D-24)   (batch 9)
Answer: "Yes, skip + alert (Recommended)"
Chosen option: A (skip the nightly dump when it would take Neon egress over 90%; urgent alert to all Admins; last 7 backups kept)

## Q-058 Deleted talents vs skipped backups (R2-03)   (batch 10, G2 round 2, asked 2026-12-12)
Question: After a permanent deletion the data must leave backups within 7 days, but skipped nightly backups keep older dumps longer. What wins?
Answer: "Deletion wins (Recommended)"
Chosen option: A (after any deletion, the next night's backup always runs unless it would exceed 100% of the Neon egress limit, so the 7-day rule holds)

## Q-059 Contract freeze (G2 passed, round 4)   (batch 11, asked 2026-12-12)
Answer: "Freeze 1.0.0 (Recommended)"
Chosen option: A (contracts/openapi.yaml frozen as 1.0.0; later changes go through a change request)

## Q-060 How to start building (accounts)   (batch 11, asked 2026-12-12)
Answer: "Local first (Recommended)"
Chosen option: A (agents build and test M1.0–M1.2 locally with Docker, local Postgres and storage/email stubs; the user creates GitHub, Google Cloud, Cloudflare, Neon and Resend accounts in parallel from a checklist)

## Q-061 Legacy 11-digit mobile prefixes   (batch 12, asked 2026-12-16)
Answer: "Use standard table (Recommended)"
Chosen option: the 2018 conversion table (0162-0169→032-039; 0120→070, 0121→079, 0122→077, 0126→076, 0128→078; 0123→083, 0124→084, 0125→085, 0127→081, 0129→082; 0186→056, 0188→058, 0199→059)

## Q-062 Landline and foreign phone numbers   (batch 12, asked 2026-12-16)
Answer: "Keep, don't match (Recommended)"
Chosen option: stored as entered (trimmed, NFC); not normalised; not used for duplicate detection or phone search

## Q-063 Vietnamese status labels   (batch 12, asked 2026-12-16)
Answer: "Keep these (Recommended)"
Chosen option: Mới ứng tuyển, Chưa quyết định, Không phù hợp, Phỏng vấn, Mời nhận việc, Đã tuyển, Rút hồ sơ (Admins can rename later)

## Q-064 Vietnamese term for "Talent"   (batch 12, asked 2026-12-16)
Answer: "Ứng viên"

## Q-065 Continue past M1.2 locally   (asked 2026-12-16)
Answer: "you can continue" (CTO note: verbatim chat text of the question batch was lost in the 2026-12-22 workspace reset; recorded from STATE/LOG)
Chosen option: build M1.3 and M1.4 locally before the cloud accounts exist

## Q-066 How many agents at once   (asked 2026-12-19)
Answer: one agent at a time (weekly usage limit) (CTO note: recorded from STATE/LOG, see Q-065)

## Q-067 First Admin   (chat, 2026-12-24)
Answer: "I wanted to be admin with my email" (address omitted: real personal data stays out of the repo; it is set as ADMIN_BOOTSTRAP_EMAIL in the staging and production secrets)

## Q-068 Image scan: High/Critical with no fix yet   (asked 2026-12-25)
Answer: "Block only fixable (Recommended)"
Chosen option: the image scan blocks on any High/Critical that has a fixed version; OS findings with no fix are listed as UNFIXED in every scan report and re-checked by the nightly scan; npm dependency advisories still block either way

## Q-069 Repository visibility and production approval   (asked 2027-01-02)
Answer: "Keep it public (Recommended)"
Chosen option: the repository stays public (GitHub Free). Production deploys need the user's approval through the `production` environment's required reviewer, and `main` gets branch protection; no personal data or secrets are in the code
