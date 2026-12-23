-- 0008 (BE-011, BE-013 AC2, ADR-0014). Forward only.
-- Replaces the btree text_pattern_ops index of 0004: Prisma does not model an operator class on a
-- btree index, so `prisma migrate diff` reported drift against schema.prisma for ever. Now:
-- a plain btree for the exact phone/email keys (`=`, `= ANY`), and a GIN trigram index (pg_trgm,
-- installed in 0001) for the email prefix search (`LIKE 'prefix%'`).

-- DropIndex
DROP INDEX "talent_contacts_normalized_value_idx";

-- CreateIndex
CREATE INDEX "talent_contacts_normalized_value_idx" ON "talent_contacts"("normalized_value");

-- CreateIndex
CREATE INDEX "talent_contacts_normalized_value_trgm_idx" ON "talent_contacts" USING GIN ("normalized_value" gin_trgm_ops);
