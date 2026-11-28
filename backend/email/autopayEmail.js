// What a customer on Razorpay autopay is told when the mandate stops.
//
// Both messages have to say the same two things plainly: the plan keeps working
// until the end of the period already paid for, and on that date the account
// becomes read-only unless they pay again. A customer who cancels autopay on
// day 20 of 30 has bought ten more days, not lost them.

import { emailShell, button } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { env, primaryFrontendUrl } from '../config/env.js';
import { PLANS } from '../domain/billing/plans.js';

const site = () => primaryFrontendUrl.replace(/\/$/, '');

function longDate(value) {
  if (!value) return 'the end of your current billing period';
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

const planName = (plan) => PLANS[plan]?.name || plan || 'paid';

/** Autopay switched off - by the customer, from the dashboard or their bank/UPI app. */
export function autopayCancelledEmail(user, { plan, accessUntil }) {
  const until = longDate(accessUntil);
  return {
    subject: `Autopay cancelled - your ${planName(plan)} plan runs until ${until}`,
    html: emailShell(`
      <h2 style="margin-top:0">Autopay has been cancelled</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>Automatic monthly payments for your <strong>${escapeHtml(planName(plan))}</strong> plan have been
         cancelled. Nothing more will be charged.</p>
      <p><strong>Your plan keeps working until ${escapeHtml(until)}</strong> - the period you have already paid for.</p>
      <p>After that date, if no payment has been made, the account becomes <strong>read-only</strong>: you can
         still sign in, read and download everything, but creating assessments, inviting candidates and
         generating interview links and offers stop until an administrator reactivates it.</p>
      ${button(`${site()}/pricing`, 'Turn autopay back on →')}
      <p style="color:#6b7280;font-size:13px">Did not cancel this yourself? Write to
         <a href="mailto:${env.supportEmail}" style="color:#1F3AE0">${env.supportEmail}</a>.</p>
    `),
  };
}

/** Razorpay gave up retrying the debit. */
export function autopayFailedEmail(user, { plan, accessUntil }) {
  const until = longDate(accessUntil);
  return {
    subject: `Autopay payment failed - action needed for your ${planName(plan)} plan`,
    html: emailShell(`
      <h2 style="margin-top:0">We could not collect your payment</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>The automatic payment for your <strong>${escapeHtml(planName(plan))}</strong> plan failed, and the
         bank or card declined every retry, so autopay has stopped.</p>
      <p>Your plan is paid up until <strong>${escapeHtml(until)}</strong>. Pay before then to keep everything
         running - after that the account becomes read-only until an administrator reactivates it.</p>
      ${button(`${site()}/pricing`, 'Pay now →')}
      <p style="color:#6b7280;font-size:13px">Your billing history is on your
         <a href="${site()}/recruiter/billing" style="color:#1F3AE0">billing page</a>.</p>
    `),
  };
}
