-- T-010: fails unless migration 0010 gave the runtime roles their rights (setup.sh runs this after
-- setting the passwords; runtime-roles.int-spec.ts runs the same text). Not written as
-- CASE ... ELSE 1/0: Postgres evaluates a constant branch even when it is not taken
-- (https://www.postgresql.org/docs/17/sql-expressions.html#SYNTAX-EXPRESS-EVAL).
DO $$
BEGIN
  IF NOT (
    has_table_privilege('tahub_app', 'public.talents', 'INSERT')
    AND has_table_privilege('tahub_ops_ro', 'public.users', 'SELECT')
    AND has_table_privilege('tahub_backup', 'public.talents', 'SELECT')
  ) THEN
    RAISE EXCEPTION 'grant check failed: migration 0010 did not grant the runtime roles';
  END IF;
END
$$;
