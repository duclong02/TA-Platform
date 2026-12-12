# ADR-0005 Private file storage: Cloudflare R2

Status: **Accepted** (2026-12-11). Source: Q-024, Q-026 ("Frontend and CV files on Cloudflare (free)"), NFR-003, NFR-005, NFR-008.

## Decision
- R2 buckets per environment, all private (no public access, no r2.dev URL): `tahub-<env>-cv` (prefixes `incoming/` and `cv/`), `tahub-<env>-backups` (ADR-0012).
- Browser reads and writes bytes only through short-lived presigned URLs on the S3 API endpoint; the backend holds the R2 API token.
- Bucket CORS allows `PUT`/`GET` from the environment's frontend origin only.

## Facts checked
- Presigned URLs support GET, HEAD, PUT, DELETE; **POST (form/policy uploads) is not supported**; expiry 1 s – 7 days; they work only on `<ACCOUNT_ID>.r2.cloudflarestorage.com`, not custom domains; browser use needs bucket CORS ([R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)).
- Free tier: 10 GB-month storage, 1 M Class A, 10 M Class B operations per month, free egress; `DeleteObject` is free; `PutObject`/`ListObjects` are Class A, `HeadObject`/`GetObject` Class B ([R2 pricing](https://developers.cloudflare.com/r2/pricing)).

## Consequences
- Size enforcement and incoming cleanup are settled in ADR-0010 (Accepted).
