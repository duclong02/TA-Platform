-- ADR-0012 round 2: every write statement must leave the marker newer than before, or the backup job
-- reads "nothing changed" and copies the previous dump. last_write_at is TIMESTAMPTZ(3), so the
-- 0001 function repeated a value for writes within one millisecond (and could go back if the server
-- clock was stepped back). Under a burst the marker runs slightly ahead of the clock: it is only
-- ever compared with an earlier marker, never with the time of day.
-- A concurrent writer waits on the row lock and, under READ COMMITTED, computes from the new value:
-- https://www.postgresql.org/docs/current/transaction-iso.html#XACT-READ-COMMITTED
CREATE OR REPLACE FUNCTION public.bump_db_write_marker() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  UPDATE "db_write_marker"
    SET "last_write_at" = GREATEST(clock_timestamp(), "last_write_at" + interval '1 millisecond')
    WHERE "id" = 1;
  RETURN NULL;
END
$$;
