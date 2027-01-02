-- Rows per table as one JSON object, the shape of backup_runs.table_rows (the backup job's
-- tableCounts): every table of schema public but Prisma's own.
-- https://www.postgresql.org/docs/17/functions-xml.html#FUNCTIONS-XML-MAPPING
SELECT coalesce(json_object_agg(t.name, t.n ORDER BY t.name), '{}')
  FROM (
    SELECT tablename AS name,
           (xpath('/row/c/text()',
             query_to_xml(format('SELECT count(*) AS c FROM public.%I', tablename), false, true, ''))
           )[1]::text::bigint AS n
      FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  ) t;
