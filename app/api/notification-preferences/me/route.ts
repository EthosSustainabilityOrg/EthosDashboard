import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticate } from '@/lib/api-auth';
import type { ApiResponse } from '@/types/api';
import type { NotificationPreferences } from '@/types/notification-preferences';

/** The boolean toggle columns. Excludes ids, timestamps and the prompt marker. */
type PreferenceField = {
  [K in keyof NotificationPreferences]-?: NonNullable<NotificationPreferences[K]> extends boolean ? K : never;
}[keyof NotificationPreferences];
type PreferencePatch = Partial<Record<PreferenceField, boolean>>;

/**
 * Every toggle column. Email and Slack may both be off for any event (decision
 * 2026-12-16): the in-app record is always written, and the settings page recommends
 * keeping both on rather than enforcing it. The general_* and onboarding_step_*
 * columns arrive with migration 030 and are refused until they exist.
 */
const PREFERENCE_FIELDS: ReadonlyArray<PreferenceField> = [
  'application_received_email', 'application_received_slack',
  'application_approved_email', 'application_approved_slack',
  'application_rejected_email', 'application_rejected_slack',
  'task_assigned_email', 'task_assigned_slack',
  'task_updated_email', 'task_updated_slack',
  'badge_awarded_email', 'badge_awarded_slack',
  'role_changed_email', 'role_changed_slack',
  'announcement_email', 'announcement_slack',
  'general_email', 'general_slack',
  'onboarding_step_email', 'onboarding_step_slack',
];

function isPreferenceField(value: string): value is PreferenceField {
  return PREFERENCE_FIELDS.includes(value as PreferenceField);
}

function parsePreferencePatch(value: unknown): PreferencePatch | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const patch: PreferencePatch = {};
  for (const [key, fieldValue] of Object.entries(value)) {
    if (!isPreferenceField(key) || typeof fieldValue !== 'boolean') return null;
    patch[key] = fieldValue;
  }

  return patch;
}

/**
 * Read the caller's preferences, creating the row with column defaults if it is
 * missing. The row is normally created on first approval, but that insert is
 * best-effort and Board or Lead accounts made by hand never pass through approval.
 * Without a row there is no settings page to turn anything off from.
 */
async function getOrCreatePreferences(userId: string): Promise<NotificationPreferences | null> {
  const { data: existing } = await supabaseAdmin
    .from('notification_preferences')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle<NotificationPreferences>();

  if (existing) return existing;

  // Fails on the users FK for an account with no users row yet, which then reads as
  // not found. ignoreDuplicates covers a concurrent create.
  await supabaseAdmin
    .from('notification_preferences')
    .upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true });

  const { data: created } = await supabaseAdmin
    .from('notification_preferences')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle<NotificationPreferences>();

  return created;
}

export async function GET(req: NextRequest): Promise<NextResponse<ApiResponse<NotificationPreferences>>> {
  const auth = await authenticate(req);
  const userId = auth?.userId ?? null;
  if (!userId) {
    return NextResponse.json({ data: null, error: { code: 'UNAUTHORIZED', message: 'Invalid token' } }, { status: 401 });
  }

  const preferences = await getOrCreatePreferences(userId);
  if (!preferences) {
    return NextResponse.json({ data: null, error: { code: 'NOT_FOUND', message: 'Notification preferences not found' } }, { status: 404 });
  }

  return NextResponse.json({ data: preferences, error: null });
}

export async function PATCH(req: NextRequest): Promise<NextResponse<ApiResponse<NotificationPreferences>>> {
  const auth = await authenticate(req);
  const userId = auth?.userId ?? null;
  if (!userId) {
    return NextResponse.json({ data: null, error: { code: 'UNAUTHORIZED', message: 'Invalid token' } }, { status: 401 });
  }

  const rawBody: unknown = await req.json().catch(() => null);
  const patch = parsePreferencePatch(rawBody);

  if (!patch) {
    return NextResponse.json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'Invalid notification preference update' } }, { status: 400 });
  }

  const currentPreferences = await getOrCreatePreferences(userId);
  if (!currentPreferences) {
    return NextResponse.json({ data: null, error: { code: 'NOT_FOUND', message: 'Notification preferences not found' } }, { status: 404 });
  }

  // A column added by migration 030 is absent from the row until it is applied.
  const unavailable = Object.keys(patch).some((key) => !(key in currentPreferences));
  if (unavailable) {
    return NextResponse.json(
      { data: null, error: { code: 'VALIDATION_ERROR', message: 'That notification setting is not available yet' } },
      { status: 400 }
    );
  }

  // Any choice about announcement email, from the one-time prompt or from settings,
  // counts as the answer, so the prompt is not shown again.
  const update: PreferencePatch & { announcement_email_prompted_at?: string } = { ...patch };
  if (
    patch.announcement_email !== undefined
    && 'announcement_email_prompted_at' in currentPreferences
    && currentPreferences.announcement_email_prompted_at === null
  ) {
    update.announcement_email_prompted_at = new Date().toISOString();
  }

  const { data: updatedPreferences, error } = await supabaseAdmin
    .from('notification_preferences')
    .update(update)
    .eq('user_id', userId)
    .select()
    .single<NotificationPreferences>();

  if (error || !updatedPreferences) {
    return NextResponse.json(
      { data: null, error: { code: 'VALIDATION_ERROR', message: 'Your notification settings could not be saved' } },
      { status: 400 }
    );
  }

  return NextResponse.json({ data: updatedPreferences, error: null });
}
