/**
 * app/api/applications/[application_id]/approve/route.ts
 * PATCH /api/applications/:application_id/approve
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { requireAuth } from '@/lib/api-auth';
import { inviteToChannel } from '@/lib/slack';
import { unlockOnboardingIfApproved } from '@/lib/onboarding';
import { deliverNotification } from '@/lib/notifications';
import { isHqProjectType } from '@/lib/project-types';
import type { ApiResponse } from '@/types/api';
import type { Application } from '@/types/applications';

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ application_id: string }> }
): Promise<NextResponse<ApiResponse<Application>>> {
  try {
    // 1. Verify Auth
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) return auth;

    const orgRoleId = auth.orgRoleId;

    const { application_id: applicationId } = await params;

    // 2. Fetch Application Context
    const { data: appData, error: appError } = await supabaseAdmin
      .from('applications')
      .select(`
        application_id,
        user_id,
        project_id,
        status,
        projects ( created_by, slack_channel_id, project_type_id ),
        users!applications_user_id_fkey ( slack_user_id )
      `)
      .eq('application_id', applicationId)
      .maybeSingle();

    if (appError || !appData) {
      return NextResponse.json(
        { data: null, error: { code: 'NOT_FOUND', message: 'Application not found' } },
        { status: 404 }
      );
    }

    // 3. Enforce Scope: Board or (Project Lead AND created_by = self)
    const projectRow = Array.isArray(appData.projects) ? appData.projects[0] : appData.projects;
    const userRow = Array.isArray(appData.users) ? appData.users[0] : appData.users;

    if (orgRoleId !== 3) {
      if (orgRoleId !== 2 || projectRow?.created_by !== auth.userId) {
        return NextResponse.json(
          { data: null, error: { code: 'FORBIDDEN', message: 'Cannot approve applications for this project' } },
          { status: 403 }
        );
      }
    }

    // 4. Validate Status
    if (appData.status !== 'Pending') {
      return NextResponse.json(
        { data: null, error: { code: 'CONFLICT', message: `Application is already ${appData.status}` } },
        { status: 409 }
      );
    }

    // 4b. Enforce the 3-active-project limit and the HQ rules at approval time.
    // AGENTS.md specifies the limit belongs here. POST /api/applications also
    // checks all three, but those checks are stale by the time a Lead approves: a
    // member may hold several pending applications that each passed independently
    // when submitted, and approving them all would break the rules.
    const { data: activeApps, error: activeError } = await supabaseAdmin
      .from('applications')
      .select('application_id, projects!inner ( project_type_id )')
      .eq('user_id', appData.user_id)
      .eq('status', 'Approved')
      // A closed project is not active (decided 2026-10-29). Needs the !inner join above:
      // with a plain embed this filter would null the embed instead of dropping the row.
      .is('projects.closed_at', null);

    if (activeError || !activeApps) {
      return NextResponse.json(
        { data: null, error: { code: 'VALIDATION_ERROR', message: 'Could not check this volunteer\'s active projects' } },
        { status: 400 }
      );
    }

    if (activeApps.length >= 3) {
      return NextResponse.json(
        { data: null, error: { code: 'LIMIT_REACHED', message: 'This volunteer already has 3 active projects' } },
        { status: 409 }
      );
    }

    // HQ: an HQ project must be the member's only active project (02_roles_and_permissions.md).
    // Fails closed: a missing project type is treated as HQ, so approval is refused rather
    // than letting the rule be skipped.
    const targetTypeId = projectRow?.project_type_id;
    const targetIsHq = typeof targetTypeId !== 'number' || isHqProjectType(targetTypeId);
    const hasActiveHqProject = activeApps.some((app) => {
      const project = Array.isArray(app.projects) ? app.projects[0] : app.projects;
      return project ? isHqProjectType(project.project_type_id) : false;
    });

    if (hasActiveHqProject) {
      return NextResponse.json(
        { data: null, error: { code: 'CONFLICT', message: 'This volunteer is on an HQ project, which must be their only active project' } },
        { status: 409 }
      );
    }

    if (targetIsHq && activeApps.length > 0) {
      return NextResponse.json(
        { data: null, error: { code: 'CONFLICT', message: 'An HQ project must be this volunteer\'s only active project, and they already have an active project' } },
        { status: 409 }
      );
    }

    // 5. Parse Body
    const body = await req.json().catch(() => null);
    if (!body || !body.project_role_id) {
      return NextResponse.json(
        { data: null, error: { code: 'VALIDATION_ERROR', message: 'Please select a role for this volunteer' } },
        { status: 400 }
      );
    }

    // 6. Perform Update
    const { data: updatedApp, error: updateError } = await supabaseAdmin
      .from('applications')
      .update({
        status: 'Approved',
        project_role_id: body.project_role_id,
        reviewed_by: auth.userId,
        reviewed_at: new Date().toISOString()
      })
      .eq('application_id', applicationId)
      .select()
      .single();

    if (updateError || !updatedApp) {
      return NextResponse.json(
        { data: null, error: { code: 'VALIDATION_ERROR', message: updateError?.message || 'Failed to approve application' } },
        { status: 400 }
      );
    }

    const applicantId = updatedApp.user_id;

    // 7. Unlock the App (Chunk 1 checklist step 6 — project lead review is the final step).
    // No-op until the onboarding record is complete; the consent webhook and orientation
    // route call this too, so whichever half lands last performs the unlock.
    await unlockOnboardingIfApproved(applicantId, 'Supabase');

    // 8. Profile & Preference Initialization (Fire-and-forget logic using upsert ignoring duplicates)
    void supabaseAdmin
      .from('notification_preferences')
      .upsert({ user_id: applicantId }, { onConflict: 'user_id', ignoreDuplicates: true });

    void supabaseAdmin
      .from('directory_profiles')
      .upsert({ user_id: applicantId }, { onConflict: 'user_id', ignoreDuplicates: true });

    // 9. Add Applicant to Slack Channel
    const slackUserId = userRow?.slack_user_id;
    const slackChannelId = projectRow?.slack_channel_id;

    if (slackUserId && slackChannelId) {
      inviteToChannel(slackChannelId, [slackUserId]).catch(async (slackErr: unknown) => {
        const message = slackErr instanceof Error ? slackErr.message : String(slackErr);
        await supabaseAdmin.from('system_logs').insert({
          integration: 'Slack',
          error_type: 'Channel Invite Failed',
          error_message: `Failed to add user ${slackUserId} to channel ${slackChannelId}: ${message}`,
          affected_user_id: applicantId,
          resolved: false
        });
      });
    }

    // 10. Send Notification
    // Writes the in-app row and attempts email/Slack per the user's preferences.
    // Fire-and-forget: delivery must never fail or delay the approval response.
    void deliverNotification({
      userId: applicantId,
      eventType: 'Application Approved',
      subject: 'Application Approved',
      body: 'Your application has been approved and you have been added to the team!',
    });

    // 11. Return Response
    return NextResponse.json({
      data: updatedApp as Application,
      error: null
    });

  } catch (error) {
    return NextResponse.json(
      { data: null, error: { code: 'VALIDATION_ERROR', message: 'Internal Server Error' } },
      { status: 500 }
    );
  }
}
