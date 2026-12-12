# Data discovery: migration source (`~/workspace/HR_Platform/DATA`)

Date: 2026-12-08 · Analysed by: CTO + Agent 1 (claude.ai session) · **Status: PROPOSAL.** The storage design below is input for grilling (Q-009 onward) and for Agent 3's ADRs. Nothing here is a requirement until the user confirms it.

> Privacy: this file holds structure, counts and formats only. No names, phones, emails or file names of real candidates are copied here.

## 1. What is in the folder

| Item | Count / size | What it is |
|---|---|---|
| PDF CVs | 4,851 files, 1.8 GB | One file per application, sorted into folders |
| DOC/DOCX CVs | 16 | Older CVs named `<position code>-<Name>` |
| TXT | 6 | Numbered notes inside some position folders (not yet read) |
| XLSX | 4 | See §3 |
| Folders | 62 top-level | **By year** (2019–2026: 4,278 files) and **by position** (e.g. `QL KHO VẬN`, `CV-KHNVL`, `NV-TK3D`, `BA 27.11`: ~570 files), with internal codes such as CV / CVCC / QLN / NV / KTSX |
| Recruitment process docs | a few `.doc/.xlsx` in `4. CV IFRS/QUY TRÌNH TUYỂN DỤNG` | Approval form, interview rights, probation review (useful for pipeline requirements, not talent data) |

### CV files

| Measure | Result |
|---|---|
| Source (by file-name pattern) | ~75% job-portal exports `slug-pdf_<unix time>.pdf`; ~14% ATS exports `Title_Name_<8-hex>_<unix time>.pdf`; ~4% TopCV-named; ~7% hand-named. TopCV templates also appear inside portal exports (footer `© topcv.vn`) |
| Text layer (random 250) | ~95% have extractable text; ~5% are scans/images (need vision OCR); <1% unreadable |
| Language | ~67% Vietnamese with diacritics, ~33% English or no diacritics |
| Pages | median 2, p90 4, max 20 |
| Size | median 214 KB, p90 702 KB, max 6 MB |
| Exact duplicates | 196 extra copies in 186 groups (same file in two folders) |
| Date hint | The `<unix time>` in portal/ATS names is the export/apply time (e.g. `1742633005` = 2025-03-22) |

### The sample CV (one 2025 portal export, 2 pages, Vietnamese, TopCV template)

Sections: name · headline/title · summary/objective · phone · email · address · **work experience** (company, title, `MM/YYYY – MM/YYYY`, bullets; one entry had only an end year) · **skills** (soft skills, office IT, English level as free text) · **education** (school, major, `MM/YYYY – MM/YYYY`; also short courses) · certificates · awards · hobbies · extra info.

Problem found: it is a **two-column layout**. Plain text extraction interleaves the left sidebar (contact, skills, address) with the right column (experience), so a regex/section parser would mix fields. Extraction must read the **PDF itself (layout-aware)** with a model, not the flattened text alone.

## 2. CV → database mapping (sample)

| CV section | Target | Notes |
|---|---|---|
| Name | `talents.full_name` (+ unaccented copy) | NFC normalise, keep diacritics |
| Headline | `talents.headline` | e.g. job title the candidate gives |
| Summary | `talents.summary` | Free text; used for search + embedding |
| Phone / email | `talent_contacts` | E.164 phone; lower-case email; many per talent; used for de-duplication |
| Address | `talents.location_text` + `province`/`district` | Map to controlled list (post-2025 provinces) |
| Experience | `talent_experiences` (1 row per job) | `start_month`, `end_month`, `date_precision` (month/year/unknown), `is_current`, bullets |
| Education | `talent_educations` | `level` enum (THCS / THPT / Trung cấp / Cao đẳng / Đại học / Sau đại học / Short course), school, major, dates |
| Skills | `talent_skills` → `skills` catalogue | Keep raw text + canonical skill (synonyms: "Tin học văn phòng" ≈ "MS Office") + category (hard / soft / tool / language) |
| Languages | `talent_skills` (category = language) + level | Free text like "communication level" → level enum when clear, else raw |
| Certificates / awards | `talent_items` (kind = certificate / award) | Name, issuer, year |
| Hobbies / extra | **not stored** (proposal) | Not needed for recruitment; data minimisation (PDP Law Art. 25) |
| File itself | `cv_files` | Private storage key, sha256, pages, text-layer flag, source portal |

## 3. Spreadsheets

