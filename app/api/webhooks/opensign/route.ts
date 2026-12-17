/**
 * app/api/webhooks/opensign/route.ts
 * POST /api/webhooks/opensign
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { CONSENT_TEMPLATE_ID, sendDocument, verifyOpenSignWebhook } from '@/lib/opensign';
import { unlockOnboardingIfApproved } from '@/lib/onboarding';
import { notify, type NotificationInput } from '@/lib/notifications';

type OpenSignWebhookResponse = {
  received: true;
};

/**
 * OpenSign posts every document event to this one URL: created, viewed, signed,
 * completed and declined. Only signed and completed mean the signer actually signed.
 *
 * This gate is a safety property, not a filter for tidiness. Every member is a minor.
 * Without it, a guardian merely opening the consent email fires `viewed`, which matches
 * parental_consent_doc_id and would mark consent Signed and set completed_at, unlocking
 * the minor's onboarding on the strength of an opened email.
 */
const SIGNATURE_EVENTS = new Set(['signed', 'completed']);
const DECLINE_EVENT = 'declined';

/** `objectId` is OpenSign's document id. The others are kept as fallbacks. */
const DOCUMENT_ID_KEYS = ['objectId', 'id', 'document_id', 'documentId', 'doc_id'] as const;

type OnboardingWebhookRow = {
  onboarding_id: string;
  user_id: string;
  slack_connected: boolean;
  orientation_completed_at: string | null;
  waiver_status: 'Not Started' | 'Sent' | 'Signed';
  waiver_doc_id: string | null;
  waiver_signed_at: string | null;
  parental_consent_status: 'Not Started' | 'Sent' | 'Signed';
  parental_consent_doc_id: string | null;
  parental_consent_signed_at: string | null;
  completed_at: string | null;
};

type GuardianSigningInfo = {
  guardian_name: string;
  guardian_email: string;
};

type PendingApplicationWithProject = {
  application_id: string;
  projects: {
    name: string;
    created_by: string;
  } | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function getStringField(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }

  return null;
}

function extractOpenSignEvent(payload: unknown): string | null {
  const payloadRecord = asRecord(payload);
  if (!payloadRecord) return null;

  const event = payloadRecord.event;
  return typeof event === 'string' ? event.trim().toLowerCase() : null;
}

function extractOpenSignDocumentIdFromPayload(payload: unknown): string | null {
  const payloadRecord = asRecord(payload);
  if (!payloadRecord) return null;

  const directId = getStringField(payloadRecord, DOCUMENT_ID_KEYS);
  if (directId) return directId;

  const documentRecord = asRecord(payloadRecord.document);
  if (documentRecord) {
    const documentId = getStringField(documentRecord, DOCUMENT_ID_KEYS);
    if (documentId) return documentId;
  }

  const dataRecord = asRecord(payloadRecord.data);
  if (dataRecord) {
    return getStringField(dataRecord, DOCUMENT_ID_KEYS);
  }

  return null;
}

function extractOpenSignDocumentIdFromResponse(response: unknown): string | null {
  const responseRecord = asRecord(response);
  if (!responseRecord) return null;

  // NOTE: the createdocument response shape is unconfirmed (see the TODO in
  // lib/opensign.ts). objectId is OpenSign's document id in webhook payloads and is
  // assumed to be the same here.
  const directId = getStringField(responseRecord, DOCUMENT_ID_KEYS);
  if (directId) return directId;

  const dataRecord = asRecord(responseRecord.data);
  if (!dataRecord) return null;

  return getStringField(dataRecord, DOCUMENT_ID_KEYS);
}

