-- 0012 backup_runs (T-053; ADR-0012, BE-045, BE-044). Forward only.
-- One row per run of the backup and restore-test jobs. The jobs INSERT as tahub_backup and never
-- update; the api reads it for the usage indicator. No personal data: dates, sizes, hashes, counts.
-- No db_write_marker trigger here: a backup run must not look like a business write.

CREATE TYPE "backup_kind" AS ENUM ('dump', 'copy_unchanged', 'skipped_quota', 'restore_test');
CREATE TYPE "backup_result" AS ENUM ('ok', 'failed');

CREATE TABLE "backup_runs" (
    "id" BIGSERIAL NOT NULL,
    -- Calendar date in Asia/Ho_Chi_Minh the run acts as; also the dump's file name.
    "run_date" DATE NOT NULL,
    "kind" "backup_kind" NOT NULL,
    -- A dump above 90% of the Neon egress limit because a permanent deletion is pending (Q-058).
    "forced" BOOLEAN NOT NULL DEFAULT false,
    "result" "backup_result" NOT NULL,
    -- The stored object.
    "bytes" BIGINT,
    "sha256" TEXT,
    -- Uncompressed size of a real dump: the expected Neon transfer of the next one.
    "raw_bytes" BIGINT,
    -- Bytes of all dumps kept after this run's retention (usage indicator).
    "kept_bytes" BIGINT,
    -- db_write_marker as the dump saw it; an unmoved marker means the next night is a copy.
    "write_marker" TIMESTAMPTZ(3),
    -- Row count per table in the dump's snapshot; the restore test compares against it.
    "table_rows" JSONB,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "neon_transfer_bytes_before" BIGINT,

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "backup_runs_started_at_idx" ON "backup_runs"("started_at" DESC);

-- tahub_backup may add rows and nothing else (ADR-0012 "Database roles"). SELECT and the default
-- rights of the other roles come from migration 0010; tahub_app only reads this table.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tahub_backup') THEN
    GRANT INSERT ON TABLE public.backup_runs TO tahub_backup;
    GRANT USAGE ON SEQUENCE public.backup_runs_id_seq TO tahub_backup;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tahub_app') THEN
    REVOKE INSERT, UPDATE, DELETE ON TABLE public.backup_runs FROM tahub_app;
  END IF;
END
$$;
