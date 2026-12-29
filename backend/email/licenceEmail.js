// What a customer is told about their licence, and when.
//
// AI4RECRUIT is sold directly, so every one of these ends in a person, not a
// checkout: the reply goes to us and renewal is arranged outside the app. The
// emails say when the licence runs from and to, and who to talk to - nothing
// about prices or payments, which the app does not keep.
//
// The thing every "it has ended" message has to get across is that nothing was
// deleted. A licence or trial that runs out leaves the account readable; what
// stops is creating new things.

import { emailShell, button } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { env, primaryFrontendUrl } from '../config/env.js';
import { TRIAL_HOURS } from '../domain/licence/licence.js';

const LICENCE_URL = `${primaryFrontendUrl.replace(/\/$/, '')}/recruiter/billing`;

function firstName(user) {
  return escapeHtml(String(user?.contactPerson || user?.name || '').split(' ')[0] || 'there');
}

function longDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

function salesMailto(subject) {
  return `mailto:${env.supportEmail}?subject=${encodeURIComponent(subject)}`;
}

/** Who to talk to about renewing. */
function renewBlock() {
  return `<p style="margin:0;font-size:13px;color:#6b7280">Reply to this email or write to
    <a href="mailto:${escapeHtml(env.supportEmail)}" style="color:#1F3AE0">${escapeHtml(env.supportEmail)}</a>
    and we will arrange the renewal.</p>`;
}

/**
 * The renewal reminder for a milestone. `due` is what dueLicenceReminder()
 * returned: the day bucket and the state it was computed from.
 */
export function licenceReminderEmail(user, due) {
  const name = firstName(user);
  const when = longDate(due.state.endsAt);
  const company = escapeHtml(user?.companyName || 'your company');

  if (due.days === 0) {
    return {
      subject: 'Your AI4RECRUIT licence has expired',
      html: emailShell(`
        <h2 style="margin-top:0">Your licence has expired</h2>
        <p>Hi ${name},</p>
        <p>The AI4RECRUIT licence for ${company} ended on <strong>${escapeHtml(when)}</strong>.
           <strong>Nothing has been deleted.</strong> Every assessment, result and report is still in the
           account, and your team can still sign in and download any of it.</p>
        <p>What has paused is creating new assessments, sending invitations and scheduling interviews.
           Renewing switches all of it back on straight away.</p>
        ${renewBlock()}
        ${button(salesMailto('AI4RECRUIT licence renewal'), 'Renew the licence')}
      `),
    };
  }

  const lead = due.days === 1 ? 'tomorrow' : `in ${due.days} days`;
  return {
    subject: due.days === 1
      ? 'Your AI4RECRUIT licence ends tomorrow'
      : `Your AI4RECRUIT licence ends in ${due.days} days`,
    html: emailShell(`
      <h2 style="margin-top:0">Licence renewal due ${escapeHtml(when)}</h2>
      <p>Hi ${name},</p>
      <p>The AI4RECRUIT licence for ${company} ends ${lead}, on <strong>${escapeHtml(when)}</strong>.
         Renewing keeps everything exactly as it is: your assessments, candidates, reports and any custom
         domain all carry on without a break.</p>
      ${renewBlock()}
      ${button(salesMailto('AI4RECRUIT licence renewal'), 'Talk to us about renewal')}
      <p style="color:#6b7280;font-size:13px;margin-top:16px">
        Your licence dates are on your <a href="${LICENCE_URL}" style="color:#1F3AE0">licence page</a>.
        If the licence lapses, the account becomes read-only - nothing is removed.
      </p>
    `),
  };
}

/** The reminder an operator sends by hand from the admin panel. */
export function licenceNoticeEmail(user, state, { message = '' } = {}) {
  const name = firstName(user);
  const when = longDate(state.endsAt);
  const company = escapeHtml(user?.companyName || 'your company');
  const ended = state.expired;
  const extra = String(message || '').trim();

  return {
    subject: ended
      ? 'Renew your AI4RECRUIT licence'
      : `Your AI4RECRUIT licence renewal - due ${when}`,
    html: emailShell(`
      <h2 style="margin-top:0">${ended ? 'Your licence is due for renewal' : 'Licence renewal notice'}</h2>
      <p>Hi ${name},</p>
      <p>${ended
        ? `The AI4RECRUIT licence for ${company} ended on <strong>${escapeHtml(when)}</strong>. The account is read-only until it is renewed; nothing has been deleted.`
        : `The AI4RECRUIT licence for ${company} runs until <strong>${escapeHtml(when)}</strong>. This is a note to arrange the renewal in good time.`}</p>
      ${extra ? `<p style="white-space:pre-line">${escapeHtml(extra)}</p>` : ''}
      ${renewBlock()}
      ${button(salesMailto('AI4RECRUIT licence renewal'), 'Reply about renewal')}
    `),
  };
}

/** Sent when an operator sets or extends a licence. */
export function licenceActivatedEmail(user, state) {
  const name = firstName(user);
  return {
    subject: 'Your AI4RECRUIT licence is active',
    html: emailShell(`
      <h2 style="margin-top:0">Your licence is active</h2>
      <p>Hi ${name},</p>
      <p>The AI4RECRUIT licence for ${escapeHtml(user?.companyName || 'your company')} is active from
         <strong>${escapeHtml(longDate(state.startsAt))}</strong> to <strong>${escapeHtml(longDate(state.endsAt))}</strong>.
         Everything is switched on: assessments, invitations, interviews, reports and offers.</p>
      ${button(`${primaryFrontendUrl.replace(/\/$/, '')}/recruiter`, 'Open AI4RECRUIT')}
      <p style="color:#6b7280;font-size:13px;margin-top:16px">
        We will email you ahead of the renewal date. Licence details are on your
        <a href="${LICENCE_URL}" style="color:#1F3AE0">licence page</a>.
      </p>
    `),
  };
}

/** The trial reminders: one with a day left, one when it ends. */
export function trialReminderEmail(user, due) {
  const name = firstName(user);
  const roles = due.state.roleLimit;

  if (due.hours === 0) {
    return {
      subject: 'Your AI4RECRUIT trial has ended',
      html: emailShell(`
        <h2 style="margin-top:0">Your trial has ended</h2>
        <p>Hi ${name},</p>
        <p>Your ${TRIAL_HOURS}-hour AI4RECRUIT trial has finished. <strong>Nothing has been deleted.</strong>
           Every assessment you created, every candidate result and every report is still in your account and
           still readable.</p>
        <p>What has stopped is creating new assessments and sending new invitations. A licence switches
           those back on, and you carry on from exactly where you left off. We license AI4RECRUIT per company,
           for a year at a time - reply and we will put together a quote.</p>
        ${button(salesMailto('AI4RECRUIT licence enquiry'), 'Talk to us about a licence')}
      `),
    };
  }

  return {
    subject: 'About a day left in your AI4RECRUIT trial',
    html: emailShell(`
      <h2 style="margin-top:0">About a day left in your trial</h2>
      <p>Hi ${name},</p>
      <p>Your AI4RECRUIT trial ends in roughly ${due.state.hoursRemaining} hours. If there is a round you
         wanted to try, now is the moment: build an assessment from a job description, invite a few
         candidates and see what the reports look like.</p>
      ${roles ? `<p style="color:#6b7280;font-size:14px">The trial covers up to ${roles} assessment${roles === 1 ? '' : 's'} and ${roles} job opening${roles === 1 ? '' : 's'}. A licence removes that cap.</p>` : ''}
      ${button(`${primaryFrontendUrl.replace(/\/$/, '')}/recruiter`, 'Open AI4RECRUIT')}
    `),
  };
}
