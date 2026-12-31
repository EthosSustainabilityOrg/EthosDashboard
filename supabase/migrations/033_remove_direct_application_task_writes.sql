-- Migration 033: remove direct writes to applications and tasks
--
-- STATUS: not applied. Apply manually in the Supabase SQL editor, pasted whole, after 032.
-- Run supabase/checks/033_direct_application_task_writes.sql before and after.
--
-- Signed-in users only read these two tables. Every write goes through API routes using
-- the service role, which this migration does not affect. The application limits, the
-- Awaiting Input rule and the closed-project rule are enforced there. No app change is
-- needed, and the select policies are not touched.
--
-- This also covers Leads and Board members using their own session. Edits made in the
-- Supabase dashboard are not affected.
--
-- One transaction, safe to re-run. The block at the end raises an error, which undoes
-- everything, if the result is not what is described here.

BEGIN;

DROP POLICY IF EXISTS "applications_insert_authenticated" ON public.applications;
DROP POLICY IF EXISTS "applications_update_lead_own_projects" ON public.applications;
DROP POLICY IF EXISTS "applications_update_board" ON public.applications;

DROP POLICY IF EXISTS "tasks_insert_lead_board" ON public.tasks;
DROP POLICY IF EXISTS "tasks_update_member_assigned" ON public.tasks;
DROP POLICY IF EXISTS "tasks_update_lead_board" ON public.tasks;
DROP POLICY IF EXISTS "tasks_delete_lead_board" ON public.tasks;

-- Revoking on a table also revokes any column-level grants of the same kind.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.applications, public.tasks
  FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  found TEXT;
BEGIN
  -- Writes the API roles can still make, on the table or on any column of it
  SELECT string_agg(r.rolname || ' ' || lower(w.privilege) || ' ' || t.relname, ', ')
    INTO found
    FROM (VALUES ('anon'), ('authenticated')) AS r(rolname)
    CROSS JOIN (VALUES ('applications'), ('tasks')) AS t(relname)
    CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS w(privilege)
    WHERE has_table_privilege(r.rolname, 'public.' || t.relname, w.privilege)
      OR (
        w.privilege IN ('INSERT', 'UPDATE')
        AND has_any_column_privilege(r.rolname, 'public.' || t.relname, w.privilege)
      );

  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 033 undone. Still allowed: %', found;
  END IF;

  SELECT string_agg(p.policyname || ' on ' || p.tablename, ', ')
    INTO found
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename IN ('applications', 'tasks')
      AND p.cmd <> 'SELECT';

  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 033 undone. Write policies left: %', found;
  END IF;

  SELECT string_agg(c.relname, ', ')
    INTO found
    FROM pg_class c
    WHERE c.oid IN ('public.applications'::regclass, 'public.tasks'::regclass)
      AND NOT c.relrowsecurity;

  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 033 undone. Row level security is off on: %', found;
  END IF;

  -- What must keep working: pages read both tables, and the API routes write them
  SELECT string_agg(n.rolname || ' ' || lower(n.privilege) || ' ' || n.relname, ', ')
    INTO found
    FROM (VALUES
      ('authenticated', 'applications', 'SELECT'),
      ('authenticated', 'tasks', 'SELECT'),
      ('service_role', 'applications', 'SELECT'),
      ('service_role', 'applications', 'INSERT'),
      ('service_role', 'applications', 'UPDATE'),
      ('service_role', 'tasks', 'SELECT'),
      ('service_role', 'tasks', 'INSERT'),
      ('service_role', 'tasks', 'UPDATE'),
      ('service_role', 'tasks', 'DELETE')
    ) AS n(rolname, relname, privilege)
    WHERE NOT has_table_privilege(n.rolname, 'public.' || n.relname, n.privilege);

  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 033 undone. The app needs: %', found;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'service_role' AND rolbypassrls
  ) THEN
    RAISE EXCEPTION 'Migration 033 undone. service_role does not bypass row level security';
  END IF;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
