-- 0010 runtime database roles (T-010; ADR-0012 round 3 "Database roles", TC-148 e, TC-149 f).
-- Forward only. Roles are created NOLOGIN and without a password: infra/neon/setup.sh gives each
-- one LOGIN and a password outside the repository. They must be created by SQL, not by the Neon
-- console or API, which would make them members of neon_superuser:
-- https://neon.com/docs/manage/roles
--
--   tahub_app     runtime DML on the business tables; no DDL, owns nothing (api, worker)
--   tahub_ops_ro  SELECT on users and usage_counters only (tahub-ops)
--   tahub_backup  SELECT for pg_dump (backup job; INSERT on backup_runs comes with T-053)
--
-- The migrating role (owner of the schema) needs CREATEROLE. Neon's owner role and the CI and
-- compose superuser have it. A local role without it gets a warning and no roles: nothing is
-- granted, so nothing can connect with less than it should.
DO $$
DECLARE
  r text;
  may_create boolean;
BEGIN
  SELECT rolsuper OR rolcreaterole INTO may_create FROM pg_roles WHERE rolname = current_user;
  FOREACH r IN ARRAY ARRAY['tahub_app', 'tahub_ops_ro', 'tahub_backup'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      IF NOT may_create THEN
        RAISE WARNING '0010: % has no CREATEROLE; runtime roles and grants skipped', current_user;
        RETURN;
      END IF;
      BEGIN
        EXECUTE format('CREATE ROLE %I NOLOGIN', r);
      EXCEPTION WHEN duplicate_object OR unique_violation THEN
        NULL; -- created at the same moment for another database of the same cluster
      END;
    END IF;
  END LOOP;

  GRANT USAGE ON SCHEMA public TO tahub_app, tahub_ops_ro, tahub_backup;

  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tahub_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tahub_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tahub_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO tahub_app;
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE public._prisma_migrations FROM tahub_app;
  END IF;

  GRANT SELECT ON TABLE public.users, public.usage_counters TO tahub_ops_ro;

  GRANT SELECT ON ALL TABLES IN SCHEMA public TO tahub_backup;
  GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO tahub_backup;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO tahub_backup;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO tahub_backup;
END
$$;
