-- R1-08: fails unless migration 0011 set UTC as the default zone of this database and of the three
-- runtime roles. The restore runbook runs it on the restored database: pg_restore without --create
-- does not bring back ALTER DATABASE settings, and without the default every stored instant written
-- or read by a session in another zone is off by that offset.
-- https://www.postgresql.org/docs/17/catalog-pg-db-role-setting.html
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_db_role_setting s JOIN pg_database d ON d.oid = s.setdatabase
     WHERE d.datname = current_database() AND s.setrole = 0 AND 'TimeZone=UTC' = ANY (s.setconfig)
  ) THEN
    RAISE EXCEPTION 'time zone check failed: database % does not default to UTC (migration 0011)',
      current_database();
  END IF;
  IF (
    SELECT count(*) FROM pg_roles
     WHERE rolname IN ('tahub_app', 'tahub_ops_ro', 'tahub_backup') AND 'TimeZone=UTC' = ANY (rolconfig)
  ) <> 3 THEN
    RAISE EXCEPTION 'time zone check failed: a runtime role does not default to UTC (migration 0011)';
  END IF;
END
$$;
