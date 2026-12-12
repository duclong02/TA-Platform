# ADR-0010 CV upload to R2: presigned PUT, size enforcement, incoming-area cleanup

Status: **Accepted** (2026-12-12, Q-046: "Approve all", D-03). Proposed 2026-12-11; round-2 changes (G2-04 item 3, G2-06/Q-050, G2-19, G2-10) are marked "Round 2".
Requirements: BE-030 (AC1–AC5), BE-043, NFR-005, NFR-006 (10 MB), NFR-008, FE-020, INT-006 steps 2–4, INT-014.

## Context
Bytes go browser → R2 via a short-lived signed URL (NFR-008). Max 10 MB per uploaded file/photo. BE-030 AC3 asks to enforce the size in the signed URL **if R2 supports a size condition**, otherwise at `completeCvUpload`. Incoming objects must be deleted on rejection, on duplicate, and when an upload is not completed within 24 hours.

## What R2 supports (checked)
- R2 presigned URLs support GET/HEAD/PUT/DELETE; **POST policy uploads (the S3 mechanism with a `content-length-range` condition) are not supported** ([R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)).
- The same page documents that headers included in the signature (e.g. `Content-Type`) must match exactly or R2 returns 403 `SignatureDoesNotMatch`. It does **not** document signing `Content-Length`. Community reports suggest R2 honours a signed `Content-Length`, but that is not an official source.
- Conclusion: R2 has **no documented size-range condition**. BE-030 AC3's fallback applies.

## Options
| # | Option | Verdict |
|---|---|---|
| A | **Authoritative check at `completeCvUpload`** (`HeadObject` size ≤ 10 MB, then magic bytes on the first bytes) + defence in depth: sign the exact declared `Content-Length` and `Content-Type` in the presigned PUT (declared size must be ≤ 10 MB at `createCvUpload`) | **Accepted** |
| B | Proxy the bytes through the Worker/API and count them | Rejected: breaks NFR-008's "file bytes go directly to storage", spends Worker/API time |
| C | Presigned POST with `content-length-range` | Not supported by R2 |

## Decision (A)
**createCvUpload** (`POST /api/v1/cv-uploads`): checks declared type + extension against the allow-list (PDF, DOC, DOCX, JPEG, PNG, HEIC/HEIF), declared size ≤ 10,485,760 bytes per file, photos ≤ 10 per capture (Default page limit, BE-030). Creates an `uploads` row (`expires_at = now()+24h`) and returns one presigned PUT per file for key `incoming/<uploadId>/<index>` (keys are generated; file names never reach storage keys or the file system), expiry **10 minutes**, signed headers `Content-Type` and `Content-Length` (= declared size).

**Round 2 — normative error codes and browser quirks (G2-19).**
- The request schema has no type enum, size maximum or 10-item limit; the backend answers the specific codes: wrong type → 400 `UPLOAD_TYPE_NOT_ALLOWED`; too large → 400 `UPLOAD_TOO_LARGE`; too many photos (or more than one document) → 400 `TOO_MANY_PAGES`. `VALIDATION_FAILED` is only for structural errors. TC-050/TC-055/TC-085 assert these codes.
- Desktop browsers often report HEIC as `image/heif` or give an empty `File.type`. `image/heif` is allowed; an empty type is sent as `""` and the backend picks the type from the extension (`.heic/.heif/.jpg/.jpeg/.png/.pdf/.doc/.docx`). The magic bytes at completion stay authoritative.
- `Content-Length` is a forbidden request header in browser `fetch`: the FE cannot set it; the browser sets it from the body. The FE sends the unmodified `File`, so the length equals the declared, signed size. Only `Content-Type` is sent explicitly.

