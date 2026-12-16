/**
 * lib/notifications.ts
 * Notification delivery.
 *
 * Route handlers call notify(). It schedules delivery with Next's after(), so the work
 * runs once the response has been sent and Vercel keeps the function alive until it
 * finishes. A bare `void promise` gives no such guarantee on serverless: the invocation
 * can be frozen as soon as the response is returned, silently dropping the send.
 *
 * For each notification:
 *  1. The in-app row is written first, always, and is the inbox entry.
 *  2. Email and Slack are attempted per the recipient's notification_preferences.
 *  3. One extra row per external channel attempted records the outcome (Sent/Failed).
 *     Those rows are the delivery audit trail. They are written already-read and the
 *     inbox route only lists channel = 'InApp', so they never show in the bell.
 *
 * Delivery rules, from docs/06_notifications_and_edge_cases.md and 04_infrastructure.md:
 *  - In-app is always on.
 *  - Email and Slack follow the per-event toggles, and every event has them (decision
 *    2026-12-16). An event with no toggle, or whose toggle cannot be read, is in-app
 *    only. Announcements default to in-app only until the member opts in.
 *  - A toggle the user turned off is never overridden. Slack does not fall back to
 *    email when the user has no slack_user_id; that departs from docs/06:8 because the
 *    fallback sent email to members who had turned email off.
 *  - Email retries up to 3 times with exponential backoff, inside this invocation.
 *    After the final failure the Board is alerted through system_logs. There is no
 *    durable retry queue (decision 2026-12-16: later).
 *  - Email goes to ethos_email once assigned, else personal_email. A parental consent
 *    reminder goes to the guardian and never to Slack.
 *
 * Delivery never throws and never fails the request that triggered it.
 */
import { after } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { isEmailConfigured, sendEmail } from '@/lib/resend';
import { sendDirectMessage } from '@/lib/slack';
import type { NotificationEventType } from '@/types/notifications';

export type { NotificationEventType };

type PreferenceColumns = {
  email: string;
  slack: string;
  /** What applies when the user has no preferences row yet. Matches the column defaults. */
  defaultOn: boolean;
};

/**
 * Event type to its notification_preferences columns (migrations 020 and 030).
 *
 * Every event a member receives has a toggle they can turn off in Account settings
 * (decision 2026-12-16). An event missing from this map is in-app only, so a new
 * event type cannot start sending email or Slack before it has a setting.
 *
 * Parental Consent Reminder is deliberately absent: it goes to the guardian, not the
 * member, and is handled separately below.
 */
const PREFERENCE_COLUMNS: Partial<Record<NotificationEventType, PreferenceColumns>> = {
  'Application Received': { email: 'application_received_email', slack: 'application_received_slack', defaultOn: true },
  'Application Approved': { email: 'application_approved_email', slack: 'application_approved_slack', defaultOn: true },
  'Application Rejected': { email: 'application_rejected_email', slack: 'application_rejected_slack', defaultOn: true },
  'Task Assigned': { email: 'task_assigned_email', slack: 'task_assigned_slack', defaultOn: true },
  'Task Updated': { email: 'task_updated_email', slack: 'task_updated_slack', defaultOn: true },
  'Badge Awarded': { email: 'badge_awarded_email', slack: 'badge_awarded_slack', defaultOn: true },
  'Role Changed': { email: 'role_changed_email', slack: 'role_changed_slack', defaultOn: true },
  // In-app only until the member opts in (decision 2026-12-16).
  Announcement: { email: 'announcement_email', slack: 'announcement_slack', defaultOn: false },
  // Migration 030. Until it is applied the select below fails, and these fall back to
  // in-app only rather than sending without a setting.
  General: { email: 'general_email', slack: 'general_slack', defaultOn: true },
  'Onboarding Step': { email: 'onboarding_step_email', slack: 'onboarding_step_slack', defaultOn: true },
};

/** Used when a call site has no subject of its own; an email always needs one. */
const DEFAULT_SUBJECTS: Record<NotificationEventType, string> = {
  'Application Received': 'Application received',
  'Application Approved': 'Application approved',
  'Application Rejected': 'Application update',
  'Task Assigned': 'New task assigned',
  'Task Updated': 'Task updated',
  'Onboarding Step': 'Onboarding update',
  'Badge Awarded': 'You earned a badge',
  'Role Changed': 'Your role has changed',
  Announcement: 'New announcement',
  'Parental Consent Reminder': 'Ethos parental consent reminder',
  General: 'Ethos Dashboard update',
};

