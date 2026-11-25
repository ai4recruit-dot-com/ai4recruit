// Telling an operator that something needs them.
//
// The product deliberately does not let a payment reactivate an account -
// only an admin can, so a renewal that nobody notices leaves a paying customer
// locked in read-only mode until they chase support. That is the gap this
// closes: the money arriving is the trigger for a human to act, so the money
// arriving has to reach a human.
//
// Every send is fire-and-forget. A notification that cannot be delivered must
// never fail the payment that caused it: the invoice is already written and the
// customer is already on their plan by the time this runs.

import { env, adminPanelUrl } from '../config/env.js';
import { sendEmail, emailShell, button } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { money } from '../domain/billing/invoice.js';
import { accountState } from '../domain/billing/billingCycle.js';

/** Where an operator opens this customer. */
export function customerPanelUrl(email) {
  return `${adminPanelUrl}/customers/${encodeURIComponent(email)}`;
}

const row = (label, value) => `
  <tr>
    <td style="padding:6px 16px 6px 0;color:#6b7280;font-size:13px;white-space:nowrap">${escapeHtml(label)}</td>
    <td style="padding:6px 0;color:#14181f;font-size:13px">${value}</td>
  </tr>`;

/**
 * "X paid - their account is waiting to be reactivated."
 *
 * `user` is read after the plan change, so the status in the email is the
 * status the operator will see when they open the panel.
 */
export async function notifyAdminOfPayment({ user, invoice, plan, renewal = false }) {
  if (!env.paymentNotifyAdmin) return { sent: false, reason: 'disabled' };
  if (!env.adminNotifyEmail) {
    console.warn('[notify] a payment arrived but ADMIN_NOTIFY_EMAIL is not set - nobody was told');
    return { sent: false, reason: 'no_recipient' };
  }

  const state = accountState(user);
  // The whole reason this email exists. An account that is still switched off
  // after a successful payment is the one case that needs a person, so it
  // leads the subject line rather than being buried in the body.
  const needsReactivation = !state.active;

  const who = user?.companyName || user?.name || user?.email || 'A customer';
  const amount = invoice ? money(invoice.amount, invoice.currency) : null;

  const subject = needsReactivation
    ? `Action needed - ${who} paid and is still deactivated`
    : `Payment received - ${who}${renewal ? ' (renewal)' : ''}`;

  const html = emailShell(`
    <h2 style="margin-top:0">${needsReactivation ? 'Payment received - reactivation needed' : 'Payment received'}</h2>

    ${needsReactivation ? `
      <div style="border:1px solid #f8d6d3;background:#fcedec;border-radius:10px;padding:14px 16px;margin:0 0 18px">
        <p style="margin:0;color:#a62822;font-size:14px;font-weight:600">
          This account is still deactivated.
        </p>
        <p style="margin:6px 0 0;color:#a62822;font-size:13px;line-height:1.55">
          Paying does not switch an account back on by design - an administrator does. Until someone
          does, this customer can sign in and read their data but cannot create assessments, invite
          candidates or generate interview links.
        </p>
      </div>` : ''}

    <table style="border-collapse:collapse;width:100%;margin-bottom:6px">
      ${row('Customer', escapeHtml(user?.name || '-'))}
      ${user?.companyName ? row('Company', escapeHtml(user.companyName)) : ''}
      ${row('Email', `<a href="mailto:${escapeHtml(user?.email || '')}" style="color:#1F3AE0">${escapeHtml(user?.email || '')}</a>`)}
      ${user?.mobile || user?.phone ? row('Mobile', escapeHtml(user.mobile || user.phone)) : ''}
      ${row('Plan', escapeHtml(`${invoice?.line?.planName || plan}${renewal ? ' (renewal)' : ''}`))}
      ${amount ? row('Amount', `<strong>${escapeHtml(amount)}</strong>`) : ''}
      ${invoice?.id ? row('Invoice', `<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(invoice.id)}</span>`) : ''}
      ${invoice?.payment?.paymentId ? row('Payment ref', `<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px">${escapeHtml(invoice.payment.paymentId)}</span>`) : ''}
      ${row('Account status', needsReactivation
        ? '<strong style="color:#a62822">Deactivated</strong>'
        : '<span style="color:#0e8a4f">Active</span>')}
    </table>

    ${button(customerPanelUrl(user?.email || ''), needsReactivation ? 'Open and reactivate →' : 'Open in admin panel →')}

    <p style="color:#6b7280;font-size:13px;margin-top:16px">
      The customer has been emailed their invoice with the PDF attached.
    </p>
  `);

  const result = await sendEmail({ to: env.adminNotifyEmail, subject, html });
  if (!result.sent) {
    console.error(`[notify] payment alert to ${env.adminNotifyEmail} not sent: ${result.reason}`);
  }
  return result;
}
