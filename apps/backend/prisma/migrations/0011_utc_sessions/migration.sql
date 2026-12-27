-- 0011 database sessions run in UTC (T-010; CTO decision #39). Forward only.
-- The application depends on it: @prisma/adapter-pg sends a DateTime without an offset and reads a
-- timestamptz by replacing its offset with +00:00, so in another session zone every stored instant
-- is off by that offset. Two defaults, each applied at the start of a new server session:
--   each runtime role of 0010 (wins over a database default), and
--   this database (for the owner and any role made later).
-- The application pool also asks for UTC itself (database.module.ts).
-- https://www.postgresql.org/docs/17/sql-alterrole.html
-- A migrating role that may not set one of them gets a warning, as in 0010.
DO $$
DECLARE
  r text;
BEGIN
  FOR r IN
    SELECT rolname FROM pg_roles WHERE rolname IN ('tahub_app', 'tahub_ops_ro', 'tahub_backup')
  LOOP
    BEGIN
      EXECUTE format('ALTER ROLE %I SET timezone TO %L', r, 'UTC');
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE WARNING '0011: % may not set the time zone of %', current_user, r;
    END;
  END LOOP;

  BEGIN
    EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE WARNING '0011: % may not set the time zone of database %', current_user, current_database();
  END;
END
$$;
