# ADR-0003 Frontend: React / Next.js static export served by Cloudflare (free plan)

Status: **Accepted** (2026-12-11). Source: Q-023 ("React / Next.js (Recommended)"), Q-024 ("free cloud like cloudfare."), Q-026, NFR-002, NFR-003, NFR-007.

## Context
NFR-007: static, client-rendered app with no server-side rendering, to fit Cloudflare's free plan (10 ms CPU per Worker request).

## Decision
- Next.js App Router with `output: 'export'`; all data fetched client-side from the one-origin API (ADR-0008).
- Static files deployed as **Cloudflare Workers static assets** (the same Worker also forwards `/api/*`, ADR-0008, Accepted).
- No feature that the static export does not support: no dynamic routes without `generateStaticParams`, no rewrites/redirects/headers in `next.config`, no `cookies()`, no Server Actions, no middleware/proxy, no default image loader ([Next.js static exports – Unsupported Features](https://nextjs.org/docs/app/guides/static-exports)).
- Consequence for routing: record pages use query parameters (e.g. `/talents/view?id=<uuid>`, `/review/item?id=<uuid>`) instead of `[id]` segments, because IDs are unknown at build time. `not_found_handling: "single-page-application"` is set so deep links still load the app.

## Facts checked
- "Requests to static assets are free and unlimited" ([Workers static assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations)).
- Static assets limits: 20,000 files per Worker version, 25 MiB per file ([Workers limits](https://developers.cloudflare.com/workers/platform/limits)).

## Consequences
- The browser holds no secrets; all auth is the first-party session cookie set by the backend through the one-origin proxy.
- The typed API client is generated from `contracts/openapi.yaml` (openapi-typescript + openapi-fetch).
