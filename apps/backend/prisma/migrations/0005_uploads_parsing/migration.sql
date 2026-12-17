-- 0005 uploads, CV files and parse items (T-035, written with T-033/T-034 in view; BE-030,
-- BE-031, BE-032, BE-034, BE-042; ADR-0009, ADR-0010, ADR-0013). Forward only (expand).
-- Tables follow schema.prisma; CHECK constraints and triggers are migration-only ("custom").
-- No column holds CV text: drafts hold only the extracted talent fields TA reviews (BE-031),
-- never hobbies, bank, insurance or health data (NFR-005, BE-010 AC2).

-- CreateEnum
CREATE TYPE "upload_kind" AS ENUM ('document', 'photos');

-- CreateEnum
CREATE TYPE "upload_status" AS ENUM ('PENDING', 'COMPLETED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "parse_status" AS ENUM ('PROCESSING', 'PARSED', 'FAILED', 'APPROVED', 'RESOLVED_MANUALLY');

-- CreateTable
CREATE TABLE "uploads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" "upload_kind" NOT NULL,
    "status" "upload_status" NOT NULL DEFAULT 'PENDING',
    "consent_source" "consent_source" NOT NULL DEFAULT 'job_portal',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "parse_item_id" UUID,

    CONSTRAINT "uploads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upload_parts" (
    "upload_id" UUID NOT NULL,
    "index" INTEGER NOT NULL,
    "file_name" TEXT,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,

    CONSTRAINT "upload_parts_pkey" PRIMARY KEY ("upload_id", "index")
);

-- CreateTable
CREATE TABLE "cv_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sha256" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "rendition_key" TEXT,
    "mime_type" TEXT NOT NULL,
    "original_file_name" TEXT,
    "size_bytes" INTEGER NOT NULL,
    "pages" INTEGER,
    "has_text_layer" BOOLEAN,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cv_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parse_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "cv_file_id" UUID NOT NULL,
    "upload_id" UUID,
    "status" "parse_status" NOT NULL DEFAULT 'PROCESSING',
    "reasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "draft" JSONB,
    "provenance" JSONB,
    "consent_source" "consent_source" NOT NULL DEFAULT 'job_portal',
    "version" INTEGER NOT NULL DEFAULT 1,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "attempt_generation" INTEGER NOT NULL DEFAULT 0,
    "processing_started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "total_pages" INTEGER,
    "pages_read" INTEGER,
    "uploaded_by" UUID,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "talent_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parse_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cv_files_sha256_key" ON "cv_files"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "cv_files_storage_key_key" ON "cv_files"("storage_key");

-- CreateIndex
CREATE INDEX "uploads_status_expires_at_idx" ON "uploads"("status", "expires_at");

-- CreateIndex
CREATE INDEX "parse_items_status_created_at_idx" ON "parse_items"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "parse_items_cv_file_id_idx" ON "parse_items"("cv_file_id");

-- AddForeignKey
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_parts" ADD CONSTRAINT "upload_parts_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cv_files" ADD CONSTRAINT "cv_files_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parse_items" ADD CONSTRAINT "parse_items_cv_file_id_fkey" FOREIGN KEY ("cv_file_id") REFERENCES "cv_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parse_items" ADD CONSTRAINT "parse_items_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parse_items" ADD CONSTRAINT "parse_items_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parse_items" ADD CONSTRAINT "parse_items_resolved_by_fkey" FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parse_items" ADD CONSTRAINT "parse_items_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_parse_item_id_fkey" FOREIGN KEY ("parse_item_id") REFERENCES "parse_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey (expand of 0002: applications.cv_file_id now references cv_files)
ALTER TABLE "applications" ADD CONSTRAINT "applications_cv_file_id_fkey" FOREIGN KEY ("cv_file_id") REFERENCES "cv_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- custom: value rules Prisma cannot express
ALTER TABLE "upload_parts"
  ADD CONSTRAINT "upload_parts_index_check" CHECK ("index" BETWEEN 0 AND 49),
  ADD CONSTRAINT "upload_parts_size_check" CHECK ("size_bytes" BETWEEN 1 AND 10485760);
ALTER TABLE "cv_files"
  ADD CONSTRAINT "cv_files_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "cv_files_storage_key_check" CHECK ("storage_key" ~ '^cv/[0-9a-f]{64}\.[a-z]+$'),
  ADD CONSTRAINT "cv_files_size_check" CHECK ("size_bytes" >= 1),
  ADD CONSTRAINT "cv_files_pages_check" CHECK ("pages" IS NULL OR "pages" >= 0);
-- FailedReasonCode of the contract; FAILED has reasons, every other status has none (BE-032).
-- pagesRead and totalPages are both null or both set, and pagesRead <= totalPages (FE-021 AC4).
ALTER TABLE "parse_items"
  ADD CONSTRAINT "parse_items_reasons_check" CHECK ("reasons" <@ ARRAY['FILE_UNREADABLE', 'FILE_TOO_LONG', 'PARSER_ERROR', 'NAME_MISSING', 'CONTACT_MISSING']::TEXT[]),
  ADD CONSTRAINT "parse_items_failed_reasons_check" CHECK (("status" = 'FAILED') = (cardinality("reasons") > 0)),
  ADD CONSTRAINT "parse_items_processing_check" CHECK ("status" <> 'PROCESSING' OR "processing_started_at" IS NOT NULL),
  ADD CONSTRAINT "parse_items_pages_check" CHECK (("pages_read" IS NULL) = ("total_pages" IS NULL) AND ("pages_read" IS NULL OR ("pages_read" >= 0 AND "pages_read" <= "total_pages"))),
  ADD CONSTRAINT "parse_items_attempt_check" CHECK ("attempt" >= 0 AND "attempt_generation" >= 0);

-- custom: these tables hold business data, so a write marks the day for the backup (ADR-0012 round 2).
CREATE TRIGGER uploads_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "uploads"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER upload_parts_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "upload_parts"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER cv_files_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "cv_files"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER parse_items_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "parse_items"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
