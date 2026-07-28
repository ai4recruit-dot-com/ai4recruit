import { Resend } from 'resend';

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FROM = process.env.EMAIL_FROM || 'AI4RECRUIT <onboarding@resend.dev>';

/**
 * Send an email via Resend. If no API key is configured, the send is skipped
 * and the function resolves with { sent: false } so callers can degrade
 * gracefully (e.g. surface the OTP another way in development).
 */
export async function sendEmail({ to, subject, html }) {
  if (!resend) {
    console.warn(`[mailer] RESEND_API_KEY not set — skipping email to ${to} ("${subject}")`);
    return { sent: false, reason: 'no_api_key' };
  }
  try {
    // The Resend SDK does not throw on API errors (401/403/422/etc.) — it
    // resolves with { data: null, error }. Treating that as success would tell
    // a candidate "check your inbox" when nothing was delivered, and skip the
    // dev-code fallback. Inspect error explicitly.
    const { data, error } = await resend.emails.send({ from: FROM, to, subject, html });
    if (error) {
      console.error('[mailer] send failed:', error.message || error);
      return { sent: false, reason: error.message || 'send failed' };
    }
    return { sent: true, id: data?.id || null };
  } catch (err) {
    console.error('[mailer] send failed:', err.message);
    return { sent: false, reason: err.message };
  }
}

export function emailShell(bodyHtml) {
  return `
    <div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:560px;margin:auto;color:#111827">
      ${bodyHtml}
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">
      <p style="color:#9ca3af;font-size:12px">Powered by AI4RECRUIT</p>
    </div>
  `;
}

export function button(href, label) {
  return `<a href="${href}" style="display:inline-block;background:#2563eb;color:white;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;margin:16px 0">${label}</a>`;
}

export const mailerConfigured = !!resend;
