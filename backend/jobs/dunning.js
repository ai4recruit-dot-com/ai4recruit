// The subscription sweep.
//
// Expiry has to happen even when nobody is looking: an account whose grace
// window ran out overnight should be suspended by morning, not the next time
// its owner happens to make a request. This is the background half of the rules
// in lib/billingCycle.js - the request path evaluates them live, this persists
// them and sends the mail that goes with each transition.
//
// Deliberately boring: one pass over the customer index on a timer, with every
// send guarded by a flag on the record so a sweep running hourly cannot email
// the same customer twenty-four times about the same milestone.

import { store } from '../data/store.js';
import { env, primaryFrontendUrl } from '../config/env.js';
import { sendEmail, emailShell, button } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { PLANS } from '../domain/billing/plans.js';
import { dueTrialReminder } from '../domain/billing/trial.js';
import { trialEmail } from '../email/trialEmail.js';
import {
  subscriptionState, accountState, dueReminder, autopayLive,
  ACCOUNT_INACTIVE, DEACTIVATION_REASONS,
} from '../domain/billing/billingCycle.js';

const BILLING_URL = `${primaryFrontendUrl.replace(/\/$/, '')}/recruiter/billing`;
const PRICING_URL = `${primaryFrontendUrl.replace(/\/$/, '')}/pricing`;

/* ── Emails ───────────────────────────────────────────────────────────── */

function renewalReminderEmail(user, subscription, days) {
  const when = new Date(subscription.expiresAt).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric',
  });
  // On autopay there is nothing to do, so the message is a heads-up about the
  // debit rather than a request to pay.
  if (autopayLive(user)) {
    const amount = PLANS[subscription.plan]?.amount;
    return {
      subject: `Your ${subscription.planName} plan renews automatically on ${when}`,
      html: emailShell(`
        <h2 style="margin-top:0">Autopay renewal on ${escapeHtml(when)}</h2>
        <p>Hi ${escapeHtml(user.name || 'there')},</p>
        <p>Your <strong>${escapeHtml(subscription.planName)}</strong> plan renews by itself on
           <strong>${escapeHtml(when)}</strong>${amount ? ` - <strong>₹${(amount / 100).toLocaleString('en-IN')}</strong> will be charged through your Razorpay autopay` : ''}.
           You do not need to do anything.</p>
        <p>To stop it, cancel autopay from your billing page before that date. The plan then keeps working
           until ${escapeHtml(when)}, after which the account becomes read-only.</p>
        ${button(BILLING_URL, 'Manage autopay →')}
      `),
    };
  }
  return {
    subject: days === 1
      ? `Your ${subscription.planName} plan renews tomorrow`
      : `Your ${subscription.planName} plan renews in ${days} days`,
    html: emailShell(`
      <h2 style="margin-top:0">Renewal due ${escapeHtml(when)}</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>Your <strong>${escapeHtml(subscription.planName)}</strong> subscription runs out on
         <strong>${escapeHtml(when)}</strong>.</p>
      <p>Renewing keeps everything exactly as it is. If the payment is not made, the plan lapses and a
         ${env.planGraceDays}-day grace period begins - after that the account becomes read-only: you can
         still sign in, read everything and pay, but creating assessments, inviting candidates and
         generating interview links stop until an administrator reactivates it.</p>
      ${button(PRICING_URL, 'Renew now →')}
      <p style="color:#6b7280;font-size:13px">Past invoices are on your <a href="${BILLING_URL}" style="color:#1F3AE0">billing page</a>.</p>
    `),
  };
}

function graceStartedEmail(user, subscription) {
  const graceEnd = new Date(subscription.graceEndsAt).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric',
  });
  return {
    subject: `Your ${subscription.planName} plan has expired - renew to keep full access`,
    html: emailShell(`
      <h2 style="margin-top:0">Your plan has expired</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>We have not received the renewal for your <strong>${escapeHtml(subscription.planName)}</strong> plan,
         so it expired and your billing period has run out.</p>
      <p><strong>Everything still works right now.</strong> Renew before
         <strong>${escapeHtml(graceEnd)}</strong> and nothing changes at all.</p>
      <p>If the payment has not arrived by then, the account becomes <strong>read-only</strong>:</p>
      <ul style="color:#374151;font-size:14px;line-height:1.7;padding-left:20px;margin:8px 0 16px">
        <li>You can still sign in and open your assessments, pipelines and candidate reports</li>
        <li>You can still download reports and invoices, and still pay</li>
        <li>Creating assessments, inviting candidates and generating interview links pause</li>
      </ul>
      ${button(PRICING_URL, 'Renew now →')}
      <p style="color:#6b7280;font-size:13px">Already paid? Reply with the payment reference and we will sort it out.</p>
    `),
  };
}

