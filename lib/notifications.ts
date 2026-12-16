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
import { isEmailConfigured, sendEmail, sendEmailBatch } from '@/lib/resend';
import { sendDirectMessage, slackTextToPlain } from '@/lib/slack';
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

// ── Announcements ───────────────────────────────────────────────────────────

const INSERT_CHUNK_SIZE = 500;
const PAGE_SIZE = 1000;
const EMAIL_BATCH_SIZE = 100;

type AnnouncementRecipient = {
  user_id: string;
  personal_email: string | null;
  ethos_email: string | null;
  slack_user_id: string | null;
};

type AnnouncementPreferenceRow = {
  user_id: string;
  announcement_email: boolean;
  announcement_slack: boolean;
  announcement_email_prompted_at: string | null;
};

type ChannelRow = {
  user_id: string;
  sent_to_email: string | null;
  sent_to_slack_user_id: string | null;
  channel: 'Email' | 'Slack';
  status: 'Sent' | 'Failed';
};

export type AnnouncementInput = {
  announcementId: string;
  /** The announcement as Slack sent it: Slack markup and entities intact. */
  content: string;
};

/**
 * Notify every member of a new announcement, after the response is sent.
 *
 * Built for one event fanned out to about 500 members, so it does not go through
 * deliverNotification (three queries and up to two API calls per member). Instead:
 *  1. One in-app row per member, bulk inserted. Always, regardless of preferences.
 *  2. Email to members whose announcement_email is on, through Resend's batch
 *     endpoint, 100 per call.
 *  3. A Slack DM to members whose announcement_slack is on and who have connected
 *     Slack. No fallback to email.
 *
 * Members are users with onboarding_complete = true: approved and unlocked, plus Board
 * and Lead accounts, which are created with it set. Applicants still on /pending are not
 * members yet and cannot open the inbox.
 *
 * External sends need migration 030. Before it, every existing row still has the old
 * announcement_email = true default and nobody has been asked, so the preference read
 * selects announcement_email_prompted_at and, when that column is missing, sends
 * nothing outside the app.
 */
export function notifyAnnouncement(input: AnnouncementInput): void {
  after(() => deliverAnnouncement(input));
}

