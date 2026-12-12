# ADR-0002 Backend: TypeScript / NestJS on Google Cloud Run (Singapore)

Status: **Accepted** (2026-12-11). Source: Q-022 ("TypeScript / NestJS (Recommended)"), Q-026 ("Google Cloud Run (Recommended)"), NFR-002, NFR-003.

## Context
Backend language chosen in Q-022; hosting in Q-026 after the user learned that NestJS does not fit Cloudflare's free plan.

## Decision
- NestJS (TypeScript, strict mode) on Node.js 24 LTS.
- Google Cloud Run, region `asia-southeast1` (Singapore), request-based billing, scale to zero, deployed from a container image in Artifact Registry (same region).
- Two Cloud Run services built from one image (`tahub-api`, `tahub-worker`) — see ADR-0011 (Accepted, Q-046).

## Facts checked (source-driven)
- Cloud Run free tier, request-based billing: 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests per month, per billing account; billable time rounded up to 100 ms ([Cloud Run pricing](https://cloud.google.com/run/pricing)). Singapore is listed as Tier 2 pricing; the page applies the free tier as a discount per billing account and names no regional exclusion, but does not say so explicitly → watched by a budget alert (D-16).
- With request-based billing, CPU is "disabled or severely limited" after the response is sent, so no work may run after a request returns ([Cloud Run general tips](https://docs.cloud.google.com/run/docs/tips/general)). This drives ADR-0009.
- Request timeout default 300 s, maximum 3,600 s ([request timeout](https://docs.cloud.google.com/functions/docs/configuring/timeout)).

## Round 2 (2026-12-12): small charges accepted, budget alert US$5 (G2-12, Q-048)
- Cloud Run's free outbound data transfer covers North America only ([Cloud Run pricing](https://cloud.google.com/run/pricing)); traffic from Singapore is billed. Estimated outbound volume per month: API responses to the Cloudflare Worker ≈ 0.75 GB, combined photo PDFs written to R2 ≈ 0.5–1 GB, compressed backups to R2 ≈ 0.7–1.3 GB (ADR-0012), so ≈ 2–3 GB/month, plus Artifact Registry ≈ $0.25 (ADR-0011), Cloud Scheduler ≈ $0.50 (8 jobs, 3 free; ADR-0012 round 3) and Secret Manager ≈ $0.12 (8 versions, 6 free). CI does not pull images from Artifact Registry (ADR-0017 round 3). Expected total ≈ US$1.5/month; the first invoice is checked (D-16).
- The user accepted small Google Cloud charges with a card on file and a **budget alert at US$5/month** (Q-048). The budget notifies every active Admin (Q-049, via the synced notification channels, T-054). The round-1 "$1 alert" and the "spend > $0" upgrade trigger are replaced: the trigger is now "Google Cloud spend > US$5 in a month" (plan §7.1).

## Consequences
- Cold starts on the first request after idle; mitigations in ADR-0011.
- A billing account (card) is required (accepted in Q-026).
