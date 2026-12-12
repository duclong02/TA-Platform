# ADR-0006 Sign-in email: Resend from the company domain

Status: **Accepted** (2026-12-11). Source: Q-031 ("Resend free (Recommended)"), Q-044 ("IT adds Resend DNS (Recommended)"), BE-002 AC7, risk R-005.

## Decision
- Resend free plan, API from the backend only, sender `no-reply@<company domain>` after company IT adds Resend's DNS records.
- An `EmailSender` interface with `ResendEmailSender` (staging/production) and `CaptureEmailSender` (local/CI: writes to Mailpit / a test inbox endpoint).

## Facts checked
- Free plan: 3,000 emails/month, **100 emails/day**, 3 domains ([Resend pricing](https://resend.com/docs/knowledge-base/what-is-resend-pricing)). BE-002 rate limits (5/email/h, 20/IP/h) protect this quota.

## Consequences
- Go-live and the first real-user test are blocked until the domain is verified (R-005).
- Staging uses the same verified domain with a different sender address (e.g. `no-reply-staging@`), or a second domain (3 allowed).
