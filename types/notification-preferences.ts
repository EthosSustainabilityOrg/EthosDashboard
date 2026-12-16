/**
 * notification-preferences.ts
 * NotificationPreferences entity. Per-user, per-event toggles for email and Slack.
 * Entity: notification_preferences (#20).
 *
 * In-app notifications are always on — no column needed for them.
 * Email and Slack are the only toggleable channels.
 */

/**
 * Row in public.notification_preferences.
 * UNIQUE on user_id — one record per user.
 * Created on the user's first application approval, or on first read or update of
 * /api/notification-preferences/me. Every toggle defaults to true except the
 * announcement pair once migration 030 is applied.
 *
 * Constraint enforced in API (PATCH /api/notification-preferences/me):
 *  - For each event type except Announcement, email and Slack cannot both be false
 *    simultaneously. Announcement is in-app only by default (decision 2026-12-16).
 *    In-app provides the baseline and is always on regardless.
 *
 * If slack_user_id is null on the user record, Slack preferences are saved
 * but have no effect until the user connects Slack. Slack does not fall back to
 * email: a toggle the user turned off is never overridden.
 *
 * Adding new event types requires a schema migration — accepted tradeoff.
 */
export interface NotificationPreferences {
  preference_id: string;
  /** FK → users. UNIQUE. */
  user_id: string;

  // ── Application events ──────────────────────────────────────────────────
  application_received_email: boolean;
  application_received_slack: boolean;
  application_approved_email: boolean;
  application_approved_slack: boolean;
  application_rejected_email: boolean;
  application_rejected_slack: boolean;

  // ── Task events ─────────────────────────────────────────────────────────
  task_assigned_email: boolean;
  task_assigned_slack: boolean;
  task_updated_email: boolean;
  task_updated_slack: boolean;

  // ── Badge events ────────────────────────────────────────────────────────
  badge_awarded_email: boolean;
  badge_awarded_slack: boolean;

  // ── Role events ─────────────────────────────────────────────────────────
  role_changed_email: boolean;
  role_changed_slack: boolean;

  // ── Announcement events ─────────────────────────────────────────────────
  /** Defaults to false once migration 030 is applied: announcements are in-app only by default. */
  announcement_email: boolean;
  /** Defaults to false once migration 030 is applied. */
  announcement_slack: boolean;

  // ── Added by migration 030 (NOT APPLIED) ────────────────────────────────
  // Optional only because the columns do not exist until 030 runs, so `select('*')`
  // omits them. Remove the `?` once it is applied to production.
  general_email?: boolean;
  general_slack?: boolean;
  onboarding_step_email?: boolean;
  onboarding_step_slack?: boolean;
  /**
   * Set when the member answers the one-time announcement email prompt, or changes
   * announcement_email in settings. Null means not yet asked.
   */
  announcement_email_prompted_at?: string | null;

  updated_at: string;
}
