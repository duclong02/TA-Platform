-- Rehearsal only, never a real migration: an additive step that the previous release can run on.
ALTER TABLE "talents" ADD COLUMN "rehearsal_note" TEXT;
UPDATE "talents" SET "rehearsal_note" = 'backfilled';
