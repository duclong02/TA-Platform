# ADR-0015 Sign-in and sessions: magic link + server-side session in Postgres, first-party `__Host-` cookie

Status: **Accepted** (2026-12-12, Q-046: "Approve all"). Proposed 2026-12-11; round-2 changes listed under "Round 2" where any.
Requirements: BR-004, BE-001, BE-002 (AC1–AC7), BE-003, BE-040, FE-002, NFR-008, ADR-0008.

## Options
| # | Option | Verdict |
|---|---|---|
| A | **Own implementation**: opaque random tokens, hashed in Postgres; session row per sign-in; cookie carries only the opaque session id | **Accepted**: small surface; immediate sign-out (AC6); exact expiry rule (AC4) |
| B | Stateless JWT in cookie | Rejected: sign-out/deactivation can't take effect immediately (AC6, BE-001 AC3) without a deny-list, i.e. state anyway |
| C | Auth library (e.g. Auth.js / Better Auth magic-link plugin) | Adds framework coupling to a Next.js static export (no server) or to Nest; their defaults (link consumed on GET, cookie names) conflict with BE-002 rules |

## Decision (A, accepted)
- **Request link** (`requestSignInLink`): always 202 with the same body (AC2, AC5). If the email is an active/invited user and rate limits allow (5/email/h, 20/IP/h; IP from `X-Client-IP`, ADR-0008), create `sign_in_links(token_hash=sha256(32 random bytes), user_id, expires_at=now()+1h, used_at null)` and send the link `https://<frontend origin>/sign-in/confirm#t=<token>` (token in the **URL fragment**, so it never reaches server logs or Referer). Rate-limit counters in Postgres (`rate_limit_events`, purged hourly by maintenance).
- **Confirm** (`confirmSignInLink`, POST, body `{token}`): single-use (`UPDATE … SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING`), user must be active → status `invited` becomes `active` on first sign-in. Creates `sessions(id_hash, user_id, expires_at = min(next 23:59:59 Asia/Ho_Chi_Minh, now()+12h))`, sets `Set-Cookie: __Host-tahub_session=<id>; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=<seconds to expires_at>`. Failure → 401 `LINK_INVALID`. Email link scanners doing GET cannot consume it (FE shows a "Sign in" button; AC2 of FE-002).
- **Every API call**: look up session by hash; expired or user deactivated → 401 `UNAUTHENTICATED` (BE-001 AC3, BE-002 AC4). Role guard (`@Roles('ADMIN')`) on admin operations → 403 `FORBIDDEN` (BE-003 AC1).
- **Sign-out** (`signOut`): delete the session row, clear the cookie (AC6).
- **CSRF**: SameSite=Lax + JSON-only bodies + backend checks `Origin` equals the frontend origin on non-GET requests.
- **First Admin** at install: `ADMIN_BOOTSTRAP_EMAIL` env var creates an active Admin if no Admin exists (BE-001 Default).
- Audit: sign-in, sign-out, user changes written to `audit_log` (BE-040).

## Consequences
- One DB read per API call (indexed; fine on Neon).
- Sessions table purged of expired rows by the hourly maintenance.
