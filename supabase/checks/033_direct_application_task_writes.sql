-- Check for migration 033. Read-only: one SELECT, changes nothing.
-- Paste whole into the Supabase SQL editor, before and after running 033.
--
-- Before: some rows say CHANGE. After: every row says OK.
-- Any CHANGE left after running 033 means the live database differs from the migrations.
--
-- 033 replaces parts of 032, so once 033 is applied the 032 check shows CHANGE for the
-- applications insert policy and for updates on tasks. That is expected.

WITH api_roles(rolname) AS (
  VALUES ('anon'), ('authenticated')
),
relations(relname) AS (
  VALUES ('applications'), ('tasks')
),
results(item, live, expected) AS (
  -- Writes each API role can make, on the table or on any column of it
  SELECT
    'writes ' || r.rolname || ' can make on ' || t.relname,
    COALESCE((
      SELECT string_agg(lower(w.privilege), ', ' ORDER BY w.privilege COLLATE "C")
      FROM (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS w(privilege)
      WHERE has_table_privilege(r.rolname, 'public.' || t.relname, w.privilege)
        OR (
          w.privilege IN ('INSERT', 'UPDATE')
          AND has_any_column_privilege(r.rolname, 'public.' || t.relname, w.privilege)
        )
    ), 'none'),
    'none'
  FROM api_roles r CROSS JOIN relations t

  UNION ALL
  SELECT
    'write policies on ' || t.relname,
    COALESCE((
      SELECT string_agg(p.policyname::text, ', ' ORDER BY p.policyname::text COLLATE "C")
      FROM pg_policies p
      WHERE p.schemaname = 'public'
        AND p.tablename = t.relname
        AND p.cmd <> 'SELECT'
    ), 'none'),
    'none'
  FROM relations t

  -- Reads, which 033 does not change
  UNION ALL
  SELECT
    'select policies on ' || t.relname,
    COALESCE((
      SELECT string_agg(p.policyname::text, ', ' ORDER BY p.policyname::text COLLATE "C")
      FROM pg_policies p
      WHERE p.schemaname = 'public'
        AND p.tablename = t.relname
        AND p.cmd = 'SELECT'
    ), 'none'),
    CASE t.relname
      WHEN 'applications' THEN
        'applications_select_board, applications_select_lead_own_projects, applications_select_own'
      ELSE 'tasks_select_approved_member, tasks_select_board, tasks_select_lead_own_project'
    END
  FROM relations t

  UNION ALL
  SELECT
    'authenticated can read ' || t.relname,
    has_table_privilege('authenticated', 'public.' || t.relname, 'SELECT')::text,
    'true'
  FROM relations t

  UNION ALL
  SELECT
    'row level security on ' || c.relname,
    c.relrowsecurity::text,
    'true'
  FROM pg_class c
  WHERE c.oid IN ('public.applications'::regclass, 'public.tasks'::regclass)

  -- What the API routes rely on
  UNION ALL
  SELECT
    'service_role can ' || lower(n.privilege) || ' ' || n.relname,
    has_table_privilege('service_role', 'public.' || n.relname, n.privilege)::text,
    'true'
  FROM (VALUES
    ('applications', 'SELECT'),
    ('applications', 'INSERT'),
    ('applications', 'UPDATE'),
    ('tasks', 'SELECT'),
    ('tasks', 'INSERT'),
    ('tasks', 'UPDATE'),
    ('tasks', 'DELETE')
  ) AS n(relname, privilege)

  UNION ALL
  SELECT
    'service_role bypasses row level security',
    COALESCE((SELECT rolbypassrls FROM pg_roles WHERE rolname = 'service_role'), false)::text,
    'true'
)
SELECT
  CASE WHEN live IS NOT DISTINCT FROM expected THEN 'OK' ELSE 'CHANGE' END AS status,
  item,
  live,
  expected AS expected_after_033
FROM results
ORDER BY status, item;