async function findOnboardingByDocumentId(documentId: string): Promise<OnboardingWebhookRow | null> {
  const { data: waiverMatch } = await supabaseAdmin
    .from('onboarding')
    .select(`
      onboarding_id,
      user_id,
      slack_connected,
      orientation_completed_at,
      waiver_status,
      waiver_doc_id,
      waiver_signed_at,
      parental_consent_status,
      parental_consent_doc_id,
      parental_consent_signed_at,
      completed_at
    `)
    .eq('waiver_doc_id', documentId)
    .maybeSingle<OnboardingWebhookRow>();

  if (waiverMatch) return waiverMatch;

  const { data: consentMatch } = await supabaseAdmin
    .from('onboarding')
    .select(`
      onboarding_id,
      user_id,
      slack_connected,
      orientation_completed_at,
      waiver_status,
      waiver_doc_id,
      waiver_signed_at,
      parental_consent_status,
      parental_consent_doc_id,
      parental_consent_signed_at,
      completed_at
    `)
    .eq('parental_consent_doc_id', documentId)
    .maybeSingle<OnboardingWebhookRow>();

  return consentMatch;
}

async function sendParentalConsent(onboarding: OnboardingWebhookRow): Promise<void> {
  if (!CONSENT_TEMPLATE_ID) return;
  if (onboarding.parental_consent_doc_id) return;

  const { data: signingUser } = await supabaseAdmin
    .from('users')
    .select('guardian_name, guardian_email')
    .eq('user_id', onboarding.user_id)
    .maybeSingle<GuardianSigningInfo>();

  if (!signingUser) return;

  const openSignResponse: unknown = await sendDocument(
    CONSENT_TEMPLATE_ID,
    signingUser.guardian_email,
    signingUser.guardian_name
  );

  const consentDocId = extractOpenSignDocumentIdFromResponse(openSignResponse);
  if (!consentDocId) return;

  await supabaseAdmin
    .from('onboarding')
    .update({
      parental_consent_doc_id: consentDocId,
      parental_consent_status: 'Sent',
    })
    .eq('onboarding_id', onboarding.onboarding_id);
}

/**
 * Tell each Lead with a pending application from this volunteer, and the Board, that
 * the volunteer is ready for review (docs/06_notifications_and_edge_cases.md:20, and
 * decision 5 of 2026-12-16). Goes through the delivery layer, so email and Slack follow
 * each recipient's Onboarding Step settings. Delivery runs after the response is sent.
 */
async function notifyReadyForReview(userId: string): Promise<void> {
  const { data: applications } = await supabaseAdmin
    .from('applications')
    .select(`
      application_id,
      projects (
        name,
        created_by
      )
    `)
    .eq('user_id', userId)
    .eq('status', 'Pending')
    .returns<PendingApplicationWithProject[]>();

  const notifications: NotificationInput[] = [];
  const leadIds = new Set<string>();
  const projectNames: string[] = [];

  for (const application of applications ?? []) {
    const project = application.projects;
    if (!project) continue;
    projectNames.push(project.name);
    if (typeof project.created_by !== 'string') continue;
    leadIds.add(project.created_by);
    notifications.push({
      userId: project.created_by,
      eventType: 'Onboarding Step',
      subject: 'Volunteer ready for review',
      body: `A volunteer completed onboarding and is ready for review for ${project.name}.`,
    });
  }

  const { data: boardMembers } = await supabaseAdmin
    .from('users')
    .select('user_id')
    .eq('org_role_id', 3);

  const projectsLine = projectNames.length > 0 ? ` Pending applications: ${projectNames.join(', ')}.` : '';
  for (const board of boardMembers ?? []) {
    // A Board member who leads one of these projects already has the per-project notice.
    if (leadIds.has(board.user_id)) continue;
    notifications.push({
      userId: board.user_id,
      eventType: 'Onboarding Step',
      subject: 'Volunteer ready for review',
      body: `A volunteer completed onboarding and is ready for review.${projectsLine}`,
    });
  }

  notify(notifications);
}