/** "The change you asked for has happened." Sent when a downgrade lands. */
function planChangedEmail(user, newPlan) {
  const name = PLANS[newPlan]?.name || newPlan;
  return {
    subject: `You are now on the ${name} plan`,
    html: emailShell(`
      <h2 style="margin-top:0">Your plan has changed</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>The billing period you had paid for has ended, so the change you asked for has taken effect.
         You are now on the <strong>${escapeHtml(name)}</strong> plan.</p>
      <p><strong>Nothing has been deleted.</strong> Every assessment, candidate and report is exactly
         where you left it.</p>
      ${button(PRICING_URL, 'View plans →')}
      <p style="color:#6b7280;font-size:13px">
        Changed your mind? You can move back up at any time from your
        <a href="${BILLING_URL}" style="color:#1F3AE0">billing page</a>.
      </p>
    `),
  };
}

function suspendedEmail(user, subscription) {
  return {
    subject: 'Your account is now read-only - payment overdue',
    html: emailShell(`
      <h2 style="margin-top:0">Your account is now read-only</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>The grace period on your <strong>${escapeHtml(subscription.planName)}</strong> subscription has ended
         without a payment, so this account is now <strong>read-only</strong>.</p>
      <p><strong>Nothing has been deleted and you are not locked out.</strong> You can still sign in, open
         every assessment, pipeline and candidate report, download them, and settle the invoice.</p>
      <p>What is paused until the account is reactivated: creating an assessment, inviting a candidate,
         generating an interview link or an offer, and adding topics.</p>
      ${button(PRICING_URL, 'Pay the outstanding invoice →')}
      <p>Reactivation itself is done by an administrator - paying does not switch the account back on by
         itself. Once the payment is through, write to
         <a href="mailto:${env.supportEmail}" style="color:#1F3AE0">${env.supportEmail}</a> or use the help
         widget on our site and we will reactivate it.</p>
      <p style="color:#6b7280;font-size:13px">Reference: ${escapeHtml(user.email)}</p>
    `),
  };
}

/* ── The sweep ────────────────────────────────────────────────────────── */

/**
 * One pass over every customer.
 *
 * Returns a summary rather than logging only, so the scheduler can print a
 * single line and a future operator endpoint could show the same numbers.
 */
