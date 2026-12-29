/**
 * lib/opensign.ts
 * OpenSign API client wrapper.
 */
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { CONSENT_SEND_FAILED } from '@/types/system-logs';

const webhookSecret = process.env.OPENSIGN_WEBHOOK_SECRET;
const openSignApiKey = process.env.OPENSIGN_API_KEY;

export const WAIVER_TEMPLATE_ID = process.env.OPENSIGN_WAIVER_TEMPLATE_ID;
export const CONSENT_TEMPLATE_ID = process.env.OPENSIGN_CONSENT_TEMPLATE_ID;

/** Must match the role names in the OpenSign templates exactly. */
export const WAIVER_SIGNER_ROLE = 'Volunteer';
export const CONSENT_SIGNER_ROLE = 'Guardian';

type OpenSignSignerRole = typeof WAIVER_SIGNER_ROLE | typeof CONSENT_SIGNER_ROLE;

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

/** OpenSign answered, but refused the request or sent no document id. */
export class OpenSignApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = 'OpenSignApiError';
  }
}

const MAX_ERROR_TEXT = 300;
const SEND_TIMEOUT_MS = 15_000;

function getText(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** An error page from a proxy is not JSON. That becomes {}, so the status still surfaces. */
async function readReply(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await res.text());
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/**
 * Creates a document from a template, which emails the signer, and returns its id.
 *
 * Request and reply follow OpenSign's published v1.2 schema (docs.opensignlabs.com,
 * "Create Document from Template", read 2026-12-29). Success is { objectId, signurl,
 * message }; a refusal is { error }. No real call has been made yet: see
 * docs/04_infrastructure.md, "OpenSign sandbox".
 */
export async function sendDocument(
  templateId: string,
  signerRole: OpenSignSignerRole,
  signerEmail: string,
  signerName: string,
): Promise<string> {
  if (!openSignApiKey) throw new Error('Missing OPENSIGN_API_KEY');
  if (!templateId) throw new Error('Missing OPENSIGN template ID');

  const res = await fetch(`${getApiBase()}/createdocument/${encodeURIComponent(templateId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-token': openSignApiKey,
    },
    body: JSON.stringify({
      signers: [{ role: signerRole, email: signerEmail, name: signerName }],
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });

  const reply = await readReply(res);
  const errorText = getText(reply, 'error')?.slice(0, MAX_ERROR_TEXT);
  if (!res.ok) {
    throw new OpenSignApiError(errorText ?? `OpenSign returned HTTP ${res.status}`, res.status);
  }

  const documentId = getText(reply, 'objectId');
  if (!documentId) {
    throw new OpenSignApiError(
      errorText ?? 'OpenSign response did not include a document ID',
      res.status,
    );
  }
  return documentId;
}

/**
 * Records a failed send in system_logs (Board only) and returns the message for the API
 * error. OpenSign's own text is included; other failures (missing key, network) are
 * internal, so their detail stays in the log.
 */
export async function reportSendFailure(
  document: 'waiver' | 'parental consent',
  error: unknown,
  userId: string,
): Promise<string> {
  const summary = `OpenSign ${document} send failed`;
  const detail = error instanceof Error ? error.message : String(error);
  const fromOpenSign = error instanceof OpenSignApiError;

  await supabaseAdmin.from('system_logs').insert({
    integration: 'OpenSign',
    error_type: document === 'waiver' ? 'Waiver Send Failed' : CONSENT_SEND_FAILED,
    error_message: `${summary}${fromOpenSign ? ` (HTTP ${error.status})` : ''}: ${detail}`,
    affected_user_id: userId,
    resolved: false,
  });

  return fromOpenSign ? `${summary}: ${detail}` : summary;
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
