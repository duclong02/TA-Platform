-- 0004 (T-024; BE-013, BE-012, ADR-0014). Forward only.
-- Email search is a lower-case exact or prefix match on talent_contacts.normalized_value
-- (ADR-0014): a btree index with text_pattern_ops serves both `=` (phone/email duplicate keys)
-- and `LIKE 'prefix%'` under any collation, so it replaces the plain index of 0002.
-- talent_history gets an insertion sequence: rows written by one save share their timestamp, and
-- the history is listed newest first in a stable order.

-- DropIndex
DROP INDEX "talent_contacts_normalized_value_idx";

-- CreateIndex
CREATE INDEX "talent_contacts_normalized_value_idx" ON "talent_contacts"("normalized_value" text_pattern_ops);

-- AlterTable
ALTER TABLE "talent_history" ADD COLUMN "seq" BIGSERIAL NOT NULL;

-- DropIndex
DROP INDEX "talent_history_talent_id_at_idx";

-- CreateIndex
CREATE INDEX "talent_history_talent_id_seq_idx" ON "talent_history"("talent_id", "seq");
