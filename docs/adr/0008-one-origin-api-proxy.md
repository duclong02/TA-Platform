# ADR-0008 One-origin API: a Cloudflare Worker serves the static app and forwards `/api/*` to Cloud Run

Status: **Accepted** (2026-12-12, Q-046: "Approve all", D-01). Proposed 2026-12-11; round-2 changes below.
Requirements: NFR-007, NFR-008 (Q-040 "No domain for now"), BE-002 (rate limit by client IP), FE-002 AC5, interactions.md "Conventions".

## Context
There is no custom domain (Q-040). The frontend lives on a Cloudflare address and the backend on a `*.run.app` address. A session cookie set by `run.app` and read from the frontend's site would be a third-party cookie, which iPhone Safari blocks. So the API must be reached through the frontend's own origin, inside the Cloudflare **free** plan, and the backend must still see the real client IP for BE-002 rate limits.

## Options
| # | Option | Free plan? | Verdict |
|---|---|---|---|
| A | **One Worker with static assets** on `tahub-<env>.<account>.workers.dev`; `run_worker_first: ["/api/*"]`; the Worker forwards `/api/*` to Cloud Run with `fetch()`; every other path is a free static-asset request | Yes | **Accepted** |
| B | Cloudflare Pages + a Pages Function at `functions/api/[[path]].ts` doing the same forwarding | Yes (Functions count as Workers requests) | Works; Cloudflare now steers new projects to Workers static assets; two products to configure instead of one |
| C | Next.js `rewrites` to Cloud Run | No — rewrites are unsupported with `output: 'export'` ([Next.js static exports](https://nextjs.org/docs/app/guides/static-exports)) | Rejected |
| D | Cloudflare DNS-proxied custom hostname + Origin Rules to Cloud Run | Needs a zone/domain | Rejected (Q-040) |
| E | Token in `Authorization` header stored in `localStorage` (no cookie) | Yes | Rejected: exposes the session to XSS; NFR-008 asks for a first-party session cookie |

## Decision (A, accepted)
1. `apps/frontend/edge/worker.ts` + `wrangler.jsonc`: `assets.directory = out/`, `not_found_handling = "single-page-application"`, `run_worker_first = ["/api/*"]`.
2. For `/api/*` the Worker:
   - forwards method, path, query, body and headers to `API_ORIGIN` (the `tahub-api` Cloud Run URL), with `redirect: "manual"`;
   - strips any incoming `X-Client-IP`, `X-Proxy-Auth`, `X-Real-IP`, `X-Forwarded-For` from the browser;
   - sets `X-Client-IP` = incoming `CF-Connecting-IP`, `X-Request-Id` (new UUID unless present), and `X-Proxy-Auth` = a shared secret (Worker secret, also in the backend's Secret Manager bundle);
   - returns the backend response unchanged (including `Set-Cookie`), adds `Cache-Control: no-store`.
3. The backend (`tahub-api`) rejects any `/api` request without the correct `X-Proxy-Auth` (403, constant-time compare), and takes the client IP **only** from `X-Client-IP`. It also checks `Origin` on state-changing requests (CSRF, ADR-0015).
4. Session cookie `__Host-tahub_session` (Secure, HttpOnly, Path=/, no Domain, SameSite=Lax) is host-only on the `workers.dev` origin, i.e. first-party.
5. Presigned R2 URLs (ADR-0010) are the only cross-origin browser requests, and need no cookie.
6. **Round 2: no personal data in edge or platform logs (G2-05).** The Worker never logs request URLs, query strings, headers or bodies; it logs at most method, the route template, status, duration and `X-Request-Id`. Personal data never travels in a URL: search text is a POST body (`POST /api/v1/talents/search`), path parameters are UUIDs, and the sign-in token sits in the URL fragment, which browsers do not send. Cloud Run's request log therefore holds only opaque paths. TC-113 checks the staging platform logs for canaries (Cloud Logging query on `run.googleapis.com/requests` and Worker logs) after the full E2E run.
7. **Round 2: exposure of every operation is tagged (`x-roles`, G2-09).** `[PUBLIC]` operations (`requestSignInLink`, `confirmSignInLink`, `getHealth`) need no session but are still reachable only through the Worker: the backend's proxy-secret guard runs before routing for every `/api/*` path, so a direct `run.app` call without the secret gets 403 even for `getHealth`. `getHealth` returns only `{status, version}` and never touches the database. Internal operations are on the separate IAM-only worker service.

## Facts checked
- Requests to static assets are free and unlimited; requests matching `run_worker_first` patterns always invoke the Worker and, on the free plan, get 429 when the daily request limit is exceeded ([static assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations); [Worker script routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)).
- Workers Free: 100,000 requests/day; 10 ms CPU per request, and **waiting on `fetch()` does not count as CPU time**; 50 subrequests per invocation; request body up to 100 MB on a free domain ([Workers limits](https://developers.cloudflare.com/workers/platform/limits)).
- For subrequests to a destination not proxied by Cloudflare, the Worker may set `CF-Connecting-IP`, and `x-real-ip` is stripped by default ([Cloudflare HTTP request headers](https://developers.cloudflare.com/fundamentals/reference/http-request-headers)). We use our own `X-Client-IP` header to avoid relying on that behaviour, and authenticate it with the shared secret.
- `__Host-` cookies must be Secure, set from HTTPS, have no Domain, and Path=/; SameSite=Lax cookies are not sent on cross-site `fetch()` or cross-site POST ([MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)).

## Proxy-secret control: tests (round 2, G2-09)
The control has its own TC: **TC-121** (proxy bypass and header spoofing; task **T-067**). It covers: every `/api` path called directly on the `run.app` URL without `X-Proxy-Auth`, or with a wrong one, gets 403 and no side effect (no email, no session); browser-sent `X-Client-IP`, `X-Proxy-Auth`, `X-Real-IP` and `X-Forwarded-For` are replaced by the Worker; the rate limit (TC-011) is keyed on the Worker-set IP only; secret rotation with the dual-key window accepts old and new keys and then only the new one.

## Consequences
- Every API call costs one Worker request: budget ≈ TA team traffic + polling (FE-020: one call per 3 s per open upload, ≤ 40 per upload). Far below 100,000/day; the usage indicator / alerting watches it (R-004).
- The `run.app` URL stays publicly reachable but useless without the secret; secret rotation = update Worker secret + backend secret, deploy backend first accepting both (dual-key window).
- Rollback of the frontend is `wrangler rollback` (independent of the backend).
- Moving to a custom domain later (premium) keeps the same design: the Worker route moves to the domain.
