/**
 * lib/onboarding-documents.ts
 * Sends the onboarding documents without the member asking: the waiver when orientation
 * finishes, and parental consent when the Board resends a failed one.
 */
import {
  CONSENT_SIGNER_ROLE,
  CONSENT_TEMPLATE_ID,
  WAIVER_SIGNER_ROLE,
  WAIVER_TEMPLATE_ID,
  reportSendFailure,
  sendDocument,
} from '@/lib/opensign';
import { supabaseAdmin } from '@/lib/supabase-admin';

export type DocumentSendResult =
  | { outcome: 'sent'; documentId: string }
  /** The document is already sent or signed, or it is not this member's turn for it. */
  | { outcome: 'skipped' }
  | { outcome: 'failed'; message: string };

type VolunteerSigner = { first_name: string; last_name: string; active_login_email: string };
type GuardianSigner = { guardian_name: string; guardian_email: string };

/**
 * Both senders claim the row first, moving its status from Not Started to Sent in one
 * update, and only then call OpenSign. Two requests at once therefore send one email.
 * If the send fails the claim is undone, so it can be tried again.
 */
export async function sendWaiver(userId: string): Promise<DocumentSendResult> {
  const { data: claimed, error: claimError } = await supabaseAdmin
    .from('onboarding')
    .update({ waiver_status: 'Sent' })
    .eq('user_id', userId)
    .eq('waiver_status', 'Not Started')
    .select('onboarding_id');

  if (!claimError && !claimed?.length) return { outcome: 'skipped' };

  try {
    if (claimError) throw new Error(claimError.message);

    const { data: signer } = await supabaseAdmin
      .from('users')
      .select('first_name, last_name, active_login_email')
      .eq('user_id', userId)
      .maybeSingle<VolunteerSigner>();
    if (!signer) throw new Error('User record not found');

    const documentId = await sendDocument(
      WAIVER_TEMPLATE_ID ?? '',
      WAIVER_SIGNER_ROLE,
      signer.active_login_email,
      `${signer.first_name} ${signer.last_name}`.trim(),
    );

    const { error: saveError } = await supabaseAdmin
      .from('onboarding')
      .update({ waiver_doc_id: documentId })
      .eq('user_id', userId);
    if (saveError) throw new Error(`document ${documentId} was sent but not saved: ${saveError.message}`);

    return { outcome: 'sent', documentId };
  } catch (error) {
    await supabaseAdmin
      .from('onboarding')
      .update({ waiver_status: 'Not Started' })
      .eq('user_id', userId)
      .eq('waiver_status', 'Sent');
    return { outcome: 'failed', message: await reportSendFailure('waiver', error, userId) };
  }
}

/** Consent only ever goes out after the member's own waiver is signed. */
export async function sendParentalConsent(userId: string): Promise<DocumentSendResult> {
  const { data: claimed, error: claimError } = await supabaseAdmin
    .from('onboarding')
    .update({ parental_consent_status: 'Sent' })
    .eq('user_id', userId)
    .eq('waiver_status', 'Signed')
    .eq('parental_consent_status', 'Not Started')
    .select('onboarding_id');

  if (!claimError && !claimed?.length) return { outcome: 'skipped' };

  try {
    if (claimError) throw new Error(claimError.message);

    const { data: signer } = await supabaseAdmin
      .from('users')
      .select('guardian_name, guardian_email')
      .eq('user_id', userId)
      .maybeSingle<GuardianSigner>();
    if (!signer) throw new Error('User record not found');

    const documentId = await sendDocument(
      CONSENT_TEMPLATE_ID ?? '',
      CONSENT_SIGNER_ROLE,
      signer.guardian_email,
      signer.guardian_name,
    );

    const { error: saveError } = await supabaseAdmin
      .from('onboarding')
      .update({ parental_consent_doc_id: documentId })
      .eq('user_id', userId);
    if (saveError) throw new Error(`document ${documentId} was sent but not saved: ${saveError.message}`);

    return { outcome: 'sent', documentId };
  } catch (error) {
    await supabaseAdmin
      .from('onboarding')
      .update({ parental_consent_status: 'Not Started' })
      .eq('user_id', userId)
      .eq('parental_consent_status', 'Sent');
    return { outcome: 'failed', message: await reportSendFailure('parental consent', error, userId) };
  }
}
