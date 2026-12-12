# ADR-0004 Database: PostgreSQL on Neon (Singapore)

Status: **Accepted** (2026-12-11). Source: Q-026 (free Postgres, e.g. Neon), NFR-003, NFR-009 (Neon in Singapore, G1-12).

## Decision
- Neon free plan, region AWS `ap-southeast-1` (Singapore), Postgres 17 (or 18 if Neon default), one Neon **project per environment** (staging, production) so each gets its own free allowance.
- App runtime uses the **pooled** connection string; migrations use the **direct** string ([Neon: Prisma migrations](https://neon.com/docs/guides/prisma-migrations)).
- Extensions `unaccent` and `pg_trgm` (both supported on Neon PG 17/18, [Neon extensions](https://neon.com/docs/extensions/pg-extensions)) for ADR-0014.

## Facts checked ([Neon Free plan](https://neon.com/docs/introduction/free-plan), retrieved 2026-12-11)
- Storage **1 GB per project** (20 GB account total). The usage indicator reads its limits from configuration, starting at 1 GB (D-15, settled in Q-053).
- 100 CU-hours per project per month; computes suspend after 5 minutes idle (cannot be disabled on Free).
- Instant restore window up to 6 hours → daily logical backups are needed (BE-045, ADR-0012).
- Egress 5 GB per project per month → constrains daily `pg_dump` size (ADR-0012, risk R-006).

## Consequences
- First query after idle pays a Neon cold start (~hundreds of ms); p95 targets (NFR-006) are measured warm and cold separately in the perf test.
- Nothing may poll the database on a short schedule, or Neon never suspends and the 100 CU-hours run out (drives ADR-0009 sweep design).
- Round 2 (2026-12-12, G2-04, Q-047): running out of CU-hours, egress or storage restricts the project until the next period or an upgrade, so these are hard limits. Production runs at a fixed 0.25 CU on Free (CU-hour budget in ADR-0009); usage is read from the Neon API and alerted at 70% to every active Admin, and the user upgrades Neon before suspension (ADR-0012). The application must never call the database from a short timer or from the health check (`getHealth` does no DB call).
