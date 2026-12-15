-- 0002 talents (T-022; BE-010, BE-011, BE-012, BE-013, BE-020, BR-010..BR-012, BR-015, NFR-005;
-- ADR-0013, ADR-0014, ADR-0012 round 2). Forward only. Tables follow schema.prisma; the parts
-- Prisma cannot express are marked "custom". Reference data (codes, lists, provinces) is in 0003.
--
-- Data minimisation (Q-009, NFR-005, BE-010 AC2): there is no table or column for hobbies, bank
-- accounts, social-insurance numbers or health (eyesight) answers, and none may be added.
-- cv_files does not exist yet (M1.3): applications.cv_file_id gets its foreign key in that
-- milestone's migration (expand, ADR-0013).

-- CreateEnum
CREATE TYPE "review_status" AS ENUM ('checked', 'unchecked');

-- CreateEnum
CREATE TYPE "consent_status" AS ENUM ('given', 'unknown', 'withdrawn');

-- CreateEnum
CREATE TYPE "consent_source" AS ENUM ('job_portal', 'email', 'form', 'other');

-- CreateEnum
CREATE TYPE "gender" AS ENUM ('male', 'female', 'unspecified');

-- CreateEnum
CREATE TYPE "date_precision" AS ENUM ('day', 'month', 'year', 'unknown');

-- CreateEnum
CREATE TYPE "education_level" AS ENUM ('THCS', 'THPT', 'TRUNG_CAP', 'CAO_DANG', 'DAI_HOC', 'SAU_DAI_HOC', 'SHORT_COURSE', 'OTHER');

-- CreateEnum
CREATE TYPE "skill_category" AS ENUM ('hard', 'soft', 'tool', 'language');

-- CreateEnum
CREATE TYPE "talent_item_kind" AS ENUM ('certificate', 'award');

-- CreateEnum
CREATE TYPE "contact_type" AS ENUM ('phone', 'email');

-- CreateEnum
CREATE TYPE "history_action" AS ENUM ('create', 'update', 'merge', 'owner_change', 'consent_withdrawal', 'approve', 'resolve_manually');

-- CreateEnum
CREATE TYPE "value_list_kind" AS ENUM ('status', 'channel');

-- CreateTable
CREATE TABLE "provinces" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "provinces_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "position_levels" (
    "code" TEXT NOT NULL,
    "meaning" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "position_levels_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "position_departments" (
    "code" TEXT NOT NULL,
    "meaning" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "position_departments_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "positions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "level_code" TEXT NOT NULL,
    "department_code" TEXT,
    "title" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "value_lists" (
    "kind" "value_list_kind" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "value_lists_pkey" PRIMARY KEY ("kind")
);

-- CreateTable
CREATE TABLE "value_list_items" (
    "kind" "value_list_kind" NOT NULL,
    "code" TEXT NOT NULL,
    "label_vi" TEXT NOT NULL,
    "label_en" TEXT NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "value_list_items_pkey" PRIMARY KEY ("kind","code")
);

-- CreateTable
CREATE TABLE "talents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "full_name" TEXT NOT NULL,
    "search_name" TEXT GENERATED ALWAYS AS (lower(f_unaccent(full_name))) STORED,
    "headline" TEXT,
    "summary" TEXT,
    "birth_date" DATE,
    "birth_date_precision" "date_precision",
    "gender" "gender",
    "province_code" TEXT,
    "ward_district_text" TEXT,
    "location_text" TEXT,
    "self_introduction" TEXT,
    "source_channel_list" "value_list_kind" DEFAULT 'channel',
    "source_channel_code" TEXT,
    "owner_id" UUID NOT NULL,
    "consent_status" "consent_status" NOT NULL,
    "review_status" "review_status" NOT NULL DEFAULT 'checked',
    "provenance" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "talents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_contacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "talent_id" UUID NOT NULL,
    "type" "contact_type" NOT NULL,
    "value" TEXT NOT NULL,
    "normalized_value" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "talent_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_experiences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "talent_id" UUID NOT NULL,
    "company" TEXT NOT NULL,
    "title" TEXT,
    "start_month" TEXT,
    "end_month" TEXT,
    "date_precision" "date_precision",
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "bullets" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "talent_experiences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_educations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "talent_id" UUID NOT NULL,
    "level" "education_level",
    "school" TEXT,
    "major" TEXT,
    "start_month" TEXT,
    "end_month" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "talent_educations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_skills" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "talent_id" UUID NOT NULL,
    "raw_text" TEXT NOT NULL,
    "canonical_name" TEXT,
    "category" "skill_category",
    "level" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "talent_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "talent_id" UUID NOT NULL,
    "kind" "talent_item_kind" NOT NULL,
    "name" TEXT NOT NULL,
    "issuer" TEXT,
    "year" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "talent_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "talent_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'recruitment',
    "source" "consent_source" NOT NULL,
    "granted_date" DATE,
    "withdrawn_date" DATE,
    "evidence_note" TEXT,
    "withdrawal_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "talent_id" UUID NOT NULL,
    "position_id" UUID,
    "applied_date" DATE NOT NULL,
    "status_list" "value_list_kind" NOT NULL DEFAULT 'status',
    "status_code" TEXT NOT NULL,
    "channel_list" "value_list_kind" DEFAULT 'channel',
    "channel_code" TEXT,
    "cv_file_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "talent_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" UUID,
    "action" "history_action" NOT NULL,
    "field" TEXT,
    "old_value" JSONB,
    "new_value" JSONB,

    CONSTRAINT "talent_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "provinces_name_key" ON "provinces"("name");

