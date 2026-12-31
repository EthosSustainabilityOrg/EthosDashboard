/**
 * app/api/onboarding/connect-slack/route.ts
 * POST /api/onboarding/connect-slack
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { apiError, requireAuth } from '@/lib/api-auth';
import { notify } from '@/lib/notifications';
import { completeOnboardingIfReady } from '@/lib/onboarding';
import { SlackConnectError, identifySlackUser } from '@/lib/slack-oauth';
import { SLACK_CALLBACK_PATH } from '@/lib/slack-connect-client';
import type { ApiResponse } from '@/types/api';

type ConnectSlackResponse = {
  slack_user_id: string;
  slack_connected: boolean;
};

const UNIQUE_VIOLATION = '23505';
const REMINDER_SUBJECT = 'Connect your Slack account';
const REMINDER_INTERVAL_MS = 24 * 60 * 60 * 1000;

const EXPIRED_MESSAGE = 'That Slack sign-in expired. Please try connecting again.';
const WRONG_WORKSPACE_MESSAGE =
  'You signed in to a different Slack workspace. Choose the Ethos workspace and try again.';
const UNAVAILABLE_MESSAGE =
  'Slack could not be reached. You can continue with orientation and connect Slack later.';

function readSlackCode(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const code = (value as Record<string, unknown>).slack_code;
  return typeof code === 'string' && code.trim() ? code.trim() : null;
}

/** Must equal the address the browser sent to Slack, which it built from its own origin. */
function callbackUrl(req: NextRequest): string {
  const protocol = req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '');
  const host = req.headers.get('host') ?? req.nextUrl.host;
  return `${protocol}://${host}${SLACK_CALLBACK_PATH}`;
}

async function logSlackFailure(userId: string, message: string): Promise<void> {
  await supabaseAdmin.from('system_logs').insert({
    integration: 'Slack',
    error_type: 'Slack Connect Failed',
    error_message: message,
    affected_user_id: userId,
    resolved: false,
  });
}

/** docs/06: a failed connection sends a reminder. At most one a day, however often they retry. */
async function remindToConnect(userId: string): Promise<void> {
  const { data: recent, error } = await supabaseAdmin
    .from('notifications')
    .select('notification_id')
    .eq('user_id', userId)
    .eq('subject', REMINDER_SUBJECT)
    .gte('sent_at', new Date(Date.now() - REMINDER_INTERVAL_MS).toISOString())
    .limit(1)
    .maybeSingle();
  if (error || recent) return;

  notify({
    userId,
    eventType: 'Onboarding Step',
    subject: REMINDER_SUBJECT,
    body: 'We could not connect your Slack account. You can carry on with your other onboarding steps, then open the Ethos app and choose Connect Slack to try again. Slack must be connected before onboarding can finish.',
  });
}

export async function POST(
  req: NextRequest,
): Promise<NextResponse<ApiResponse<ConnectSlackResponse>>> {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) return auth;

    const code = readSlackCode(await req.json().catch(() => null));
    if (!code) return apiError('VALIDATION_ERROR', 'A Slack authorization code is required', 400);

    // Checked first so that nothing is stored for someone with no checklist to update.
    const { data: existing } = await supabaseAdmin
      .from('onboarding')
      .select('onboarding_id')
      .eq('user_id', auth.userId)
      .maybeSingle();
    if (!existing) return apiError('NOT_FOUND', 'Onboarding record not found', 404);

    let slackUserId: string;
    try {
      slackUserId = await identifySlackUser(code, callbackUrl(req));
    } catch (error) {
      if (!(error instanceof SlackConnectError)) throw error;
      if (error.reason === 'expired') return apiError('INTEGRATION_ERROR', EXPIRED_MESSAGE, 502);
      if (error.reason === 'wrong_workspace') return apiError('CONFLICT', WRONG_WORKSPACE_MESSAGE, 409);

      await logSlackFailure(auth.userId, error.message);
      await remindToConnect(auth.userId);
      return apiError('INTEGRATION_ERROR', UNAVAILABLE_MESSAGE, 502);
    }

    const { error: userError } = await supabaseAdmin
      .from('users')
      .update({ slack_user_id: slackUserId })
      .eq('user_id', auth.userId);

    if (userError?.code === UNIQUE_VIOLATION) {
      return apiError('CONFLICT', 'That Slack account is already connected to another member.', 409);
    }

    const { data: onboarding, error: onboardingError } = userError
      ? { data: null, error: userError }
      : await supabaseAdmin
          .from('onboarding')
          .update({ slack_connected: true, slack_connected_at: new Date().toISOString() })
          .eq('user_id', auth.userId)
          .select('slack_connected')
          .maybeSingle();

    if (onboardingError || !onboarding) {
      await logSlackFailure(
        auth.userId,
        `Could not save the connection: ${onboardingError?.message ?? 'no onboarding record'}`,
      );
      return apiError('VALIDATION_ERROR', 'Your Slack connection could not be saved. Please try again.', 500);
    }

    // Slack can be the last step, because a member may skip it and come back.
    await completeOnboardingIfReady(auth.userId);

    return NextResponse.json({
      data: { slack_user_id: slackUserId, slack_connected: onboarding.slack_connected },
      error: null,
    });
  } catch {
    return apiError('VALIDATION_ERROR', 'Something went wrong. Please try again.', 500);
  }
}
