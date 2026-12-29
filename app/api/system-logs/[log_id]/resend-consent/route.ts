/**
 * app/api/system-logs/[log_id]/resend-consent/route.ts
 * POST /api/system-logs/:log_id/resend-consent
 */
import { NextRequest, NextResponse } from 'next/server';
import { apiError, requireAuth } from '@/lib/api-auth';
import { sendParentalConsent } from '@/lib/onboarding-documents';
import { supabaseAdmin } from '@/lib/supabase-admin';
import type { ApiResponse } from '@/types/api';
import { CONSENT_SEND_FAILED, type SystemLog } from '@/types/system-logs';

type ResendConsentResponse = {
  parental_consent_status: 'Sent';
};

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ log_id: string }> },
): Promise<NextResponse<ApiResponse<ResendConsentResponse>>> {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  if (auth.orgRoleId !== 3) return apiError('FORBIDDEN', 'Board only', 403);

  const { log_id: logId } = await params;
  const { data: log, error } = await supabaseAdmin
    .from('system_logs')
    .select('error_type, affected_user_id')
    .eq('log_id', logId)
    .maybeSingle<Pick<SystemLog, 'error_type' | 'affected_user_id'>>();

  if (error) return apiError('VALIDATION_ERROR', 'This log could not be read', 400);
  if (!log || log.error_type !== CONSENT_SEND_FAILED || !log.affected_user_id) {
    return apiError('NOT_FOUND', 'No failed parental consent send was found for this log', 404);
  }

  const result = await sendParentalConsent(log.affected_user_id);

  if (result.outcome === 'skipped') {
    return apiError(
      'CONFLICT',
      'Parental consent was already sent, or the volunteer has not signed the waiver yet',
      409,
    );
  }
  if (result.outcome === 'failed') return apiError('INTEGRATION_ERROR', result.message, 502);

  await supabaseAdmin
    .from('system_logs')
    .update({ resolved: true, resolved_at: new Date().toISOString() })
    .eq('log_id', logId);

  return NextResponse.json({ data: { parental_consent_status: 'Sent' }, error: null });
}
