import { Resend } from 'resend';
import { env, primaryFrontendUrl } from '../config/env.js';
import { currentLogoUrl } from '../config/brandAsset.js';

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FROM = process.env.EMAIL_FROM || 'AI4RECRUIT <ai4recruit@ai4recruit.com>';

/**
 * Send an email via Resend. If no API key is configured, the send is skipped
 * and the function resolves with { sent: false } so callers can degrade
 * gracefully (e.g. surface the OTP another way in development).
 *
 * `attachments` and `replyTo` are optional and default to absent, so every
 * existing call site behaves exactly as before.
 */
export async function sendEmail({ to, subject, html, attachments, replyTo }) {
  if (!resend) {
    console.warn(`[mailer] RESEND_API_KEY not set - skipping email to ${to} ("${subject}")`);
    return { sent: false, reason: 'no_api_key' };
  }
  try {
    // The Resend SDK returns { data, error } and does NOT throw on API errors
    // (unverified domain, restricted recipient, bad key). We must check `error`
    // ourselves - otherwise a rejected send is reported as a success.
    const { data, error } = await resend.emails.send({
      from: FROM,
      to,
      subject,
      html,
      ...(attachments?.length ? { attachments } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
    });
    if (error) {
      const reason = error.message || error.name || 'Email provider rejected the send';
      console.error(`[mailer] send to ${to} rejected:`, reason);
      return { sent: false, reason };
    }
    return { sent: true, id: data?.id || null };
  } catch (err) {
    console.error('[mailer] send failed:', err.message);
    return { sent: false, reason: err.message };
  }
}

/**
 * The shared email chrome.
 *
 * Every email now opens with the same AI4RECRUIT logo the web app and the favicon
 * use, loaded over https from the public site - an email client cannot resolve
 * a relative path, and inlining a 45KB PNG into every message would be worse.
 * If images are blocked, the alt text carries the brand name and the body below
 * is unaffected.
 */
/* ── Sending to many people ──────────────────────────────────────────── */

/**
 * How many messages go in one call to the provider.
 *
 * Resend's batch endpoint takes up to 100. Fifty is deliberate: a batch that
 * fails fails whole, so a smaller one loses less and retries cheaper, and the
 * progress a recruiter watches moves twice as often.
 */
export const BATCH_SIZE = 50;

/**
 * Resend's documented limit is two requests a second, so calls are spaced
 * rather than fired together. Six hundred milliseconds leaves headroom: being
 * rate-limited costs a retry, and a retry costs more than the wait did.
 */
const GAP_MS = 600;

const pause = (ms) => new Promise(r => setTimeout(r, ms));

const chunk = (items, size) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/**
 * Sends many messages, batched.
 *
 * Five hundred invitations used to be five hundred separate API calls made one
 * after another inside the recruiter's HTTP request. At two calls a second
 * that is four minutes of a request nobody's browser will hold open, and the
 * recruiter finds out it failed after the first two hundred have already gone.
 *
 * This is fifty per call instead, paced under the rate limit, and it reports
 * per recipient so a partial failure names who did not get theirs.
 *
 * `onProgress` is called after each batch with { sent, failed, total } so a
 * long run can be watched while it happens.
 *
 * Attachments are the exception: the batch endpoint does not carry them, so
 * anything with one is sent individually — see sendEachWithAttachment below.
 */
export async function sendBatch(messages, { onProgress } = {}) {
  const results = [];

  if (!resend) {
    console.warn(`[mailer] RESEND_API_KEY not set - skipping ${messages.length} emails`);
    return messages.map(m => ({ to: m.to, sent: false, reason: 'no_api_key' }));
  }

  const batches = chunk(messages, BATCH_SIZE);

  for (let i = 0; i < batches.length; i += 1) {
    const batch = batches[i];

    try {
      // eslint-disable-next-line no-await-in-loop
      const { data, error } = await resend.batch.send(
        batch.map(m => ({
          from: FROM,
          to: m.to,
          subject: m.subject,
          html: m.html,
          ...(m.replyTo ? { reply_to: m.replyTo } : {}),
        })),
      );

      if (error) {
        // The provider rejects a batch whole. One unroutable address — a
        // typo, a dead domain, one row of example.com left in a spreadsheet —
        // and all fifty come back failed with that address's error attached to
        // every one of them.
        //
        // That is worse than not batching at all: before, a bad row cost one
        // email. So a rejected batch is retried one message at a time. The
        // good forty-nine go out, and the one that is actually wrong is the
        // only one reported wrong, with its own reason.
        const reason = error.message || error.name || 'Email provider rejected the batch';
        console.warn(
          `[mailer] batch ${i + 1}/${batches.length} rejected (${reason}) - retrying individually`,
        );

        // eslint-disable-next-line no-await-in-loop
        const retried = await sendEachPaced(batch);
        results.push(...retried);
      } else {
        // Resend returns ids in the order they were submitted.
        const ids = Array.isArray(data?.data) ? data.data : [];
        results.push(...batch.map((m, n) => ({ to: m.to, sent: true, id: ids[n]?.id || null })));
      }
    } catch (err) {
      console.error(`[mailer] batch ${i + 1}/${batches.length} failed:`, err.message);
      results.push(...batch.map(m => ({ to: m.to, sent: false, reason: err.message })));
    }

    onProgress?.({
      sent: results.filter(r => r.sent).length,
      failed: results.filter(r => !r.sent).length,
      total: messages.length,
    });

    // No need to wait after the last one.
    if (i < batches.length - 1) await pause(GAP_MS);
  }

  return results;
}

/**
 * One at a time, paced — for messages that carry an attachment.
 *
 * The batch endpoint does not take attachments, so a report with its PDF has
 * to go on its own. Still paced under the rate limit and still reported per
 * recipient, so the caller does not have to care which path a message took.
 */
export async function sendEachPaced(messages, { onProgress } = {}) {
  const results = [];

  for (let i = 0; i < messages.length; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const result = await sendEmail(messages[i]);
    results.push({ to: messages[i].to, ...result });

    onProgress?.({
      sent: results.filter(r => r.sent).length,
      failed: results.filter(r => !r.sent).length,
      total: messages.length,
    });

    if (i < messages.length - 1) await pause(GAP_MS);
  }

  return results;
}

export function emailShell(bodyHtml) {
  const site = primaryFrontendUrl.replace(/\/$/, '');
  // Read per call rather than captured at import: verifyBrandLogo() may have
  // corrected it on boot, after this module was first loaded.
  const brandLogoUrl = currentLogoUrl();
  return `
    <div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:560px;margin:auto;color:#111827">
      <div style="padding:4px 0 20px">
        <a href="${site}" style="text-decoration:none;display:inline-block;color:#14181f">
          <!-- width is set as well as height because Outlook ignores CSS
               sizing on images and falls back to the attributes, which is how
               the mark ended up either full-size or collapsed depending on the
               client. The source is 308x272, so 36px tall is 41px wide. -->
          <img src="${brandLogoUrl}" alt="${env.brandName}" width="41" height="36"
               style="height:36px;width:41px;display:inline-block;vertical-align:middle;border:0;outline:none;text-decoration:none">
          <!-- And a wordmark beside it. Most clients block remote images on
               first contact, so an email whose only branding is an <img>
               arrives anonymous - alt text alone does not carry it. -->
          <span style="display:inline-block;vertical-align:middle;margin-left:10px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:17px;font-weight:700;letter-spacing:-0.02em;color:#14181f">${env.brandName}</span>
        </a>
      </div>
      ${bodyHtml}
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">
      <p style="color:#9ca3af;font-size:12px">
        Powered by ${env.brandName}
        &nbsp;·&nbsp; <a href="mailto:${env.supportEmail}" style="color:#9ca3af">${env.supportEmail}</a>
      </p>
    </div>
  `;
}

export function button(href, label) {
  return `<a href="${href}" style="display:inline-block;background:#1F3AE0;color:white;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;margin:16px 0">${label}</a>`;
}

export const mailerConfigured = !!resend;
