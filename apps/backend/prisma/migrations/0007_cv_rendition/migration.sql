-- 0007 CV preview rendition (decision #28; BE-034 AC2, BE-044 sizes). Forward only.
-- The parse job stores the PDF it converted a DOC/DOCX to at cv/<sha256>.rendition.pdf and records
-- the key (rendition_key, since 0005) and its size here, in the result transaction, so usage counts
-- it and clean-up deletes it with the original.

-- AlterTable
ALTER TABLE "cv_files" ADD COLUMN "rendition_size_bytes" INTEGER;

-- custom: the size is known exactly when the rendition is.
ALTER TABLE "cv_files"
  ADD CONSTRAINT "cv_files_rendition_check" CHECK (
    ("rendition_key" IS NULL AND "rendition_size_bytes" IS NULL)
    OR ("rendition_key" IS NOT NULL AND "rendition_size_bytes" IS NOT NULL AND "rendition_size_bytes" >= 0)
  );
