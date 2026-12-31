-- Check for migration 031. Read-only: one SELECT, changes nothing.
-- Paste whole into the Supabase SQL editor, before and after running 031.
--
-- Before: some rows say CHANGE. After: every row says OK.
-- Any CHANGE left after running 031 means the live database differs from the migrations.

WITH api_roles(rolname) AS (
  VALUES ('anon'), ('authenticated')
),
relations(relname) AS (
  VALUES ('users'), ('users_directory'), ('onboarding')
),
results(item, live, expected) AS (
  -- Columns each API role can update
  SELECT
    'columns ' || r.rolname || ' can update on ' || t.relname,
    COALESCE((
      SELECT string_agg(a.attname::text, ', ' ORDER BY a.attname::text COLLATE "C")
      FROM pg_attribute a
      WHERE a.attrelid = to_regclass('public.' || t.relname)
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND has_column_privilege(r.rolname, a.attrelid, a.attnum, 'UPDATE')
    ), 'none'),
    CASE WHEN r.rolname = 'authenticated' AND t.relname = 'users'
      THEN 'first_name, guardian_email, guardian_name, guardian_phone, last_name'
      ELSE 'none'
    END
  FROM api_roles r CROSS JOIN relations t

  UNION ALL
  SELECT
    r.rolname || ' can insert or delete on users_directory',
    (has_table_privilege(r.rolname, 'public.users_directory', 'INSERT')
      OR has_table_privilege(r.rolname, 'public.users_directory', 'DELETE'))::text,
    'false'
  FROM api_roles r

  -- What the API routes rely on
  UNION ALL
  SELECT
    'service_role can update ' || t.relname,
    has_table_privilege('service_role', 'public.' || t.relname, 'UPDATE')::text,
    'true'
  FROM relations t
  WHERE t.relname <> 'users_directory'

  UNION ALL
  SELECT
    'row level security on ' || c.relname,
    c.relrowsecurity::text,
    'true'
  FROM pg_class c
  WHERE c.oid IN ('public.users'::regclass, 'public.onboarding'::regclass)

  -- Live policies that allow updates
  UNION ALL
  SELECT
    'update policies on ' || t.relname,
    COALESCE((
      SELECT string_agg(p.policyname::text, ', ' ORDER BY p.policyname::text COLLATE "C")
      FROM pg_policies p
      WHERE p.schemaname = 'public'
        AND p.tablename = t.relname
        AND p.cmd IN ('UPDATE', 'ALL')
    ), 'none'),
    CASE t.relname
      WHEN 'users' THEN 'users_update_board, users_update_own'
      ELSE 'onboarding_update_board'
    END
  FROM relations t
  WHERE t.relname <> 'users_directory'

  UNION ALL
  SELECT
    'condition on ' || p.policyname,
    'USING ' || p.qual || ' CHECK ' || p.with_check,
    'USING (auth.uid() = user_id) CHECK (auth.uid() = user_id)'
  FROM pg_policies p
  WHERE p.schemaname = 'public' AND p.policyname = 'users_update_own'

  -- Views built on these tables
  UNION ALL
  SELECT
    'views over users and onboarding',
    COALESCE((
      SELECT string_agg(DISTINCT v.view_schema || '.' || v.view_name, ', ')
      FROM information_schema.view_table_usage v
      WHERE v.table_schema = 'public' AND v.table_name IN ('users', 'onboarding')
    ), 'none'),
    'public.users_directory'
)
SELECT
  CASE WHEN live IS NOT DISTINCT FROM expected THEN 'OK' ELSE 'CHANGE' END AS status,
  item,
  live,
  expected AS expected_after_031
FROM results
ORDER BY status, item;