| File / sheet | Rows | Columns (meaning) | Use for migration |
|---|---|---|---|
| `DATA CV.xlsx` / List | 63 | Job-board export for **one job** (6 metadata rows on top: export date, employer email, job title, industry, location, deadline), then: profile code, last name, first name, DOB, gender, phone, email, profile title, applied date, address, **status** (`Mới ứng tuyển` / `Chưa quyết định` / `Không phù hợp`), previous companies, CV link, folder label. Policy-consent columns exist but are **empty** | Applications with status + link to CV file via folder label |
| `ỨNG VIÊN FB ỨNG TUYỂN.xlsx` / Thông tin ứng viên ứng tuyển | 9,205 | Google-Form style, **no header row**: timestamp, name, district, phone, position, DOB, gender, education, a yes/no answer, 2 free-text answers, **source channel** (Facebook, Chợ Tốt, TikTok, referral, LinkedIn…) | Light talent profiles (no CV) + applications with channel. **Columns shift between form versions** (position and district swap in some rows) |
| … / Trang tính9 | 813 | Similar form, another version: birth **year only**, major, yes/no, experience text | Same, with year-only DOB |
| … / Cập nhật Số TK UV | 418 | Onboarding data for hired people: start date, **bank account numbers**, **social-insurance numbers**, leave date | ⚠ **Not talent data. Propose: do not migrate** |
| `Bảo vệ, Tài xế 02.12.xlsx` | 0 data rows | Headers only | Nothing to migrate |

### Data-quality issues found

- **Phone numbers stored as numbers** in several columns: the leading `0` is lost (e.g. `9xxxxxxxx`), so normalisation must re-add it before converting to E.164. Some have spaces or a leading `'`.
- **Dates in 4+ formats**: Excel dates, `dd/mm/yyyy`, `d/m/yyyy`, `dd-mm-yyyy`, Excel serial numbers, and **year only**. Store `dob` plus `dob_precision`.
- **Gender** values include `Không xác định`, `tùy chọn 2`, numbers: map to `male / female / unspecified`.
- **Education** is free text with ~1,100 variants (`12/12`, `THPT`, `tốt nghiệp cấp 3` = the same level): map to the education enum, keep the raw value.
- **Free-text "no"** answers have ~900 spellings (`không`, `ko`, `không có ạ`, `chưa có`…).
- ⚠ One form asks about **eyesight / myopia** = **health data** under Law 91/2025. Propose: do not migrate it.
- The same person likely appears **several times** (different years, different positions, form + CV). De-duplicate on phone/email, so one talent can have many applications.

## 4. Proposed storage design

Principles:
1. **Keep the original, separate the parsed draft, publish only approved data.** Raw file → extraction draft → TA-approved talent profile. Nothing extracted by a model reaches `talents` without approval or an explicit bulk-approval rule.
2. **One talent, many applications.** A person who applied in 2020 and 2025 is one talent with two applications (each with its own CV file, position and status).
3. **Every value knows where it came from** (`provenance`: CV parse / sheet row / manual edit, with reference and time), so conflicting sources can be reviewed.
4. **Store only what recruitment needs** (PDP Law Art. 25): no bank/insurance numbers, no health answers, no hobbies.

```
import_batches ─┬─< import_records (staging rows from sheets: raw + normalised + errors + decision)
                └─< cv_files (one per unique file: sha256, storage key, folder label, source portal, pages, text-layer flag)
cv_files ──< cv_parses (model output JSON + per-field confidence + status: draft/approved/rejected + reviewer)
talents ──< talent_contacts (phone/email/zalo; unique normalised value → de-dup key)
        ──< talent_experiences ──> companies (optional catalogue)
        ──< talent_educations
        ──< talent_skills ──> skills (canonical name, aliases, category)
        ──< talent_items (certificates, awards)
        ──< applications ──> positions (catalogue from folder names / job titles) and later jobs
                         └─> cv_files (the CV sent for that application)
        ──< consents (purpose, granted/withdrawn, evidence)
        ──< audit_log
```

`talents` keeps the searchable summary: name, headline, summary, location, education level (highest), years of experience (derived), availability status, owner, consent status, `search_tsv`, `embedding`, `provenance jsonb`.

## 5. Proposed migration pipeline

1. **Inventory** every file → `cv_files` (sha256 removes the 196 duplicates; folder name → position label; folder year or file-name time → applied date).
2. **Extract text**: PDF text layer for ~95%; `.doc/.docx` converted to PDF; ~5% scans to a vision model.
3. **Parse with a model** that reads the PDF layout (two-column templates) into a strict JSON schema with per-field confidence, null if absent → `cv_parses`. One-off cost for ~4,650 unique CVs ≈ **US$25–75** (at the report's US$0.005–0.015 per CV; re-measure on 30–50 CVs first).
4. **Import sheets** into `import_records`, with the column map confirmed by the user, normalising phones, dates, gender, education and channels.
5. **Normalise and de-duplicate**: exact phone/email → same talent; similar name + same DOB → "possible duplicate" queue. Never merge on name alone.
6. **Review**: TA approves drafts (rules from Q-012), resolves duplicates and conflicts.
7. **Load**: create talents, applications, skills; build the search index and embeddings.
8. **Reconciliation report**: files in vs talents/applications created, duplicates merged, rejected items, unparsed scans.

## 6. Decisions needed from the user (logged in open-questions.md)

Q-009 sensitive sheets · Q-010 which years to migrate (retention) · Q-011 position-code meanings · Q-012 approval rule for the bulk migration · Q-013 FB form column meanings.
