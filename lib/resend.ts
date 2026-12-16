/**
 * lib/resend.ts
 * Resend email client wrapper.
 *
 * The sender comes from RESEND_FROM_ADDRESS only. There is deliberately no fallback:
 * the sending domain is undecided (see Needs Decision in docs/SESSION_STATE.md), and
 * Resend rejects any sender whose domain is not verified in the account, so a
 * hardcoded default could only ever be wrong.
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
