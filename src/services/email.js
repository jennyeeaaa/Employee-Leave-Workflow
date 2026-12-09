export async function sendApprovalEmail({ to, subject, text }) {
  if (!to) return { status: 'skipped', reason: 'No recipient email address.' };
  if (!process.env.RESEND_API_KEY) {
    return { status: 'simulated', reason: 'RESEND_API_KEY is not configured.' };
  }
  const from = process.env.EMAIL_FROM || 'onboarding@resend.dev';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ from, to: [to], subject, text }),
    signal: AbortSignal.timeout(8000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.message || `Email provider returned HTTP ${response.status}`);
    error.status = 502;
    throw error;
  }
  return { status: 'sent', id: payload.id || null };
}