export async function POST(req: NextRequest): Promise<NextResponse<OpenSignWebhookResponse>> {
  const rawBody = await req.text();

  // Header and scheme confirmed against docs.opensignlabs.com: HMAC-SHA256 over the
  // raw body, hex, in x-webhook-signature.
  const signature = req.headers.get('x-webhook-signature');

  if (!signature) {
    return new NextResponse(null, { status: 400 }) as NextResponse<OpenSignWebhookResponse>;
  }

  try {
    const isValidSignature = verifyOpenSignWebhook(signature, rawBody);
    if (!isValidSignature) {
      return new NextResponse(null, { status: 400 }) as NextResponse<OpenSignWebhookResponse>;
    }
  } catch {
    return new NextResponse(null, { status: 400 }) as NextResponse<OpenSignWebhookResponse>;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ received: true });
  }

  // Gate on the event before anything is read or written. created, viewed, and any
  // event that is missing or unknown are acknowledged and change nothing.
  const event = extractOpenSignEvent(payload);
  const isSignature = event !== null && SIGNATURE_EVENTS.has(event);
  const isDecline = event === DECLINE_EVENT;
  if (!isSignature && !isDecline) {
    return NextResponse.json({ received: true });
  }

  const documentId = extractOpenSignDocumentIdFromPayload(payload);

  if (!documentId) {
    return NextResponse.json({ received: true });
  }

  const onboarding = await findOnboardingByDocumentId(documentId);
  if (!onboarding) {
    return NextResponse.json({ received: true });
  }

  const isWaiver = onboarding.waiver_doc_id === documentId;
  const isConsent = onboarding.parental_consent_doc_id === documentId;

  if (isDecline) {
    // Never Signed. Back to Not Started so the member can send it again; completed_at
    // and the doc id are left as they are (the send routes overwrite the doc id).
    if (isWaiver) {
      await supabaseAdmin
        .from('onboarding')
        .update({ waiver_status: 'Not Started' })
        .eq('onboarding_id', onboarding.onboarding_id);
    } else if (isConsent) {
      await supabaseAdmin
        .from('onboarding')
        .update({ parental_consent_status: 'Not Started' })
        .eq('onboarding_id', onboarding.onboarding_id);
    }

    return NextResponse.json({ received: true });
  }

  const now = new Date().toISOString();

  // OpenSign sends both `signed` and `completed` for the same document, usually close
  // together. Each update below only matches a row not already Signed, so exactly one
  // of the two does the follow-up work (sending consent, notifying reviewers) and the
  // other is a no-op, even when they race.
  if (isWaiver) {
    const { data: waiverUpdated } = await supabaseAdmin
      .from('onboarding')
      .update({
        waiver_status: 'Signed',
        waiver_signed_at: now,
      })
      .eq('onboarding_id', onboarding.onboarding_id)
      .neq('waiver_status', 'Signed')
      .select('onboarding_id');

    if (!waiverUpdated || waiverUpdated.length === 0) {
      return NextResponse.json({ received: true });
    }

    await sendParentalConsent({
      ...onboarding,
      waiver_status: 'Signed',
      waiver_signed_at: now,
    });

    // This branch does not itself set completed_at — consent is only sent once the
    // waiver is signed, so it cannot already be signed here. Kept as a self-guarding
    // no-op so the unlock stays covered if the checklist order ever changes.
    await unlockOnboardingIfApproved(onboarding.user_id, 'OpenSign');

    return NextResponse.json({ received: true });
  }

  if (isConsent) {
    // TODO: re-enable Slack gate when Slack OAuth is wired
    const preReviewComplete =
      // onboarding.slack_connected &&
      onboarding.orientation_completed_at !== null &&
      onboarding.waiver_status === 'Signed';

    const { data: consentUpdated } = await supabaseAdmin
      .from('onboarding')
      .update({
        parental_consent_status: 'Signed',
        parental_consent_signed_at: now,
        completed_at: preReviewComplete ? now : onboarding.completed_at,
      })
      .eq('onboarding_id', onboarding.onboarding_id)
      .neq('parental_consent_status', 'Signed')
      .select('onboarding_id');

    if (!consentUpdated || consentUpdated.length === 0) {
      return NextResponse.json({ received: true });
    }

    if (preReviewComplete) {
      await unlockOnboardingIfApproved(onboarding.user_id, 'OpenSign');
      await notifyReadyForReview(onboarding.user_id);
    }

    return NextResponse.json({ received: true });
  }

  return NextResponse.json({ received: true });
}
