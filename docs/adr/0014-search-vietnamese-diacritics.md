# ADR-0014 Talent search with or without Vietnamese diacritics (including đ) at 20,000 rows

Status: **Accepted** (2026-12-12, Q-046: "Approve all"). Proposed 2026-12-11; round-2 changes listed under "Round 2" where any.
Requirements: BE-013 (AC1 `nguyen van a` → `Nguyễn Văn A`, `duc` → `Đức`; AC2 phone in any format; AC3 p95 < 1 s at 20,000), BE-011 (NFC, E.164), NFR-006.

## Options
| # | Option | Verdict |
|---|---|---|
| A | **Postgres `unaccent` + `pg_trgm`**: a normalised `search_name` column and a GIN trigram index; exact-match lookups for phone/email on `talent_contacts.normalized_value` | **Accepted** |
| B | Postgres full-text search (`tsvector`, `simple` config + unaccent) | Word-based; weak for partial names (“ngu”); fine later for summary text |
| C | External search engine (Meilisearch/Typesense/Algolia) | Extra service and data processor for 20k rows; rejected |

## Decision (A, accepted)
- Verified: the default `unaccent.rules` maps `Đ → D` and `đ → d`, and Vietnamese vowels such as `ơ → o`, `ư → u`, `ễ → e` (checked in the PostgreSQL source file `contrib/unaccent/unaccent.rules`, lines 95–96, 230, 240, 860; extension documented at [postgresql.org/docs/18/unaccent.html](https://www.postgresql.org/docs/18/unaccent.html)). Neon supports `unaccent` 1.1 and `pg_trgm` 1.6 ([Neon extensions](https://neon.com/docs/extensions/pg-extensions)).
- `unaccent(text)` cannot be used directly in an index expression because it is not immutable; we create `f_unaccent(text) … IMMUTABLE … AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$` (the two-argument form named in the PostgreSQL docs) and use it in a **stored generated column** `talents.search_name = lower(f_unaccent(full_name))`, plus a GIN `gin_trgm_ops` index on it.
- Query: normalise the input the same way in TypeScript (NFC → lower → strip combining marks → `đ→d`) and in SQL; `WHERE search_name LIKE '%' || $q || '%'` (trigram index used for ≥ 3 chars) ordered by `updated_at DESC`.
- Phone: if the query looks like a phone (≥ 7 digits after stripping), normalise with the BE-011 function and match `talent_contacts.normalized_value = $e164` (btree unique-ish index). Email: lower-cased exact match (btree `talent_contacts_normalized_value_idx`) or prefix `LIKE` (GIN `gin_trgm_ops`, `talent_contacts_normalized_value_trgm_idx`, migration 0008); `text_pattern_ops` was dropped because Prisma cannot round-trip it (CTO decision #31, 2026-12-23).
- Filter `review_status`; pagination by `page/pageSize` with `count(*)` (20k rows: cheap).
- **Round 2 (G2-05):** the query arrives in the body of `POST /talents/search` (operationId `listTalents`), never in a URL, so search text cannot land in Cloud Run or Cloudflare request logs; the app logger redacts `q` like any other personal field.
- **Round 2 (CU budget, ADR-0009):** production Neon runs at a fixed 0.25 CU on the Free plan. The early smoke (T-072, TC-104 at M1.2) measures p95 at that size; if it misses 1 s, the fix is an index/query change first, then a larger compute, which means the Neon paid plan (Q-047 pre-approves upgrading).
- Perf proof: T-055 seeds 20,000 synthetic talents and measures p95 at the API (BE-013 AC3).

## Consequences
- TS and SQL normalisers must agree; a shared golden-file test checks both on the same Vietnamese fixtures.