async function deliverAnnouncement({ announcementId, content }: AnnouncementInput): Promise<void> {
  const eventType: NotificationEventType = 'Announcement';
  const subject = DEFAULT_SUBJECTS.Announcement;
  const body = slackTextToPlain(content);

  try {
    const recipients = await loadAnnouncementRecipients();
    if (recipients.length === 0) return;

    // 1. In-app rows for every member.
    for (const chunk of chunked(recipients, INSERT_CHUNK_SIZE)) {
      const { error } = await supabaseAdmin.from('notifications').insert(
        chunk.map((recipient) => ({
          user_id: recipient.user_id,
          channel: 'InApp',
          event_type: eventType,
          subject,
          body,
          is_read: false,
          status: 'Sent',
        })),
      );
      if (error) {
        await logFailure('Supabase', null, eventType, `In-app insert failed for ${chunk.length} members (announcement ${announcementId}): ${error.message}`);
      }
    }

    // 2. Who opted in. Rows with both toggles off are not fetched.
    const optedIn = await loadAnnouncementOptIns(announcementId);
    if (optedIn.size === 0) return;

    const emailTargets: { userId: string; to: string }[] = [];
    const slackTargets: { userId: string; slackUserId: string }[] = [];
    for (const recipient of recipients) {
      const prefs = optedIn.get(recipient.user_id);
      if (!prefs) continue;
      const to = recipient.ethos_email ?? recipient.personal_email;
      if (prefs.announcement_email && to) emailTargets.push({ userId: recipient.user_id, to });
      if (prefs.announcement_slack && recipient.slack_user_id) {
        slackTargets.push({ userId: recipient.user_id, slackUserId: recipient.slack_user_id });
      }
    }

    await Promise.all([
      deliverAnnouncementEmails(announcementId, subject, body, emailTargets),
      deliverAnnouncementSlack(announcementId, subject, content, slackTargets),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown delivery error';
    await logFailure('Supabase', null, eventType, `Announcement ${announcementId}: ${message}`).catch(() => undefined);
  }
}

async function loadAnnouncementRecipients(): Promise<AnnouncementRecipient[]> {
  const recipients: AnnouncementRecipient[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('user_id, personal_email, ethos_email, slack_user_id')
      .eq('onboarding_complete', true)
      .order('user_id')
      .range(from, from + PAGE_SIZE - 1)
      .returns<AnnouncementRecipient[]>();
    if (error) throw new Error(`Member lookup failed: ${error.message}`);
    recipients.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return recipients;
  }
}

async function loadAnnouncementOptIns(announcementId: string): Promise<Map<string, AnnouncementPreferenceRow>> {
  const optedIn = new Map<string, AnnouncementPreferenceRow>();
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('notification_preferences')
      .select('user_id, announcement_email, announcement_slack, announcement_email_prompted_at')
      .or('announcement_email.eq.true,announcement_slack.eq.true')
      .order('user_id')
      .range(from, from + PAGE_SIZE - 1)
      .returns<AnnouncementPreferenceRow[]>();

    if (error) {
      // 42703: migration 030 not applied. In-app only, by design, and not alerted.
      if (error.code !== UNDEFINED_COLUMN) {
        await logFailure('Supabase', null, 'Announcement', `Preference lookup failed for announcement ${announcementId}, sent in-app only: ${error.message}`);
      }
      return new Map();
    }

    for (const row of data ?? []) optedIn.set(row.user_id, row);
    if (!data || data.length < PAGE_SIZE) return optedIn;
  }
}

async function deliverAnnouncementEmails(
  announcementId: string,
  subject: string,
  body: string,
  targets: { userId: string; to: string }[],
): Promise<void> {
  if (targets.length === 0) return;

  const failedRows = (batch: { userId: string; to: string }[]): ChannelRow[] =>
    batch.map(({ userId, to }) => ({ user_id: userId, sent_to_email: to, sent_to_slack_user_id: null, channel: 'Email', status: 'Failed' }));

  // Unconfigured: Failed audit rows, no Board alert, same as single delivery.
  if (!isEmailConfigured()) {
    await recordChannelRows('Announcement', subject, body, failedRows(targets));
    return;
  }

  const html = renderEmailHtml(subject, body);
  const batches = chunked(targets, EMAIL_BATCH_SIZE);

  for (const [index, batch] of batches.entries()) {
    let lastError = 'Unknown Resend error';
    let sent = false;

    for (let attempt = 1; attempt <= EMAIL_MAX_ATTEMPTS && !sent; attempt += 1) {
      try {
        await sendEmailBatch(
          batch.map(({ to }) => ({ to, subject, html })),
          `announcement-${announcementId}-${index}`,
        );
        sent = true;
      } catch (error) {
        lastError = error instanceof Error ? error.message : lastError;
        if (attempt < EMAIL_MAX_ATTEMPTS) await sleep(EMAIL_BACKOFF_BASE_MS * 2 ** (attempt - 1));
      }
    }

    if (sent) {
      await recordChannelRows('Announcement', subject, body, batch.map(({ userId, to }) => ({
        user_id: userId, sent_to_email: to, sent_to_slack_user_id: null, channel: 'Email', status: 'Sent',
      })));
    } else {
      await recordChannelRows('Announcement', subject, body, failedRows(batch));
      await logFailure('Resend', null, 'Announcement', `Batch ${index + 1} of ${batches.length} (${batch.length} emails) for announcement ${announcementId} failed after ${EMAIL_MAX_ATTEMPTS} attempts: ${lastError}`);
    }
  }
}

async function deliverAnnouncementSlack(
  announcementId: string,
  subject: string,
  slackContent: string,
  targets: { userId: string; slackUserId: string }[],
): Promise<void> {
  if (targets.length === 0) return;

  if (!process.env.SLACK_BOT_TOKEN) {
    await recordChannelRows('Announcement', subject, slackTextToPlain(slackContent), targets.map(({ userId, slackUserId }) => ({
      user_id: userId, sent_to_email: null, sent_to_slack_user_id: slackUserId, channel: 'Slack', status: 'Failed',
    })));
    return;
  }

  // The content is already Slack mrkdwn, so it is passed through, not escaped.
  // Sequential on purpose: Slack rate-limits conversations.open and chat.postMessage.
  const rows: ChannelRow[] = [];
  let failures = 0;
  let lastError = '';
  for (const { userId, slackUserId } of targets) {
    try {
      await sendDirectMessage(slackUserId, `*${escapeSlack(subject)}*\n${slackContent}`);
      rows.push({ user_id: userId, sent_to_email: null, sent_to_slack_user_id: slackUserId, channel: 'Slack', status: 'Sent' });
    } catch (error) {
      failures += 1;
      lastError = error instanceof Error ? error.message : 'Unknown Slack error';
      rows.push({ user_id: userId, sent_to_email: null, sent_to_slack_user_id: slackUserId, channel: 'Slack', status: 'Failed' });
    }
  }

  await recordChannelRows('Announcement', subject, slackTextToPlain(slackContent), rows);
  if (failures > 0) {
    await logFailure('Slack', null, 'Announcement', `${failures} of ${targets.length} DMs for announcement ${announcementId} failed. Last error: ${lastError}`);
  }
}

/** Bulk form of recordChannelRow, for fan-out. */
async function recordChannelRows(
  eventType: NotificationEventType,
  subject: string,
  body: string,
  rows: ChannelRow[],
): Promise<void> {
  const readAt = new Date().toISOString();
  for (const chunk of chunked(rows, INSERT_CHUNK_SIZE)) {
    await supabaseAdmin.from('notifications').insert(
      chunk.map((row) => ({
        ...row,
        event_type: eventType,
        subject,
        body,
        is_read: true,
        read_at: readAt,
      })),
    );
  }
}

function chunked<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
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
  userId: string | null,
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
