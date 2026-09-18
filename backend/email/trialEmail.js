// What a trial account is told, and when.
//
// Three messages across five days, and they are deliberately different from
// each other. "Two days left" is a nudge; "today is the last day" is a
// deadline; "it has ended" is a different message altogether, because by then
// the thing it describes has already happened and the reader wants to know
// what they still have rather than what they are losing.
//
// The last one matters most, and the thing it has to get across is that
// nothing was deleted. An account whose trial ends keeps every assessment,
// every result and every report, and can still read all of it — what stops is
// creating new things. A customer who believes their work is gone does not
// come back to buy a plan.

import { emailShell, button } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { primaryFrontendUrl } from '../config/env.js';
import { TRIAL_DAYS } from '../domain/billing/trial.js';

const pricingLink = () => `${primaryFrontendUrl}/pricing`;

/**
 * The reminder for a milestone.
 *
 * `due` is what dueTrialReminder() returned: the day bucket, and the trial
 * state it was computed from.
 */
export function trialEmail(user, due) {
  const name = escapeHtml(String(user?.name || '').split(' ')[0] || 'there');
  const link = pricingLink();

  if (due.days === 0) {
    return {
      subject: 'Your AI4RECRUIT trial has ended',
      html: emailShell(`
        <h2 style="margin-top:0">Your free trial has ended</h2>
        <p>Hi ${name},</p>
        <p>
          Your ${TRIAL_DAYS}-day AI4RECRUIT trial has finished. <strong>Nothing has been deleted.</strong>
          Every assessment you created, every candidate result and every report is still in your account
          and still readable — you can sign in and download any of it at any time.
        </p>
        <p>
          What has stopped is creating new assessments and sending new invitations. Choosing a plan turns
          those back on straight away, and you carry on from exactly where you left off.
        </p>
        ${button(link, 'See the plans')}
        <p style="color:#6b7280;font-size:13px;margin-top:16px">
          Not the right time? Nothing else happens — your account and its data stay put, and this is the
          last email we will send you about the trial.
        </p>
      `),
    };
  }

  if (due.days === 1) {
    return {
      subject: 'Last day of your AI4RECRUIT trial',
      html: emailShell(`
        <h2 style="margin-top:0">Today is the last day of your trial</h2>
        <p>Hi ${name},</p>
        <p>
          Your AI4RECRUIT trial ends today. After that you will still be able to sign in and read
          everything you have — the assessments, the results, the reports — but you will not be able to
          create anything new or send further invitations until you choose a plan.
        </p>
        <p>If there is a round you were about to send out, today is the day to do it.</p>
        ${button(link, 'See the plans')}
      `),
    };
  }

  return {
    subject: `${due.days} days left in your AI4RECRUIT trial`,
    html: emailShell(`
      <h2 style="margin-top:0">${due.days} days left in your trial</h2>
      <p>Hi ${name},</p>
      <p>
        You have ${due.days} more days on your AI4RECRUIT trial. If you have not yet run a real round, now
        is a good moment: build an assessment from a job description, invite a few candidates, and see
        what the reports look like.
      </p>
      <p style="color:#6b7280;font-size:14px">
        The trial includes unlimited assessments and 10 candidate invitations. A paid plan raises the
        invitation allowance to 500 a month and adds spreadsheet invitations, the answer key,
        scheduled windows and emailed reports.
      </p>
      ${button(link, 'Compare the plans')}
    `),
  };
}
