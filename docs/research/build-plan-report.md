# Background research: build plan (Nov 2026). Condensed

> **Background only, not requirements.** A summary of the research report from the planning chat (full report: "Build Plan: Web-Hosted Talent Management and Recruiting System with Zalo Integration for a Vietnam TA Team", 21 Nov 2026). Agents use it to write better questions, recommendations and feasibility checks. Prices and policies change: re-verify before relying on them.

## Proposed stack (to be confirmed in grilling; the user now wants separate BE and FE apps)
- Report's proposal: Next.js (TypeScript) + Supabase (Postgres with pgvector, pg_trgm, unaccent; Supabase Auth + RLS) + Cloudflare R2 for CV files + Gemini Flash (Claude Haiku as fallback) for CV extraction + OpenAI text-embedding-3-small.
- Alternatives the report compared: Next.js + Prisma + Neon (runner-up), Django + Postgres (if the team is Python-first), Laravel, Firebase (poor fit for relational scoring).
- Design principle: one Postgres for relational data, full-text search, vectors, job queue and audit. Every external call (LLM, Zalo, Sheets) runs as an idempotent background job.

## Hosting facts (Nov 2026)
| Service | Free tier | Gotchas | Paid entry |
|---|---|---|---|
| Vercel Hobby | 100 GB transfer | **Non-commercial only**; a company tool is commercial | Pro $20/seat/month |
| Netlify Free | 300 credits/month, commercial OK | Hard cap; site pauses at 0 | $9–20 |
| Cloudflare Workers | 100k req/day, 10 ms CPU | Next.js via OpenNext | $5/month |
| Render | Free web service | Sleeps after 15 min (bad for webhooks); free Postgres expires in 30 days | $7/service |
| Fly.io | No free tier | — | ~$2+/month |
| Supabase | 500 MB DB, 1 GB storage, 5 GB egress | **Pauses after 7 idle days, no backups** | Pro $25 (8 GB DB, 100 GB storage) |
| Neon | 0.5 GB, 100 CU-h | Cold starts | usage-based |
| Cloudflare R2 | 10 GB-month, $0 egress | Card required | $0.015/GB-month |

Sizing estimate: DB ~250–350 MB at 10k talents, ~500–700 MB at 20k (with compact 512-dim halfvec embeddings). CV files ~400 KB each, so ~4 GB at 10k and ~8 GB at 20k.

## Data cleaning notes (Google Sheets)
- Vietnamese text: normalise to NFC; unaccent with a custom "đ" → "d" rule.
- Phones → E.164 (+84), including the 2018 prefix remaps (Viettel 0162–0169 → 032–039; MobiFone 0120 → 070, 0121 → 079, 0122 → 077, 0126 → 076, 0128 → 078; VinaPhone 0123 → 083, 0124 → 084, 0125 → 085, 0127 → 081, 0129 → 082; Vietnamobile 0186 → 056, 0188 → 058; Gmobile 0199 → 059).
- Dates are dd/mm/yyyy. Never auto-merge on name alone (Nguyễn ≈ 39% of the population). Exact phone/email match → merge candidate. Trigram name ≥ 0.85 + DOB/company → "possible duplicate" for TA review.
- Staged import: staging rows → normalise → validate → dedup → TA reviews the diff → commit with audit.

## Matching idea
Hard SQL filters, then a weighted, explainable score. Example weights from the report: must-have skills 35, nice-to-have 10, experience 15, semantic similarity 20, location 10, salary 5, availability 5. Store the score breakdown. Postgres full-text search (`simple` config + unaccent) and pgvector are enough at 20k rows.

## CV / photo parsing
Upload to a private bucket via signed URL → extract text (DOCX/PDF text layer; vision LLM for photos and scans) → JSON schema extraction with per-field confidence ("null if absent") → normalise + dedup → **TA approval screen** (preview + editable fields + duplicate banner). Cost ~US$0.005–0.015 per CV with LLMs, against Affinda ~US$0.055–0.10. Benchmark on 30–50 real CVs first.

## Zalo constraints
- Needs a verified business OA, a ZBS account, and an app on developers.zalo.me with a verified webhook domain, using OAuth v4 (PKCE). **Verification takes the longest: start it in week 1.**
- OA plans (from 1 Jun 2026): Cơ bản free (no API); Tiêu chuẩn 1M VND/yr (no Open API); **Tăng trưởng 2.5M VND/yr (Open API, 100 req/min, 500 out-of-48h msgs/month)**; Toàn diện 6M VND/yr (2,000 req/min).
- Consultation messages via API: only **within 7 days** of the user's last interaction. Free within 48 h; outside 48 h they use the quota, then cost 55 VND.
- ZNS/ZBS template messages go by phone number to non-followers, **only if the recipient has a prior transaction**, using a template pre-approved in 2–3 working days. Recruiting is not explicitly covered: frame templates as application/interview confirmations with an application code. Price ~200–500 VND per message (sources conflict). Keep the report rate below 0.1%/day.
- Tokens: access token ~25 h, refresh token 3 months and **single-use**. Refresh under a lock (~every 20 h) and alert on failure.
- Webhook: verify `X-ZEvent-Signature`, store the raw event, return 200 within ~2 s, process async, dedupe (retries come after 30 s, 5 m, 15 m, 30 m, 1 h).
- Replies carry an OA-scoped `user_id`, **not the phone**. Link them by an application code in the reply, the `user_submit_info` form, or manual TA linking.
- Reply parsing: buttons or 1/2/3 first → VI/EN keywords (diacritic-insensitive) → LLM fallback. Apply automatically only at confidence ≥ 0.85; otherwise send to the TA inbox. Opt-out stops all messages.

## Vietnam personal data law
- Law 91/2025/QH15 (in force since 1 Jan 2026) + Decree 356/2025/ND-CP (replaces Decree 13/2023).
- Art. 25 (recruitment): collect only what recruitment needs; **applicant consent**; **delete non-hired applicants' data unless they agree otherwise**. So a talent pool needs consent per purpose, with expiry.
- Data imported from Sheets = "consent unknown".
- Impact assessment, plus a **cross-border transfer impact assessment** (offshore cloud/LLM), filed within 60 days. Breach notice within 72 h. DPAs with vendors. Penalties up to VND 3 bn or 5% of revenue.
- Do not collect ID numbers, health, religion or family details.

## Report's indicative roadmap and costs
Foundations (wk 1–2) → talents/jobs/import MVP (3–6) → CV parsing (7–9) → matching (9–11) → Zalo (10–14) → hardening & premium (14–16).
Cost: ~$35–55/month in the pilot (Zalo is the unavoidable cost); ~$65–150/month in production.
