// "You have run out" - the email nobody was sending.
//
// A plan can be exhausted two different ways, and only one of them was
// covered. jobs/dunning.js handles the clock: the month ends, the plan expires,
// the account goes read-only. This handles the other one - the allowance runs
// out mid-month, the next attempt 403s, and until now the only thing that told
// the customer was an error message on a screen they may never open again.
//
// Sent once per wall, not once per attempt. The flag lives on the same
// `dunning` block the renewal reminders use, so a paid renewal clears it and
// the next cycle can warn again.

import { env, primaryFrontendUrl } from '../config/env.js';
import { store } from '../data/store.js';
import { sendEmail, emailShell, button } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { planOf } from '../domain/billing/plans.js';

const site = primaryFrontendUrl.replace(/\/$/, '');
const PRICING_URL = `${site}/pricing`;
const BILLING_URL = `${site}/recruiter/billing`;

/** In-process guard, so a burst of blocked requests writes once, not per call. */
const inFlight = new Set();

function assessmentEmail(user, plan, allowance) {
  return {
    subject: `You have used all ${allowance.limit} assessments on the ${plan.name} plan`,
    html: emailShell(`
      <h2 style="margin-top:0">Your ${escapeHtml(plan.name)} allowance is used up</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>You have created all <strong>${allowance.limit}</strong> assessments included with the
         ${escapeHtml(plan.name)} plan, so new ones are paused on this account.</p>
      <p><strong>Nothing has been deleted.</strong> Every assessment you have already created stays open -
         candidates can still take them, and you can still review scores, download reports and run
         interviews that are already scheduled.</p>
      <p>Upgrading lifts the cap immediately: <strong>Growth</strong> and <strong>Enterprise</strong> both
         include unlimited assessments, along with a higher monthly candidate allowance.</p>
      ${button(PRICING_URL, 'See plans and upgrade →')}
      <p style="color:#6b7280;font-size:13px">
        Your usage is on your <a href="${BILLING_URL}" style="color:#1F3AE0">billing page</a>.
      </p>
    `),
  };
}

function candidateEmail(user, plan, allowance) {
  return {
    subject: `You have used all ${allowance.limit} candidate invitations this month`,
    html: emailShell(`
      <h2 style="margin-top:0">This month's invitations are used up</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>You have sent all <strong>${allowance.limit}</strong> candidate invitations included with the
         ${escapeHtml(plan.name)} plan this month, so new invitations are paused.</p>
      <p><strong>Everything already in flight is unaffected.</strong> Candidates who have been invited can
         still take their assessment, and you can still review, score and interview them.</p>
      <p>The allowance resets at the start of next month. If you need the capacity now, a higher plan
         raises the monthly limit straight away.</p>
      ${button(PRICING_URL, 'See plans →')}
      <p style="color:#6b7280;font-size:13px">
        Your usage is on your <a href="${BILLING_URL}" style="color:#1F3AE0">billing page</a>.
      </p>
    `),
  };
}

/**
 * Tells a customer their allowance has run out, at most once per wall.
 *
 * Fire-and-forget by design: this is called from the request path that is
 * already returning a 403, and a mail provider being slow must not make that
 * response slower or turn it into a 500.
 *
 * @param kind  'assessment' | 'candidate'
 */
export function notifyQuotaExhausted(user, kind, allowance) {
  if (!user?.email) return;

  // The monthly counter needs the period in the key, or a customer who hits the
  // limit in September is never told again in October.
  const flag = kind === 'candidate'
    ? `quota_candidate_${allowance?.period || 'current'}`
    : 'quota_assessment';

  if (user.dunning?.[flag]) return;          // already told
  const guard = `${user.email}:${flag}`;
  if (inFlight.has(guard)) return;
  inFlight.add(guard);

  const plan = planOf(user);
  const mail = kind === 'candidate'
    ? candidateEmail(user, plan, allowance)
    : assessmentEmail(user, plan, allowance);

  // The flag is written first. Sending twice is worse than not sending at all
  // here: the customer is already looking at the error that prompted it.
  store.markDunningSent(user.email, flag)
    .then(() => sendEmail({ to: user.email, ...mail }))
    .then((result) => {
      if (result?.sent) console.log(`[quota] ${kind} limit notice sent to ${user.email}`);
      else console.error(`[quota] ${kind} notice to ${user.email} not sent: ${result?.reason}`);
    })
    .catch(err => console.error(`[quota] ${kind} notice for ${user.email} failed:`, err.message))
    .finally(() => inFlight.delete(guard));
}

export const quotaNoticeSupportEmail = env.supportEmail;
