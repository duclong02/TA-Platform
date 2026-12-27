-- 0013 storage drift per day (R1-05 of G3M M1.5 review 1; T-051 drift alert). Forward only.
-- Bytes listed in the CV bucket minus bytes recorded, as the daily maintenance measured them; can be
-- negative. NULL = not measured. The maintenance compares a day with the day before. No new rights:
-- the grants of 0010 are on the table.
ALTER TABLE "usage_counters" ADD COLUMN "storage_drift_bytes" BIGINT;
