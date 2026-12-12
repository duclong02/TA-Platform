# ADR-0013 Data access and migrations: Prisma ORM with SQL migrations

Status: **Accepted** (2026-12-12, Q-046: "Approve all"). Proposed 2026-12-11; round-2 changes listed under "Round 2" where any.
Requirements: BE-010 (data model), BE-012 (optimistic `version`), BE-013 (search), BE-014 (cascade delete), NFR-004, NFR-009.

## Options
| # | Option | Pros | Cons |
|---|---|---|---|
| A | **Prisma ORM** (schema file + `prisma migrate`, SQL migration files) | Typed client; NestJS has an official Prisma recipe ([docs.nestjs.com/recipes/prisma](https://docs.nestjs.com/recipes/prisma)); migrations are plain SQL and can be customised with `--create-only` for features the schema can't express ([Prisma: unsupported database features](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/unsupported-database-features)); Neon documents the pooled/direct URL split for it ([Neon: Prisma migrations](https://neon.com/docs/guides/prisma-migrations)) | Search SQL (unaccent/trigram) needs `$queryRaw`; one more abstraction |
| B | Drizzle ORM + drizzle-kit | SQL-like, light | Smaller NestJS ecosystem; less familiar to most maintainers |
| C | TypeORM | Nest's classic default | Weaker migration story, decorator entities drift |
| D | Kysely + plain SQL migrations | Full SQL control | More hand-written code |

## Decision (A, accepted)
- Prisma (current major) in `apps/backend/prisma/`; runtime `DATABASE_URL` = Neon pooled; `DATABASE_URL_UNPOOLED` for `prisma migrate deploy`.
- Custom SQL in migrations for: `CREATE EXTENSION unaccent, pg_trgm`; immutable `f_unaccent()` wrapper; search columns and GIN trigram indexes (ADR-0014); append-only guard on `audit_log` (trigger rejecting UPDATE/DELETE, BE-040 AC1).
- Optimistic concurrency: every mutable aggregate has `version int`; updates use `updateMany({ where: { id, version } , data: { …, version: { increment: 1 } } })` and treat count 0 as 409 `VERSION_CONFLICT`.
- Migration policy: forward-only, **expand → migrate → contract** across releases; `migrate deploy` runs as a CI step before the new revision gets traffic; destructive changes need a separate release.

## Consequences
- Prisma version pinned; upgrades are planned tasks.
- Integration tests run against a real Postgres 17 (docker) with the same migrations (no SQLite).
