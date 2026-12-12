# Accounts and setup only the user can do (for M1.0 staging and later)

The agents build and test everything locally first (Q-060). These accounts are needed before staging deploys (T-010), the Neon usage spike (T-068), proxy tests on staging (T-067), CI on GitHub (T-009) and the email-domain test (T-058). They hold your card/billing, so only you can create them. Keep every key out of chat and out of the repo; I'll tell you where each one goes when we wire staging.

| # | What | Steps | Needed by |
|---|---|---|---|
| 1 | **Ask company IT for the email DNS records** (R-005; start now, it takes the longest) | Send the email below. When Resend shows the domain as *Verified*, tell me | T-058 (first real sign-in emails) |
| 2 | **GitHub** private repository `ta-talent-hub` | Create an empty private repo (no README). Tell me the URL. You'll push the local repo yourself (git guardrails block agents from pushing) | T-009 CI |
| 3 | **Google Cloud** project | Create a billing account (card) and one project per environment, e.g. `tahub-stg` and later `tahub-prod`, region **asia-southeast1 (Singapore)**. Create a **budget alert at US$5/month** (Q-048) with your email for now; all Admins are added later | T-010 |
| 4 | **Cloudflare** account | Sign up (free plan). Enable **R2** (asks for a card; free up to 10 GB). Workers stay on the free plan | T-008 deploy, T-010 |
| 5 | **Neon** account | Create an organisation and a project per environment in the **Singapore** region (AWS ap-southeast-1). Later you create **one project-scoped API key per project** (Neon has no read-only key, ADR-0012); only the `tahub-ops` job will hold it | T-010, T-068 |
| 6 | **Resend** account | Sign up (free plan) and add your **company email domain**. Resend shows the DNS records that IT must add (item 1) | T-058 |
| 7 | **Legal/HR** (go-live gates, not needed to build) | R-001: written confirmation before old CVs are migrated. R-003: name who handles the offshore-data paperwork | Go-live (G4) |

## Draft email to company IT (item 1)

> **Subject:** DNS records for a new internal app's sign-in emails
>
> Hi IT team,
>
> Our TA team is building an internal web app (TA Talent Hub). It sends sign-in links by email through **Resend**, from an address on our company domain, e.g. `no-reply@<our domain>`.
>
> Could you please add the DNS records that Resend gives for our domain (SPF and DKIM; I'll forward the exact values from the Resend dashboard)? They only authorise Resend to send on our behalf; no mail is routed through it.
>
> Is a sending subdomain (e.g. `mail.<our domain>`) preferred over the main domain? Either works for us.
>
> Thanks,
> Long
