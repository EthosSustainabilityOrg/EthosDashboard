-- Migration 031: tighten own-row update policies
--
-- STATUS: not applied. Apply manually in the Supabase SQL editor, pasted whole.
-- Run supabase/checks/031_own_row_updates.sql before and after.
--
-- Signed-in users may update only the profile fields that PATCH /api/users/me accepts.
-- Every other column on users, and all of onboarding, is written by API routes using
-- the service role, which this migration does not affect. No app change is needed.
--
-- Column grants apply to the whole `authenticated` role, so they also cover Board
-- members using their own session. Board actions already go through API routes, and
-- edits made in the Supabase dashboard are not affected.
--
-- One transaction, safe to re-run. The block at the end raises an error, which undoes
-- everything, if the result is not what is described here.

BEGIN;

-- users: own profile fields only. users_update_own still limits this to the user's own
-- row. Revoking UPDATE on a table also revokes any column-level UPDATE grants.
REVOKE UPDATE ON public.users FROM PUBLIC, anon, authenticated;
GRANT UPDATE (first_name, last_name, guardian_name, guardian_email, guardian_phone)
  ON public.users TO authenticated;

-- users_directory: read-only.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.users_directory
  FROM PUBLIC, anon, authenticated;

-- onboarding: written by API routes only. onboarding_update_board is left in place but
-- has no effect without the grant.
DROP POLICY IF EXISTS "onboarding_update_own" ON public.onboarding;
REVOKE UPDATE ON public.onboarding FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  unexpected TEXT;
BEGIN
  SELECT string_agg(r.rolname || ' ' || a.attrelid::regclass || '.' || a.attname, ', ')
    INTO unexpected
    FROM pg_attribute a
    CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolname)
    WHERE a.attrelid IN (
        'public.users'::regclass,
        'public.users_directory'::regclass,
        'public.onboarding'::regclass
      )
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND has_column_privilege(r.rolname, a.attrelid, a.attnum, 'UPDATE')
      AND NOT (
        r.rolname = 'authenticated'
        AND a.attrelid = 'public.users'::regclass
        AND a.attname IN (
          'first_name', 'last_name', 'guardian_name', 'guardian_email', 'guardian_phone'
        )
      );

  IF unexpected IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 031 undone. Still updatable: %', unexpected;
  END IF;

  IF NOT has_table_privilege('service_role', 'public.users', 'UPDATE')
    OR NOT has_table_privilege('service_role', 'public.onboarding', 'UPDATE') THEN
    RAISE EXCEPTION 'Migration 031 undone. service_role cannot update users or onboarding';
  END IF;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
