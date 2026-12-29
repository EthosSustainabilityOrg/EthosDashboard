/**
 * app/api/onboarding/send-parental-consent/route.ts
 * POST /api/onboarding/send-parental-consent
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { requireAuth } from '@/lib/api-auth';
import { CONSENT_SIGNER_ROLE, CONSENT_TEMPLATE_ID, reportSendFailure, sendDocument } from '@/lib/opensign';
import type { ApiResponse } from '@/types/api';
import type { WaiverStatus } from '@/types/onboarding';

type SendParentalConsentResponse = {
  parental_consent_status: Extract<WaiverStatus, 'Sent'>;
  parental_consent_doc_id: string;
};

type GuardianSigningInfo = {
  guardian_name: string;
  guardian_email: string;
};

export async function POST(req: NextRequest): Promise<NextResponse<ApiResponse<SendParentalConsentResponse>>> {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) return auth;

    if (!CONSENT_TEMPLATE_ID) {
      return NextResponse.json(
        { data: null, error: { code: 'INTEGRATION_ERROR', message: 'OpenSign consent template is not configured' } },
        { status: 502 }
      );
    }

    const { data: signingUser, error: userError } = await supabaseAdmin
      .from('users')
      .select('guardian_name, guardian_email')
      .eq('user_id', auth.userId)
      .maybeSingle<GuardianSigningInfo>();

    if (userError || !signingUser) {
      return NextResponse.json(
        { data: null, error: { code: 'NOT_FOUND', message: 'User record not found' } },
        { status: 404 }
      );
    }

    let consentDocId: string;
    try {
      consentDocId = await sendDocument(
        CONSENT_TEMPLATE_ID,
        CONSENT_SIGNER_ROLE,
        signingUser.guardian_email,
        signingUser.guardian_name
      );
    } catch (error) {
      const message = await reportSendFailure('parental consent', error, auth.userId);
      return NextResponse.json(
        { data: null, error: { code: 'INTEGRATION_ERROR', message } },
        { status: 502 }
      );
    }

    const { data: onboarding, error: updateError } = await supabaseAdmin
      .from('onboarding')
      .update({
        parental_consent_doc_id: consentDocId,
        parental_consent_status: 'Sent',
      })
      .eq('user_id', auth.userId)
      .select('parental_consent_status, parental_consent_doc_id')
      .maybeSingle<SendParentalConsentResponse>();

    if (updateError || !onboarding) {
      return NextResponse.json(
        { data: null, error: { code: 'NOT_FOUND', message: updateError?.message || 'Onboarding record not found' } },
        { status: 404 }
      );
    }

    return NextResponse.json({ data: onboarding, error: null });
  } catch {
    return NextResponse.json(
      { data: null, error: { code: 'VALIDATION_ERROR', message: 'Internal Server Error' } },
      { status: 500 }
    );
  }
}
