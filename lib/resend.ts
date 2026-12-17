/**
 * lib/resend.ts
 * Resend email client wrapper.
 *
 * The sender comes from RESEND_FROM_ADDRESS only, with no fallback in code. The
 * value is recorded in docs/SESSION_STATE.md (Manual setup). Resend rejects any
 * sender whose domain is not verified in the account, so a hardcoded default would
 * fail silently on any environment where the variable was forgotten.
 */

/** True when both the API key and the sender are set. */
export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_ADDRESS);
}

export async function sendEmail(to: string, subject: string, body: string) {
  const resendApiKey = process.env.RESEND_API_KEY;
  const fromAddress = process.env.RESEND_FROM_ADDRESS;
  if (!resendApiKey) throw new Error('Missing RESEND_API_KEY');
  if (!fromAddress) throw new Error('Missing RESEND_FROM_ADDRESS');

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${resendApiKey}`,
    },
    body: JSON.stringify({
      from: fromAddress,
      to,
      subject,
      html: body,
    }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(`Resend API error: ${data.message || res.statusText}`);
  return data;
}

export type BatchEmail = {
  to: string;
  subject: string;
  html: string;
};

/**
 * Send up to 100 emails in one Resend call (POST /emails/batch, a top-level array of
 * the same objects single send takes). Throws on any non-2xx, so the caller treats the
 * whole batch as failed: the docs do not say whether a batch can partly succeed.
 *
 * idempotencyKey is sent as Resend's Idempotency-Key header (keys expire after 24
 * hours), so retrying the same batch with the same key should not send it twice.
 * That dedup behaviour is documented, not observed.
 */
export async function sendEmailBatch(emails: BatchEmail[], idempotencyKey: string) {
  const resendApiKey = process.env.RESEND_API_KEY;
  const fromAddress = process.env.RESEND_FROM_ADDRESS;
  if (!resendApiKey) throw new Error('Missing RESEND_API_KEY');
  if (!fromAddress) throw new Error('Missing RESEND_FROM_ADDRESS');
  if (emails.length === 0) return { data: [] };
  if (emails.length > 100) throw new Error('A Resend batch holds at most 100 emails');

  const res = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${resendApiKey}`,
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(emails.map((email) => ({ from: fromAddress, ...email }))),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Resend API error (batch, ${res.status}): ${data.message || res.statusText}`);
  return data;
}
