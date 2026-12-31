/**
 * lib/onboarding.ts
 * Shared onboarding-completion logic.
 */
import { notify, type NotificationInput } from '@/lib/notifications';
import { supabaseAdmin } from '@/lib/supabase-admin';

type LogIntegration = 'Supabase' | 'OpenSign' | 'Slack' | 'Resend' | 'GoogleDrive';

/**
 * Unlocks the app for a member once both halves of the gate are satisfied:
 * the onboarding record is complete (Slack, orientation, waiver, parental consent) and
 * an application has been approved.
 *
 * The two halves can land in either order — a lead can approve before the guardian
 * signs, or the guardian can sign before a lead reviews — so this is called from the
 * approve route and from every path that can set onboarding.completed_at. It re-reads
 * completed_at itself, so callers do not need to know which half they just satisfied,
 * and it is a no-op when either half is still outstanding.
 *
 * All members are minors: onboarding.completed_at is the record that parental consent
 * was signed, so it is never bypassed here.
 */
export async function unlockOnboardingIfApproved(
  userId: string,
  integration: LogIntegration
): Promise<void> {
  const { data: onboarding } = await supabaseAdmin
    .from('onboarding')
    .select('completed_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (!onboarding?.completed_at) return;

  // A member may hold several approved applications (max 3 active projects),
  // so limit before maybeSingle — any one approval is enough to unlock.
  const { data: approvedApp } = await supabaseAdmin
    .from('applications')
    .select('application_id')
    .eq('user_id', userId)
    .eq('status', 'Approved')
    .limit(1)
    .maybeSingle();

  if (!approvedApp) return;

  const { error: unlockError } = await supabaseAdmin
    .from('users')
    .update({ onboarding_complete: true })
    .eq('user_id', userId);

  if (unlockError) {
    await supabaseAdmin.from('system_logs').insert({
      integration,
      error_type: 'Onboarding Unlock Failed',
      error_message: `Onboarding complete and application ${approvedApp.application_id} approved, but failed to set onboarding_complete: ${unlockError.message}`,
      affected_user_id: userId,
      resolved: false
    });
  }
}

/**
 * Sets completed_at if every step is done, then unlocks and tells the reviewers.
 * Returns the completion time when this call is the one that completed onboarding.
 *
 * For Slack, which can be the last step to finish. The check and the write are one
 * update, so it cannot complete a record whose consent is unsigned, and two calls at
 * once cannot both notify.
 */
export async function completeOnboardingIfReady(userId: string): Promise<string | null> {
  const now = new Date().toISOString();
  const { data: completed } = await supabaseAdmin
    .from('onboarding')
    .update({ completed_at: now })
    .eq('user_id', userId)
    .eq('slack_connected', true)
    .eq('waiver_status', 'Signed')
    .eq('parental_consent_status', 'Signed')
    .not('orientation_completed_at', 'is', null)
    .is('completed_at', null)
    .select('onboarding_id')
    .maybeSingle();

  if (!completed) return null;

  await unlockOnboardingIfApproved(userId, 'Slack');
  await notifyReviewers(userId);
  return now;
}

type PendingApplicationRow = {
  projects: { name: string; created_by: string | null } | null;
};

/**
 * docs/06:20: all pre-review steps done goes to the Lead and the Board. Same notices as
 * notifyReadyForReview in the OpenSign webhook, which covers consent finishing last.
 */
async function notifyReviewers(userId: string): Promise<void> {
  const [{ data: applications }, { data: board }] = await Promise.all([
    supabaseAdmin
      .from('applications')
      .select('projects ( name, created_by )')
      .eq('user_id', userId)
      .eq('status', 'Pending')
      .returns<PendingApplicationRow[]>(),
    supabaseAdmin.from('users').select('user_id').eq('org_role_id', 3),
  ]);

  const projects = (applications ?? []).flatMap(({ projects: project }) => (project ? [project] : []));
  const leadIds = new Set(projects.map((project) => project.created_by));
  const notice = { eventType: 'Onboarding Step', subject: 'Volunteer ready for review' } as const;
  const pending = projects.length > 0
    ? ` Pending applications: ${projects.map((project) => project.name).join(', ')}.`
    : '';

  const notices: NotificationInput[] = [];
  for (const { name, created_by: leadId } of projects) {
    if (!leadId) continue;
    notices.push({
      ...notice,
      userId: leadId,
      body: `A volunteer completed onboarding and is ready for review for ${name}.`,
    });
  }
  for (const { user_id: boardId } of board ?? []) {
    // A Board member who leads one of these projects already has the per-project notice.
    if (leadIds.has(boardId)) continue;
    notices.push({
      ...notice,
      userId: boardId,
      body: `A volunteer completed onboarding and is ready for review.${pending}`,
    });
  }
  notify(notices);
}
