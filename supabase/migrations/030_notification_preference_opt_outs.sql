-- Migration 030: notification_preferences, an opt-out for every event, and the
-- one-time announcement email prompt.
--
-- STATUS: approved by Gautham 2026-12-16, including the reset of existing rows below.
-- docs/03_data_model.md is amended to match. Apply manually in the Supabase SQL editor
-- (no CLI or database credentials in the repo), then remove the `?` on the five new
-- fields in types/notification-preferences.ts. The app works with or without it:
-- until it is applied, General and Onboarding Step notifications are in-app only.
--
-- Decisions it implements (2026-12-16):
--  - Every notification event has a user-facing email and Slack toggle. General and
--    Onboarding Step had none, so they could not be turned off.
--  - Announcements are in-app only by default. Members are asked once whether they
--    want announcement emails; announcement_email_prompted_at records that they
--    answered (or changed the setting themselves), so the prompt never returns.

ALTER TABLE public.notification_preferences
  ADD COLUMN IF NOT EXISTS general_email BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS general_slack BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS onboarding_step_email BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS onboarding_step_slack BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS announcement_email_prompted_at TIMESTAMP NULL;

ALTER TABLE public.notification_preferences
  ALTER COLUMN announcement_email SET DEFAULT false,
  ALTER COLUMN announcement_slack SET DEFAULT false;

-- Existing rows were created with announcement_email/slack = true by the old defaults,
-- not by anyone's choice: there has never been a settings UI, and no announcement has
-- ever sent a notification. Reset them so existing members start in-app only and get
-- the prompt like everyone else. announcement_email_prompted_at was added above, so
-- this matches every row; the WHERE keeps a re-run from undoing a real answer.
UPDATE public.notification_preferences
  SET announcement_email = false,
      announcement_slack = false
  WHERE announcement_email_prompted_at IS NULL;

-- No RLS change: the existing select/update policies on this table cover new columns.
-- The "email and Slack cannot both be false" rule noted in 020 was dropped on
-- 2026-12-16; it was API-only and no constraint exists to remove.

-- The app reads these columns through PostgREST, which caches the schema. Supabase
-- usually reloads it after DDL; this makes sure, so the new columns are visible at once.
NOTIFY pgrst, 'reload schema';
