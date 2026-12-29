/**
 * app/api/onboarding/send-waiver/route.ts
 * POST /api/onboarding/send-waiver
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { requireAuth } from '@/lib/api-auth';
import { WAIVER_SIGNER_ROLE, WAIVER_TEMPLATE_ID, reportSendFailure, sendDocument } from '@/lib/opensign';
import type { ApiResponse } from '@/types/api';
import type { WaiverStatus } from '@/types/onboarding';

type SendWaiverResponse = {
  waiver_status: Extract<WaiverStatus, 'Sent'>;
  waiver_doc_id: string;
};

type UserSigningInfo = {
  first_name: string;
  last_name: string;
  active_login_email: string;
};

export async function POST(req: NextRequest): Promise<NextResponse<ApiResponse<SendWaiverResponse>>> {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) return auth;

    if (!WAIVER_TEMPLATE_ID) {
      return NextResponse.json(
        { data: null, error: { code: 'INTEGRATION_ERROR', message: 'OpenSign waiver template is not configured' } },
        { status: 502 }
      );
    }

    const { data: signingUser, error: userError } = await supabaseAdmin
      .from('users')
      .select('first_name, last_name, active_login_email')
      .eq('user_id', auth.userId)
      .maybeSingle<UserSigningInfo>();

    if (userError || !signingUser) {
      return NextResponse.json(
        { data: null, error: { code: 'NOT_FOUND', message: 'User record not found' } },
        { status: 404 }
      );
    }

    const signerName = `${signingUser.first_name} ${signingUser.last_name}`.trim();

    let waiverDocId: string;
    try {
      waiverDocId = await sendDocument(
        WAIVER_TEMPLATE_ID,
        WAIVER_SIGNER_ROLE,
        signingUser.active_login_email,
        signerName
      );
    } catch (error) {
      const message = await reportSendFailure('waiver', error, auth.userId);
      return NextResponse.json(
        { data: null, error: { code: 'INTEGRATION_ERROR', message } },
        { status: 502 }
      );
    }

    const { data: onboarding, error: updateError } = await supabaseAdmin
      .from('onboarding')
      .update({
        waiver_doc_id: waiverDocId,
        waiver_status: 'Sent',
      })
      .eq('user_id', auth.userId)
      .select('waiver_status, waiver_doc_id')
      .maybeSingle<SendWaiverResponse>();

    if (updateError || !onboarding) {
      return NextResponse.json(
        {
          data: null,
          error: {
            code: 'NOT_FOUND',
            message: updateError?.message || 'Onboarding record not found',
          },
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      data: onboarding,
      error: null,
    });
  } catch {
    return NextResponse.json(
      { data: null, error: { code: 'VALIDATION_ERROR', message: 'Internal Server Error' } },
      { status: 500 }
    );
  }
}
