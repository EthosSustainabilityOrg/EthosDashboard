-- Check for migration 032. Read-only: one SELECT, changes nothing.
-- Paste whole into the Supabase SQL editor, before and after running 032.
--
-- Before: some rows say CHANGE. After: every row says OK.
-- Any CHANGE left after running 032 means the live database differs from the migrations.

WITH api_roles(rolname) AS (
  VALUES ('anon'), ('authenticated')
),
results(item, live, expected) AS (
  -- applications: every policy that allows inserts, with its condition
  SELECT
    'insert policies on applications',
    COALESCE((
      SELECT string_agg(
        p.policyname || ' ' || p.roles::text || ' ' || COALESCE(p.with_check, p.qual, 'no condition'), '; '
        ORDER BY p.policyname::text COLLATE "C"
      )
      FROM pg_policies p
      WHERE p.schemaname = 'public'
        AND p.tablename = 'applications'
        AND p.cmd IN ('INSERT', 'ALL')
    ), 'none'),
    'applications_insert_authenticated {authenticated} '
      || '((user_id = auth.uid()) AND ((status)::text = ''Pending''::text)'
      || ' AND (project_role_id IS NULL) AND (reviewed_by IS NULL)'
      || ' AND (reviewed_at IS NULL) AND (rejection_reason IS NULL))'

  -- users_directory
  UNION ALL
  SELECT
    'users_directory follows the users policies',
    COALESCE('security_invoker=true' = ANY (c.reloptions), false)::text,
    'true'
  FROM pg_class c
  WHERE c.oid = to_regclass('public.users_directory')

  UNION ALL
  SELECT
    r.rolname || ' can read users_directory',
    has_any_column_privilege(r.rolname, 'public.users_directory', 'SELECT')::text,
    CASE r.rolname WHEN 'authenticated' THEN 'true' ELSE 'false' END
  FROM api_roles r

  UNION ALL
  SELECT
    r.rolname || ' can write to users_directory',
    (has_any_column_privilege(r.rolname, 'public.users_directory', 'INSERT, UPDATE')
      OR has_table_privilege(r.rolname, 'public.users_directory', 'DELETE'))::text,
    'false'
  FROM api_roles r

  -- tasks
  UNION ALL
  SELECT
    'columns ' || r.rolname || ' can update on tasks',
    COALESCE((
      SELECT string_agg(a.attname::text, ', ' ORDER BY a.attname::text COLLATE "C")
      FROM pg_attribute a
      WHERE a.attrelid = 'public.tasks'::regclass
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND has_column_privilege(r.rolname, a.attrelid, a.attnum, 'UPDATE')
    ), 'none'),
    CASE r.rolname WHEN 'authenticated' THEN 'status' ELSE 'none' END
  FROM api_roles r

  UNION ALL
  SELECT
    'update policies on tasks',
    COALESCE((
      SELECT string_agg(p.policyname::text, ', ' ORDER BY p.policyname::text COLLATE "C")
      FROM pg_policies p
      WHERE p.schemaname = 'public'
        AND p.tablename = 'tasks'
        AND p.cmd IN ('UPDATE', 'ALL')
    ), 'none'),
    'tasks_update_lead_board, tasks_update_member_assigned'

  UNION ALL
  SELECT
    'condition on ' || p.policyname,
    'USING ' || p.qual || ' CHECK ' || p.with_check,
    'USING (assigned_to = auth.uid()) CHECK (assigned_to = auth.uid())'
  FROM pg_policies p
  WHERE p.schemaname = 'public' AND p.policyname = 'tasks_update_member_assigned'

  UNION ALL
  SELECT
    'row level security on ' || c.relname,
    c.relrowsecurity::text,
    'true'
  FROM pg_class c
  WHERE c.oid IN (
    'public.applications'::regclass, 'public.tasks'::regclass, 'public.users'::regclass
  )

  -- What the API routes rely on
  UNION ALL
  SELECT
    'service_role can ' || lower(n.privilege) || ' ' || n.relname,
    has_table_privilege('service_role', 'public.' || n.relname, n.privilege)::text,
    'true'
  FROM (VALUES
    ('applications', 'INSERT'),
    ('applications', 'UPDATE'),
    ('tasks', 'INSERT'),
    ('tasks', 'UPDATE'),
    ('users', 'SELECT')
  ) AS n(relname, privilege)
)
SELECT
  CASE WHEN live IS NOT DISTINCT FROM expected THEN 'OK' ELSE 'CHANGE' END AS status,
  item,
  live,
  expected AS expected_after_032
FROM results
ORDER BY status, item;