export async function runDunningSweep({ now = new Date() } = {}) {
  const summary = {
    checked: 0, reminded: 0, trialReminded: 0, graceNotified: 0, suspended: 0, downgraded: 0, errors: 0,
  };

  let users;
  try {
    users = await store.getAllUsers();
  } catch (err) {
    console.error('[dunning] could not read customers:', err.message);
    return { ...summary, errors: 1 };
  }

  for (const user of users) {
    summary.checked += 1;
    try {
      const subscription = subscriptionState(user, now);

      // 0. A downgrade the customer asked for, due now.
      //
      // Scheduled by POST /billing/plan/change so the period they already paid
      // for is honoured in full - "changes will be reflected in your next
      // billing cycle". This is the sweep that makes that true, and it runs
      // before the expiry checks below so an account that downgrades to free
      // is not also chased for a renewal it no longer owes.
      const pending = user.pendingPlanChange;
      if (pending?.plan && pending.effectiveAt && new Date(pending.effectiveAt) <= now) {
        await store.applyPlanChange(user.email, {
          plan: pending.plan,
          provider: null,
          reference: pending.reason || 'scheduled-downgrade',
        });
        await store.updateUser(user.email, (u) => { u.pendingPlanChange = null; });

        const mail = planChangedEmail(user, pending.plan);
        await sendEmail({ to: user.email, ...mail })
          .catch(e => console.error(`[dunning] plan-change email to ${user.email} failed:`, e.message));

        summary.downgraded += 1;
        console.log(`[dunning] ${user.email} moved to ${pending.plan} as scheduled`);
        continue;
      }

      // 0.5 A trial running down.
      //
      // Handled here rather than in a second scheduler: it is the same
      // question this sweep already asks of every account — how long is left,
      // and has this milestone been mentioned — and one job that emails
      // customers is easier to reason about than two that both might.
      //
      // Only the email is sent from here. Whether the trial has actually ended
      // is computed live on every request, so an account is refused at the
      // moment its five days are up rather than whenever this next runs.
      const trialDue = dueTrialReminder(user, now);
      if (trialDue) {
        const mail = trialEmail(user, trialDue);
        const result = await sendEmail({ to: user.email, ...mail })
          .catch(e => {
            console.error(`[dunning] trial email to ${user.email} failed:`, e.message);
            return { sent: false };
          });

        // Recorded whether or not it was delivered. A provider that is down
        // should not make this sweep retry the same customer every hour for a
        // day; the banner in the app says the same thing regardless.
        await store.updateUser(user.email, (u) => {
          u.trialRemindersSent = [...(u.trialRemindersSent || []), trialDue.days];
        });

        summary.trialReminded += 1;
        console.log(
          `[dunning] ${user.email} trial reminder at ${trialDue.days} day(s)`
          + `${result?.sent ? '' : ' (not emailed)'}`,
        );
      }

      // Free accounts and paid accounts with no due date have no clock to run.
      if (!subscription.paid || !subscription.expiresAt) continue;

      const state = accountState(user, now);
      const alreadyInactive = user.accountStatus === ACCOUNT_INACTIVE;
      const sent = user.dunning || {};

      // 1. Grace has run out - switch the account off, once.
      if (state.derived && subscription.shouldSuspend && !alreadyInactive) {
        await store.setAccountStatus(user.email, {
          status: ACCOUNT_INACTIVE,
          reason: DEACTIVATION_REASONS.PAYMENT_OVERDUE,
          by: 'system',
          note: `Grace period ended ${subscription.graceEndsAt} with no renewal payment.`,
        });
        const mail = suspendedEmail(user, subscription);
        const result = await sendEmail({ to: user.email, ...mail })
          .catch(e => ({ sent: false, reason: e.message }));
        console.log(`[dunning] suspension email to ${user.email}: ${result?.sent ? 'sent' : `NOT SENT (${result?.reason})`}`);
        await store.markDunningSent(user.email, 'suspended');
        summary.suspended += 1;
        console.log(`[dunning] suspended ${user.email} - payment overdue`);
        continue;
      }

      if (alreadyInactive) continue;

      // 2. The plan has lapsed and the grace window has started.
      // Not while autopay is still live: the debit is due or being retried,
      // and "your plan has expired" would be wrong if it lands an hour later.
      if (subscription.expired && !sent.grace && !autopayLive(user)) {
        const mail = graceStartedEmail(user, subscription);
        await sendEmail({ to: user.email, ...mail })
          .catch(e => console.error(`[dunning] grace email to ${user.email} failed:`, e.message));
        await store.markDunningSent(user.email, 'grace');
        summary.graceNotified += 1;
        continue;
      }

      // 3. Renewal is approaching. One email per configured milestone.
      const reminder = dueReminder(user, now);
      if (reminder) {
        const key = `remind_${reminder.days}`;
        if (!sent[key]) {
          // Autopay customers get one heads-up (the earliest milestone), not
          // three reminders to pay for something that pays itself.
          const quiet = autopayLive(user) && reminder.days !== Math.max(...env.dunningReminderDays);
          if (!quiet) {
            const mail = renewalReminderEmail(user, reminder.subscription, reminder.days);
            await sendEmail({ to: user.email, ...mail })
              .catch(e => console.error(`[dunning] reminder to ${user.email} failed:`, e.message));
            summary.reminded += 1;
          }
          await store.markDunningSent(user.email, key);
        }
      }
    } catch (err) {
      summary.errors += 1;
      console.error(`[dunning] ${user?.email || 'unknown'} failed:`, err.message);
    }
  }

  return summary;
}

/* ── Scheduling ───────────────────────────────────────────────────────── */

let running = false;
let timer = null;

async function tick() {
  // A slow pass must never overlap the next one - two sweeps at once would
  // race on the same dunning flags and could double-send.
  if (running) return;
  running = true;
  try {
    const summary = await runDunningSweep();
    if (summary.reminded || summary.graceNotified || summary.suspended || summary.errors) {
      console.log(
        `[dunning] checked ${summary.checked} · reminded ${summary.reminded} · `
        + `grace ${summary.graceNotified} · suspended ${summary.suspended} · errors ${summary.errors}`
      );
    }
  } catch (err) {
    console.error('[dunning] sweep failed:', err.message);
  } finally {
    running = false;
  }
}

/**
 * Starts the timer. Called from server.js after the HTTP server is listening,
 * with the first pass delayed a minute so boot is not competing with a full
 * scan of the customer index.
 */
export function startDunningScheduler() {
  if (timer) return timer;

  const everyMs = Math.max(5, env.dunningSweepMinutes) * 60_000;
  setTimeout(tick, 60_000).unref();
  timer = setInterval(tick, everyMs);
  // Never hold the process open: a shutdown should not wait for the next sweep.
  timer.unref();

  console.log(
    `[boot] Subscription sweep every ${env.dunningSweepMinutes}min `
    + `(cycle ${env.planCycleDays}d, grace ${env.planGraceDays}d, `
    + `auto-suspend ${env.autoSuspendOnOverdue ? 'on' : 'off'})`
  );
  return timer;
}

export function stopDunningScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
