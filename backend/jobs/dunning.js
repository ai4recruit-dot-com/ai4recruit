// The licence sweep.
//
// Licences and trials end whether or not anyone is looking, and the customer
// should hear about it before it happens. Whether an account may create things
// is decided live on every request (domain/licence/licence.js); this job only
// sends the emails that go with each milestone:
//
//   licence  30, 7 and 1 days before it ends, and once when it has ended
//   trial    about a day before it ends, and once when it has ended
//
// Each milestone is recorded on the account when it is handled, so a sweep
// running every hour cannot email the same customer twice about the same
// thing. Recording a milestone also records every earlier one, so a licence
// set with five days left gets the 7-day reminder and never, afterwards, the
// 30-day one.
//
// The file keeps its old name because server.js and the deploy notes refer to
// it; there is no payment chasing left in it.

import { store } from '../data/store.js';
import { reportBackgroundError } from '../data/outage.js';
import { env } from '../config/env.js';
import { sendEmail } from '../services/mailer.js';
import {
  dueLicenceReminder, dueTrialReminder, LICENCE_REMINDER_DAYS, TRIAL_REMINDER_HOURS,
} from '../domain/licence/licence.js';
import { licenceReminderEmail, trialReminderEmail } from '../email/licenceEmail.js';

const HOUR_MS = 60 * 60 * 1000;
// An "it has ended" email is news for a day. Past that it is noise, so an
// account that ended long before this sweep first saw it is marked, not mailed.
const STALE_AFTER_MS = 24 * HOUR_MS;

async function mail(user, message, label) {
  const result = await sendEmail({ to: user.email, ...message })
    .catch(err => ({ sent: false, reason: err.message }));
  if (!result?.sent) console.error(`[licence-sweep] ${label} to ${user.email} NOT SENT: ${result?.reason}`);
  return !!result?.sent;
}

/** One pass over every account. Exported for the admin "run now" button and tests. */
export async function runDunningSweep(now = new Date()) {
  const summary = { checked: 0, licenceReminded: 0, trialReminded: 0, skipped: 0, errors: 0 };

  let users;
  try {
    users = await store.getAllUsers();
  } catch (err) {
    const unreachable = reportBackgroundError('[licence-sweep] could not read customers', err);
    return { ...summary, errors: 1, unreachable };
  }

  for (const user of users) {
    if (!user?.email) continue;
    summary.checked += 1;
    try {
      // ── Licence renewal ────────────────────────────────────────────────
      const licenceDue = dueLicenceReminder(user, now);
      if (licenceDue) {
        const stale = licenceDue.days === 0
          && now.getTime() - new Date(licenceDue.state.endsAt).getTime() > STALE_AFTER_MS;
        const sent = stale ? false : await mail(user, licenceReminderEmail(user, licenceDue), `licence reminder (${licenceDue.days}d)`);

        await store.updateUser(user.email, (u) => {
          const endsAt = licenceDue.state.endsAt;
          const previous = u.licence?.remindersSentFor === endsAt && Array.isArray(u.licence?.remindersSent)
            ? u.licence.remindersSent
            : [];
          const covered = LICENCE_REMINDER_DAYS.filter(d => d >= licenceDue.days);
          u.licence = {
            ...(u.licence || {}),
            remindersSentFor: endsAt,
            remindersSent: [...new Set([...previous, ...covered])],
          };
        });

        if (stale) summary.skipped += 1;
        else summary.licenceReminded += 1;
        console.log(`[licence-sweep] ${user.email} licence milestone ${licenceDue.days}d${stale ? ' (stale, not emailed)' : sent ? '' : ' (not emailed)'}`);
        continue;
      }

      // ── Trial ──────────────────────────────────────────────────────────
      const trialDue = dueTrialReminder(user, now);
      if (trialDue) {
        const endedAgo = now.getTime() - new Date(trialDue.state.endsAt).getTime();
        const stale = trialDue.hours === 0 && endedAgo > STALE_AFTER_MS;
        const sent = stale ? false : await mail(user, trialReminderEmail(user, trialDue), `trial reminder (${trialDue.hours}h)`);

        await store.updateUser(user.email, (u) => {
          const previous = Array.isArray(u.trialRemindersSent) ? u.trialRemindersSent : [];
          const covered = TRIAL_REMINDER_HOURS.filter(h => h >= trialDue.hours).map(h => `h${h}`);
          u.trialRemindersSent = [...new Set([...previous, ...covered])];
        });

        if (stale) summary.skipped += 1;
        else summary.trialReminded += 1;
        if (!stale) console.log(`[licence-sweep] ${user.email} trial milestone ${trialDue.hours}h${sent ? '' : ' (not emailed)'}`);
      }
    } catch (err) {
      summary.errors += 1;
      console.error(`[licence-sweep] ${user?.email || 'unknown'} failed:`, err.message);
    }
  }

  return summary;
}

/* ── Scheduling ───────────────────────────────────────────────────────── */

let running = false;
let timer = null;

async function tick() {
  // A slow pass must never overlap the next one: two at once could double-send.
  if (running) return;
  running = true;
  try {
    const summary = await runDunningSweep();
    if (summary.licenceReminded || summary.trialReminded || (summary.errors && !summary.unreachable)) {
      console.log(
        `[licence-sweep] checked ${summary.checked} · licence ${summary.licenceReminded} · `
        + `trial ${summary.trialReminded} · skipped ${summary.skipped} · errors ${summary.errors}`,
      );
    }
  } catch (err) {
    console.error('[licence-sweep] sweep failed:', err.message);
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
  const everyMs = Math.max(5, env.licenceSweepMinutes) * 60_000;
  setTimeout(tick, 60_000).unref();
  timer = setInterval(tick, everyMs);
  // Never hold the process open: a shutdown should not wait for the next sweep.
  timer.unref();
  console.log(`[boot] Licence reminder sweep every ${env.licenceSweepMinutes}min`);
  return timer;
}

export function stopDunningScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
