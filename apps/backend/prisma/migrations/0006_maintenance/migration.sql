-- 0006 maintenance (T-041; BE-044 sizes, BE-014 storage-delete retries, INT-014). Forward only.
-- usage_counters: one row per daily maintenance run with the database and storage sizes (read by
-- getUsage, T-063, and by the tahub-ops job's 80% email, T-070). No personal data.
-- storage_delete_outbox: storage keys whose delete failed (BE-014 permanent deletion, T-047);
-- the daily maintenance retries them. Keys only (generated, no file names, ADR-0010).

-- CreateTable
CREATE TABLE "usage_counters" (
    "id" BIGSERIAL NOT NULL,
    "measured_at" TIMESTAMPTZ(3) NOT NULL,
    "db_bytes" BIGINT NOT NULL,
    "storage_bytes" BIGINT NOT NULL,
    "incoming_bytes" BIGINT NOT NULL,

    CONSTRAINT "usage_counters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storage_delete_outbox" (
    "id" BIGSERIAL NOT NULL,
    "storage_key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_attempt_at" TIMESTAMPTZ(3),

    CONSTRAINT "storage_delete_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "usage_counters_measured_at_idx" ON "usage_counters"("measured_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "storage_delete_outbox_storage_key_key" ON "storage_delete_outbox"("storage_key");

-- custom: only generated keys (ADR-0010) and non-negative sizes.
ALTER TABLE "storage_delete_outbox"
  ADD CONSTRAINT "storage_delete_outbox_key_check" CHECK ("storage_key" ~ '^(incoming|cv)/[0-9a-z./-]+$'),
  ADD CONSTRAINT "storage_delete_outbox_attempts_check" CHECK ("attempts" >= 0);
ALTER TABLE "usage_counters"
  ADD CONSTRAINT "usage_counters_sizes_check" CHECK ("db_bytes" >= 0 AND "storage_bytes" >= 0 AND "incoming_bytes" >= 0);
