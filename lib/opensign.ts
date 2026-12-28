/**
 * lib/opensign.ts
 * OpenSign API client wrapper.
 */
import crypto from 'crypto';

const webhookSecret = process.env.OPENSIGN_WEBHOOK_SECRET;
const openSignApiKey = process.env.OPENSIGN_API_KEY;

export const WAIVER_TEMPLATE_ID = process.env.OPENSIGN_WAIVER_TEMPLATE_ID;
export const CONSENT_TEMPLATE_ID = process.env.OPENSIGN_CONSENT_TEMPLATE_ID;

// Both confirmed against docs.opensignlabs.com ("Available Environments").
const OPENSIGN_API_BASES = {
  live: 'https://app.opensignlabs.com/api/v1.2',
  sandbox: 'https://sandbox.opensignlabs.com/api/v1.2',
} as const;

/**
 * OPENSIGN_ENV picks the API: unset or 'live' is live, 'sandbox' is the test API. The
 * token in OPENSIGN_API_KEY must come from the same one. Any other value throws rather
 * than falling back to live, so a typo cannot send a real signing request.
 */
function getApiBase(): string {
  const env = process.env.OPENSIGN_ENV?.trim().toLowerCase() || 'live';
  if (env === 'live' || env === 'sandbox') return OPENSIGN_API_BASES[env];
  throw new Error("OPENSIGN_ENV must be 'live' or 'sandbox'");
}

export async function sendDocument(templateId: string, signerEmail: string, signerName: string) {
  if (!openSignApiKey) throw new Error('Missing OPENSIGN_API_KEY');
  if (!templateId) throw new Error('Missing OPENSIGN template ID');

  const res = await fetch(`${getApiBase()}/createdocument/${encodeURIComponent(templateId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-token': openSignApiKey,
    },
    // TODO(opensign): UNCONFIRMED REQUEST BODY, kept as-is. OpenSign's published schema
    // (read 2026-12-28) has no body template_id, gives each signer a `role` matching the
    // template (400 without it), and returns the id as `objectId`. Confirm with one
    // sandbox call, then fix this body and the id field the send routes read. The steps
    // are in docs/04_infrastructure.md, "OpenSign sandbox".
    body: JSON.stringify({
      template_id: templateId,
      signers: [
        {
          email: signerEmail,
          name: signerName,
        },
      ],
    }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(`OpenSign API error: ${data.message || res.statusText}`);
  return data;
}

/**
 * OpenSign signs each webhook with HMAC-SHA256 over the raw JSON body, hex encoded, and
 * sends it in the `x-webhook-signature` header. Confirmed against docs.opensignlabs.com.
 */
export function verifyOpenSignWebhook(signature: string, rawBody: string): boolean {
  if (!webhookSecret) throw new Error('Missing OPENSIGN_WEBHOOK_SECRET');

  const hmac = crypto.createHmac('sha256', webhookSecret);
  const expectedSignature = hmac.update(rawBody, 'utf8').digest('hex');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expectedSignature, 'utf8'),
      Buffer.from(signature, 'utf8')
    );
  } catch (e) {
    return false;
  }
}
