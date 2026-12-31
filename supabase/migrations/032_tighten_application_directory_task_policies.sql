-- Migration 032: tighten application, directory and task policies
--
-- STATUS: not applied. Apply manually in the Supabase SQL editor, pasted whole, after 031.
-- Run supabase/checks/032_application_directory_task_policies.sql before and after.
--
-- The app reads and writes all three through API routes using the service role, or reads
-- applications and tasks through select policies this migration does not touch. No app
-- change is needed.
--
-- Column grants apply to the whole `authenticated` role, so the tasks grant also covers
-- Leads and Board members using their own session. Their task edits already go through
-- API routes, and edits made in the Supabase dashboard are not affected.
--
-- One transaction, safe to re-run. The block at the end raises an error, which undoes
-- everything, if the result is not what is described here.

BEGIN;

-- applications: a new application starts pending, with the review fields empty. These are
-- the values POST /api/applications writes.
DROP POLICY IF EXISTS "applications_insert_authenticated" ON public.applications;
CREATE POLICY "applications_insert_authenticated" ON public.applications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND status = 'Pending'
    AND project_role_id IS NULL
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND rejection_reason IS NULL
  );

-- users_directory: signed-in users only, read-only, and following the row policies on
-- users. The app's directory uses GET /api/users/directory, not this view.
ALTER VIEW public.users_directory SET (security_invoker = true);
REVOKE ALL ON public.users_directory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.users_directory TO authenticated;

-- tasks: status only. The existing update policies still decide which rows. Revoking
-- UPDATE on a table also revokes any column-level UPDATE grants.
REVOKE UPDATE ON public.tasks FROM PUBLIC, anon, authenticated;
GRANT UPDATE (status) ON public.tasks TO authenticated;

DO $$
DECLARE
  found TEXT;
BEGIN
  -- applications: exactly one policy allows inserts, with the condition above
  SELECT string_agg(p.policyname || ' ' || p.roles::text || ' ' || COALESCE(p.with_check, p.qual, 'no condition'), '; ')
    INTO found
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = 'applications'
      AND p.cmd IN ('INSERT', 'ALL');

  IF found IS DISTINCT FROM
    'applications_insert_authenticated {authenticated} '
    || '((user_id = auth.uid()) AND ((status)::text = ''Pending''::text)'
    || ' AND (project_role_id IS NULL) AND (reviewed_by IS NULL)'
    || ' AND (reviewed_at IS NULL) AND (rejection_reason IS NULL))' THEN
    RAISE EXCEPTION 'Migration 032 undone. Insert policies on applications: %', found;
  END IF;

  -- Row level security is what makes the policies count
  SELECT string_agg(c.relname, ', ')
    INTO found
    FROM pg_class c
    WHERE c.oid IN (
        'public.applications'::regclass,
        'public.tasks'::regclass,
        'public.users'::regclass
      )
      AND NOT c.relrowsecurity;

  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 032 undone. Row level security is off on: %', found;
  END IF;

  -- users_directory
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.oid = 'public.users_directory'::regclass
      AND 'security_invoker=true' = ANY (c.reloptions)
  ) THEN
    RAISE EXCEPTION 'Migration 032 undone. users_directory does not follow the users policies';
  END IF;

  IF has_any_column_privilege('anon', 'public.users_directory', 'SELECT') THEN
    RAISE EXCEPTION 'Migration 032 undone. users_directory is readable without signing in';
  END IF;

  -- Columns the API roles can update
  SELECT string_agg(r.rolname || ' ' || a.attrelid::regclass || '.' || a.attname, ', ')
    INTO found
    FROM pg_attribute a
    CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolname)
    WHERE a.attrelid IN ('public.tasks'::regclass, 'public.users_directory'::regclass)
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND has_column_privilege(r.rolname, a.attrelid, a.attnum, 'UPDATE')
      AND NOT (
        r.rolname = 'authenticated'
        AND a.attrelid = 'public.tasks'::regclass
        AND a.attname = 'status'
      );

  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 032 undone. Still updatable: %', found;
  END IF;

  -- What must keep working
  IF NOT has_table_privilege('authenticated', 'public.users_directory', 'SELECT')
    OR NOT has_column_privilege('authenticated', 'public.tasks', 'status', 'UPDATE') THEN
    RAISE EXCEPTION 'Migration 032 undone. Signed-in users lost directory or task status access';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.applications', 'INSERT')
    OR NOT has_table_privilege('service_role', 'public.applications', 'UPDATE')
    OR NOT has_table_privilege('service_role', 'public.tasks', 'UPDATE')
    OR NOT has_table_privilege('service_role', 'public.users', 'SELECT') THEN
    RAISE EXCEPTION 'Migration 032 undone. service_role lost access the API routes need';
  END IF;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
