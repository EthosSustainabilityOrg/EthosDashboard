/**
 * lib/opensign.ts
 * OpenSign API client wrapper.
 */
import crypto from 'crypto';

const webhookSecret = process.env.OPENSIGN_WEBHOOK_SECRET;
const openSignApiKey = process.env.OPENSIGN_API_KEY;

export const WAIVER_TEMPLATE_ID = process.env.OPENSIGN_WAIVER_TEMPLATE_ID;
export const CONSENT_TEMPLATE_ID = process.env.OPENSIGN_CONSENT_TEMPLATE_ID;

// Confirmed against docs.opensignlabs.com. The sandbox equivalent for testing is
// https://sandbox.opensignlabs.com/api/v1.2.
const OPENSIGN_API_BASE = 'https://app.opensignlabs.com/api/v1.2';

export async function sendDocument(templateId: string, signerEmail: string, signerName: string) {
  if (!openSignApiKey) throw new Error('Missing OPENSIGN_API_KEY');
  if (!templateId) throw new Error('Missing OPENSIGN template ID');

  const res = await fetch(`${OPENSIGN_API_BASE}/createdocument/${encodeURIComponent(templateId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-token': openSignApiKey,
    },
    // TODO(opensign): UNCONFIRMED REQUEST BODY. This is the pre-existing shape, kept
    // as-is. OpenSign's docs render the createdocument schema client-side and the signer
    // field names could not be confirmed. Before relying on this, make one curl against
    // https://sandbox.opensignlabs.com/api/v1.2/createdocument/{template_id} with a real
    // API token and fix this body (and the response id field the callers read) to match.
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