/** Postgres error code for a column that does not exist. */
const UNDEFINED_COLUMN = '42703';

const EMAIL_MAX_ATTEMPTS = 3;
const EMAIL_BACKOFF_BASE_MS = 500;

type RecipientRow = {
  personal_email: string | null;
  ethos_email: string | null;
  guardian_email: string | null;
  slack_user_id: string | null;
};

type PreferenceRow = Record<string, boolean | string | null>;

export type NotificationInput = {
  userId: string;
  eventType: NotificationEventType;
  /** Null or omitted uses the event's default subject. */
  subject?: string | null;
  /** Plain text. Escaped before it goes into an email. */
  body: string;
};

/**
 * Schedule one or more notifications to be delivered after the response is sent.
 * Call from a route handler, in place of inserting into notifications directly.
 */
export function notify(input: NotificationInput | NotificationInput[]): void {
  const inputs = Array.isArray(input) ? input : [input];
  if (inputs.length === 0) return;
  after(() => deliverNotifications(inputs));
}

/** Deliver now. For code already running inside an after() callback. */
export async function deliverNotifications(inputs: NotificationInput[]): Promise<void> {
  await Promise.all(inputs.map(deliverNotification));
}

async function deliverNotification(input: NotificationInput): Promise<void> {
  const { userId, eventType, body } = input;
  const subject = input.subject ?? DEFAULT_SUBJECTS[eventType];

  try {
    // 1. In-app row always, first, regardless of external delivery.
    const { error: inAppError } = await supabaseAdmin.from('notifications').insert({
      user_id: userId,
      channel: 'InApp',
      event_type: eventType,
      subject,
      body,
      is_read: false,
      status: 'Sent',
    });
    if (inAppError) {
      await logFailure('Supabase', userId, eventType, `In-app insert failed: ${inAppError.message}`);
    }

    const { data: recipient } = await supabaseAdmin
      .from('users')
      .select('personal_email, ethos_email, guardian_email, slack_user_id')
      .eq('user_id', userId)
      .maybeSingle<RecipientRow>();

    if (!recipient) return;

    const isGuardianReminder = eventType === 'Parental Consent Reminder';
    const columns = PREFERENCE_COLUMNS[eventType];

    // In-app only unless a setting below says otherwise.
    let emailAllowed = false;
    let slackAllowed = false;

    if (isGuardianReminder) {
      // Addressed to the guardian, so the member's own toggles do not govern it.
      emailAllowed = true;
    } else if (columns) {
      const { data: prefs, error: prefsError } = await supabaseAdmin
        .from('notification_preferences')
        .select(`${columns.email}, ${columns.slack}`)
        .eq('user_id', userId)
        .maybeSingle<PreferenceRow>();

      if (prefsError) {
        // Fail closed: the in-app row is already written, and nothing goes out without
        // a setting. 42703 (undefined column) is the expected case while migration 030
        // is unapplied; alerting on it would put a Board alert on every General event.
        if (prefsError.code !== UNDEFINED_COLUMN) {
          await logFailure('Supabase', userId, eventType, `Preference lookup failed, sent in-app only: ${prefsError.message}`);
        }
      } else if (prefs) {
        emailAllowed = prefs[columns.email] === true;
        slackAllowed = prefs[columns.slack] === true;
      } else {
        // No preferences row yet: the column defaults apply.
        emailAllowed = columns.defaultOn;
        slackAllowed = columns.defaultOn;
      }
    }

    // A toggle the user turned off is never overridden. In particular Slack no longer
    // falls back to email when the user has not connected Slack: a member who turned
    // email off for an event gets it in-app only until Slack is connected.
    const slackTarget = slackAllowed ? recipient.slack_user_id : null;

    const emailTarget = isGuardianReminder
      ? recipient.guardian_email
      : recipient.ethos_email ?? recipient.personal_email;

    await Promise.all([
      emailAllowed && emailTarget
        ? deliverEmail(userId, eventType, subject, body, emailTarget)
        : Promise.resolve(),
      slackTarget
        ? deliverSlack(userId, eventType, subject, body, slackTarget)
        : Promise.resolve(),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown delivery error';
    await logFailure('Supabase', userId, eventType, message).catch(() => undefined);
  }
}

async function deliverEmail(
  userId: string,
  eventType: NotificationEventType,
  subject: string,
  body: string,
  to: string,
): Promise<void> {
  // Not configured yet: no key, or no sender (see Manual setup in docs/SESSION_STATE.md).
  // Record the intent as a Failed audit row, but do not raise a Board alert per
  // notification: unconfigured, that would be one system_logs entry for every event.
  if (!isEmailConfigured()) {
    await recordChannelRow(userId, eventType, subject, body, 'Email', to, null, 'Failed');
    return;
  }

  let lastError = 'Unknown Resend error';
  for (let attempt = 1; attempt <= EMAIL_MAX_ATTEMPTS; attempt += 1) {
    try {
      await sendEmail(to, subject, renderEmailHtml(subject, body));
      await recordChannelRow(userId, eventType, subject, body, 'Email', to, null, 'Sent');
      return;
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
      if (attempt < EMAIL_MAX_ATTEMPTS) {
        await sleep(EMAIL_BACKOFF_BASE_MS * 2 ** (attempt - 1));
      }
    }
  }

  await recordChannelRow(userId, eventType, subject, body, 'Email', to, null, 'Failed');
  await logFailure('Resend', userId, eventType, `Failed after ${EMAIL_MAX_ATTEMPTS} attempts: ${lastError}`);
}

async function deliverSlack(
  userId: string,
  eventType: NotificationEventType,
  subject: string,
  body: string,
  slackUserId: string,
): Promise<void> {
  if (!process.env.SLACK_BOT_TOKEN) {
    await recordChannelRow(userId, eventType, subject, body, 'Slack', null, slackUserId, 'Failed');
    return;
  }

  try {
    await sendDirectMessage(slackUserId, `*${escapeSlack(subject)}*\n${escapeSlack(body)}`);
    await recordChannelRow(userId, eventType, subject, body, 'Slack', null, slackUserId, 'Sent');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Slack error';
    await recordChannelRow(userId, eventType, subject, body, 'Slack', null, slackUserId, 'Failed');
    await logFailure('Slack', userId, eventType, message);
  }
}

async function recordChannelRow(
  userId: string,
  eventType: NotificationEventType,
  subject: string,
  body: string,
  channel: 'Email' | 'Slack',
  sentToEmail: string | null,
  sentToSlackUserId: string | null,
  status: 'Sent' | 'Failed',
): Promise<void> {
  await supabaseAdmin.from('notifications').insert({
    user_id: userId,
    sent_to_email: sentToEmail,
    sent_to_slack_user_id: sentToSlackUserId,
    channel,
    event_type: eventType,
    subject,
    body,
    // Audit rows, not inbox entries: already read so they never touch the unread count.
    is_read: true,
    read_at: new Date().toISOString(),
    status,
  });
}

async function logFailure(
  integration: 'Resend' | 'Slack' | 'Supabase',
  userId: string,
  eventType: NotificationEventType,
  message: string,
): Promise<void> {
  await supabaseAdmin.from('system_logs').insert({
    integration,
    error_type: 'Notification Delivery Failed',
    error_message: `${eventType}: ${message}`,
    affected_user_id: userId,
    resolved: false,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Bodies are plain text that often embed user-entered values (project names, task
 * titles, badge names), and Resend sends `html`. Escape everything.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderEmailHtml(subject: string, body: string): string {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

  // Ethos palette: cream background, espresso text.
  return `<div style="background:#FFFBF4;color:#413429;font-family:Arial,sans-serif;padding:24px">`
    + `<h1 style="font-size:18px;margin:0 0 16px">${escapeHtml(subject)}</h1>`
    + paragraphs
    + `<p style="margin:24px 0 0;font-size:12px;color:#7D6F63">Sent by the Ethos Dashboard.</p>`
    + `</div>`;
}

/** Slack mrkdwn treats &, < and > as control characters. */
function escapeSlack(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