**completeCvUpload** (`POST /api/v1/cv-uploads/{uploadId}/complete`), in order:
1. `HeadObject` each part: missing → 400 `UPLOAD_INCOMPLETE`; size > 10 MB → 400 `UPLOAD_TOO_LARGE` + delete all parts.
2. Read the first 64 bytes: magic bytes must match an allowed type (`%PDF-`, OLE2 `D0 CF 11 E0` for DOC, ZIP + `[Content_Types].xml`/`word/` for DOCX, JPEG `FF D8 FF`, PNG, HEIC/HEIF `ftypheic/heix/hevc/mif1/msf1`) → else 400 `UPLOAD_TYPE_NOT_ALLOWED` + delete parts (INT-006.4r).
3. **Round 2 (Q-050):** a single PDF/DOC/DOCX is streamed to compute its SHA-256. Images (a photo capture, or a single JPEG/PNG/HEIC document) are combined **in the API** into one PDF by the isolated combine step of ADR-0011 (header-checked pixel cap, child process with memory/CPU/time limits, one combine at a time per instance), and the file identity is the **SHA-256 of the combined PDF** (D-11 as chosen by the user). The combined PDF is deterministic (fixed metadata, no timestamps, EXIF orientation applied, metadata incl. GPS stripped), so the same photos in the same order give the same SHA-256 on the same image version. Combine failures: a photo over the pixel cap → 400 `IMAGE_TOO_LARGE`; undecodable photo or a limit hit → 400 `UPLOAD_UNREADABLE`; both delete the parts. A busy combine slot for more than 20 s → 503 `SERVICE_UNAVAILABLE` (retryable; parts kept until the 24 h expiry).
4. If the SHA-256 exists → 200 `{ outcome: "DUPLICATE_FILE", existing… }`, delete incoming parts, no new parse item (INT-006.4s, AC1, AC5).
5. Else copy to `cv/<sha256>.pdf|docx|…`, delete incoming parts, insert `cv_files` + `parse_items(PROCESSING)` in one transaction, enqueue (ADR-0009) → 202.

**Incoming cleanup (24 h)** — round 2 fixes the contradiction with ADR-0009 (G2-04 item 3):
- Cloud Scheduler calls `runMaintenance` **hourly** (production and staging, see below). The hourly run is **R2-only**: it lists `incoming/` and deletes objects older than 24 h. It does **not** touch the database, so it does not wake Neon. Worst case an abandoned object lives 25 h (D-03, accepted in Q-046; TC-052 checks at 24 h and 25 h with an injected clock).
- `uploads` rows of expired uploads are marked `EXPIRED` lazily: on the next read of that upload, and in the **daily** database part of maintenance (02:00 Asia/Ho_Chi_Minh, the same Neon wake as the backup; ADR-0009 has the CU-hour count).
- Backstop: R2 lifecycle rule on prefix `incoming/` with `Expiration Days = 2`. R2 says objects are typically removed within 24 h of the expiry time ([R2 object lifecycles](https://developers.cloudflare.com/r2/buckets/object-lifecycles)), so lifecycle alone cannot meet a 24 h bound — hence the hourly sweep.
- Cost: `DeleteObject` free; `ListObjects` Class A (1 M/month free) — 720 hourly lists/month per environment ([R2 pricing](https://developers.cloudflare.com/r2/pricing)).
- **Round 2 (G2-10, G2-08): staging has its own Cloud Scheduler jobs** (maintenance hourly, backup daily, restore test monthly), the same cadence as production. Cloud Scheduler gives 3 free jobs per billing account and charges $0.10 per extra job per month ([Cloud Scheduler pricing](https://cloud.google.com/scheduler/pricing)), so staging's 3 jobs cost about $0.30/month (round 3: with the `ops-hourly` job of ADR-0012 there are 4 per environment, ≈ $0.50/month for both). This is within the small Google Cloud charges the user accepted in Q-048, uses no GitHub Actions minutes, and lets TC-099/TC-132 observe a real scheduler firing in staging. This replaces round 1's D-17 ("staging triggered from CI").

**Downloads** (`getCvFileLink`): presigned GET, expiry 5 minutes, `response-content-disposition=inline`, only for signed-in users (BE-030 AC2).

## Consequences
- A malicious client can upload a larger object than declared only if R2 ignores the signed `Content-Length`; it is still rejected and deleted at completion; storage exposure ≤ 10 min of URL validity + 25 h sweep. A spike (T-033) records R2's actual behaviour.
- R2 bucket CORS: `AllowedOrigins=[frontend origin]`, `AllowedMethods=[PUT,GET]`, `AllowedHeaders=[content-type]`.
- BE-030 AC5 tolerance: "no incoming object remains" is checked at 25 h, not exactly 24 h (D-03).
- Combining in the API makes `completeCvUpload` for photo captures slower (seconds) and needs the isolation of ADR-0011; identical photos re-submitted after a backend image upgrade may hash differently (a new libvips/libheif version can change the bytes); the phone/email duplicate check still catches the talent.