-- CreateIndex
CREATE INDEX "positions_level_code_department_code_idx" ON "positions"("level_code", "department_code");

-- CreateIndex
CREATE INDEX "talents_search_name_idx" ON "talents" USING GIN ("search_name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "talents_updated_at_id_idx" ON "talents"("updated_at" DESC, "id");

-- CreateIndex
CREATE INDEX "talents_review_status_updated_at_idx" ON "talents"("review_status", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "talents_owner_id_idx" ON "talents"("owner_id");

-- CreateIndex
CREATE INDEX "talents_source_channel_list_source_channel_code_idx" ON "talents"("source_channel_list", "source_channel_code");

-- CreateIndex
CREATE INDEX "talents_province_code_idx" ON "talents"("province_code");

-- CreateIndex
CREATE INDEX "talent_contacts_normalized_value_idx" ON "talent_contacts"("normalized_value");

-- CreateIndex
CREATE UNIQUE INDEX "talent_contacts_talent_id_type_value_key" ON "talent_contacts"("talent_id", "type", "value");

-- CreateIndex
CREATE INDEX "talent_experiences_talent_id_idx" ON "talent_experiences"("talent_id");

-- CreateIndex
CREATE INDEX "talent_educations_talent_id_idx" ON "talent_educations"("talent_id");

-- CreateIndex
CREATE INDEX "talent_skills_talent_id_idx" ON "talent_skills"("talent_id");

-- CreateIndex
CREATE INDEX "talent_items_talent_id_idx" ON "talent_items"("talent_id");

-- CreateIndex
CREATE INDEX "consents_talent_id_idx" ON "consents"("talent_id");

-- CreateIndex
CREATE INDEX "applications_talent_id_idx" ON "applications"("talent_id");

-- CreateIndex
CREATE INDEX "applications_position_id_idx" ON "applications"("position_id");

-- CreateIndex
CREATE INDEX "applications_status_list_status_code_idx" ON "applications"("status_list", "status_code");

-- CreateIndex
CREATE INDEX "applications_channel_list_channel_code_idx" ON "applications"("channel_list", "channel_code");

-- CreateIndex
CREATE INDEX "talent_history_talent_id_at_idx" ON "talent_history"("talent_id", "at");

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "positions_level_code_fkey" FOREIGN KEY ("level_code") REFERENCES "position_levels"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "positions_department_code_fkey" FOREIGN KEY ("department_code") REFERENCES "position_departments"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "positions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "value_lists" ADD CONSTRAINT "value_lists_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "value_list_items" ADD CONSTRAINT "value_list_items_kind_fkey" FOREIGN KEY ("kind") REFERENCES "value_lists"("kind") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talents" ADD CONSTRAINT "talents_province_code_fkey" FOREIGN KEY ("province_code") REFERENCES "provinces"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talents" ADD CONSTRAINT "talents_source_channel_list_source_channel_code_fkey" FOREIGN KEY ("source_channel_list", "source_channel_code") REFERENCES "value_list_items"("kind", "code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talents" ADD CONSTRAINT "talents_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talents" ADD CONSTRAINT "talents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talents" ADD CONSTRAINT "talents_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_contacts" ADD CONSTRAINT "talent_contacts_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_experiences" ADD CONSTRAINT "talent_experiences_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_educations" ADD CONSTRAINT "talent_educations_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_skills" ADD CONSTRAINT "talent_skills_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_items" ADD CONSTRAINT "talent_items_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_status_list_status_code_fkey" FOREIGN KEY ("status_list", "status_code") REFERENCES "value_list_items"("kind", "code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_channel_list_channel_code_fkey" FOREIGN KEY ("channel_list", "channel_code") REFERENCES "value_list_items"("kind", "code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_history" ADD CONSTRAINT "talent_history_talent_id_fkey" FOREIGN KEY ("talent_id") REFERENCES "talents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_history" ADD CONSTRAINT "talent_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- custom: value-list codes are referenced through (kind, code), so a value in use cannot be
-- deleted (BE-010 AC5, VALUE_IN_USE). The kind columns are constants. The two beside an optional
-- code are nullable in the table only so that schema.prisma can model an optional relation; the
-- checks make them never null.
ALTER TABLE "talents" ADD CONSTRAINT "talents_source_channel_list_check" CHECK ("source_channel_list" IS NOT NULL AND "source_channel_list" = 'channel');
ALTER TABLE "applications" ADD CONSTRAINT "applications_status_list_check" CHECK ("status_list" = 'status');
ALTER TABLE "applications" ADD CONSTRAINT "applications_channel_list_check" CHECK ("channel_list" IS NOT NULL AND "channel_list" = 'channel');
ALTER TABLE "value_list_items" ADD CONSTRAINT "value_list_items_code_check" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{0,39}$');

-- custom: BE-011 AC3, every stored name is NFC (the search column and the TS key rely on it).
ALTER TABLE "talents" ADD CONSTRAINT "talents_full_name_check" CHECK ("full_name" IS NFC NORMALIZED AND btrim("full_name") <> '');

-- custom: BE-011 contact forms. Emails are lower-case and are their own match key; a phone's
-- match key is the E.164 mobile number, or null when the number is kept as entered (landline,
-- foreign; T-023 default). Values are NFC.
ALTER TABLE "talent_contacts" ADD CONSTRAINT "talent_contacts_value_check" CHECK (
  "value" IS NFC NORMALIZED AND btrim("value") <> ''
  AND (
    ("type" = 'email' AND "value" = lower("value") AND "normalized_value" = "value")
    OR ("type" = 'phone' AND ("normalized_value" IS NULL OR "normalized_value" ~ '^\+84[0-9]{9}$'))
  )
);

-- custom: month fields are 'YYYY-MM' (contract Experience/Education); item year 1950..2100.
ALTER TABLE "talent_experiences" ADD CONSTRAINT "talent_experiences_months_check" CHECK (
  ("start_month" IS NULL OR "start_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
  AND ("end_month" IS NULL OR "end_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
ALTER TABLE "talent_educations" ADD CONSTRAINT "talent_educations_months_check" CHECK (
  ("start_month" IS NULL OR "start_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
  AND ("end_month" IS NULL OR "end_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
ALTER TABLE "talent_items" ADD CONSTRAINT "talent_items_year_check" CHECK ("year" IS NULL OR "year" BETWEEN 1950 AND 2100);

-- custom: consents are for recruitment only (contract Consent.purpose const).
ALTER TABLE "consents" ADD CONSTRAINT "consents_purpose_check" CHECK ("purpose" = 'recruitment');

-- custom: at most one primary contact per talent and type (TC-022). A constraint trigger rather
-- than a partial unique index, which schema.prisma could only express through a preview
-- feature. It locks the talent row first, so two concurrent writers cannot both add a primary.
CREATE FUNCTION public.talent_contacts_one_primary() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW."is_primary" THEN
    PERFORM 1 FROM "talents" WHERE "id" = NEW."talent_id" FOR UPDATE;
    IF (SELECT count(*) FROM "talent_contacts"
          WHERE "talent_id" = NEW."talent_id" AND "type" = NEW."type" AND "is_primary") > 1 THEN
      RAISE EXCEPTION 'a talent has at most one primary % contact', NEW."type"
        USING ERRCODE = 'unique_violation', CONSTRAINT = 'talent_contacts_one_primary';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER talent_contacts_one_primary
  AFTER INSERT OR UPDATE OF "is_primary", "type", "talent_id" ON "talent_contacts"
  FOR EACH ROW EXECUTE FUNCTION public.talent_contacts_one_primary();

-- custom: write marker for the backup job (ADR-0012 round 2), on every business table above.
CREATE TRIGGER provinces_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "provinces"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER position_levels_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "position_levels"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER position_departments_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "position_departments"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER positions_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "positions"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER value_lists_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "value_lists"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER value_list_items_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "value_list_items"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER talents_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "talents"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER talent_contacts_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "talent_contacts"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER talent_experiences_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "talent_experiences"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER talent_educations_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "talent_educations"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER talent_skills_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "talent_skills"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER talent_items_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "talent_items"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER consents_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "consents"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER applications_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "applications"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
CREATE TRIGGER talent_history_bump_db_write_marker
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "talent_history"
  FOR EACH STATEMENT EXECUTE FUNCTION public.bump_db_write_marker();
