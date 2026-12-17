-- One-off cleanup: announcements rows saved before the sync filter (commit 26ecf3a).
--
-- NOT a migration. Not numbered, not run by any tool. Gautham reviews it and runs it by
-- hand in the Supabase SQL editor. Run once. Nothing here changes the schema.
--
-- Until 26ecf3a the Slack announcements sync stored every message in #announcements,
-- including channel notices ("has joined the channel") and thread replies. Those rows
-- still show on the Announcements page.
--
-- What can and cannot be found from the table alone:
--   * Channel notices CAN. Slack writes their text in a fixed form, starting with the
--     member's mention: "<@U012AB3CD> has joined the channel". Step 1 matches that form.
--   * Thread replies CANNOT. The table stores slack_message_id as "<channel>:<ts>" and
--     never stored thread_ts or the subtype, so a reply looks like any other post.
--     Step 2 lists every row so replies can be picked out by eye, and step 4 deletes
--     the ones you choose by id.
--
-- No other table has a foreign key to announcements, so the deletes cascade nowhere.
-- Pasting the whole file runs only the SELECTs: every DELETE is commented out.


-- ---------------------------------------------------------------------------------
-- Step 1. Preview the channel notices that step 3 would delete.
-- ---------------------------------------------------------------------------------
SELECT announcement_id,
       posted_at,
       posted_by_slack_user,
       left(content, 120) AS content_preview
FROM public.announcements
WHERE content ~ '^<@[A-Z0-9]+(\|[^>]*)?> (has joined the channel|has left the channel|was added to the channel|set the channel (topic|purpose|description)|cleared channel (topic|purpose|description)|has renamed the channel|renamed the channel|pinned a message|unpinned a message|archived the channel|un-archived the channel)'
ORDER BY posted_at;


-- ---------------------------------------------------------------------------------
-- Step 2. List every row, to pick out thread replies by eye.
-- Short messages close in time to an earlier post ("thanks!", "will do") are the
-- usual sign. Copy the announcement_id of each one you want gone into step 4.
-- ---------------------------------------------------------------------------------
SELECT announcement_id,
       posted_at,
       posted_by_slack_user,
       length(content) AS content_length,
       left(content, 120) AS content_preview
FROM public.announcements
ORDER BY posted_at;


-- ---------------------------------------------------------------------------------
-- Step 3. Delete the channel notices. Uncomment and run after checking step 1.
-- The pattern is identical to step 1's; RETURNING shows what was removed.
-- ---------------------------------------------------------------------------------
-- DELETE FROM public.announcements
-- WHERE content ~ '^<@[A-Z0-9]+(\|[^>]*)?> (has joined the channel|has left the channel|was added to the channel|set the channel (topic|purpose|description)|cleared channel (topic|purpose|description)|has renamed the channel|renamed the channel|pinned a message|unpinned a message|archived the channel|un-archived the channel)'
-- RETURNING announcement_id, posted_at, left(content, 120) AS content_preview;


-- ---------------------------------------------------------------------------------
-- Step 4. Delete the thread replies chosen in step 2. Replace the placeholder ids,
-- uncomment and run.
-- ---------------------------------------------------------------------------------
-- DELETE FROM public.announcements
-- WHERE announcement_id IN (
--   '00000000-0000-0000-0000-000000000000',
--   '00000000-0000-0000-0000-000000000001'
-- )
-- RETURNING announcement_id, posted_at, left(content, 120) AS content_preview;
