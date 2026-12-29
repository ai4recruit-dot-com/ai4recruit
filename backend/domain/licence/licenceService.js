// The operator's licence actions, in one place.
//
// Setting a licence, renewing it for a year and sending a renewal notice are
// all done from the admin panel, and each one writes the account and may email
// the customer. Kept out of the route so the rules - when a licence is
// extended, what gets emailed - are not scattered across handlers. There is no
// payment or invoice record: payment happens outside the app.

import { env } from '../../config/env.js';
import { store, redis, norm } from '../../data/store.js';
import { runInClientDatabase, runInMainDatabase } from '../../data/tenant.js';
import { sendEmail } from '../../services/mailer.js';
import {
  licenceState, readLicenceInput, termEndFrom, publicLicence,
} from './licence.js';
import {
  licenceNoticeEmail, licenceActivatedEmail,
} from '../../email/licenceEmail.js';

export class LicenceError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** One entry of the licence's own audit trail. */
function historyEntry(action, by, detail = {}) {
  return { action, by: by || 'admin', at: new Date().toISOString(), ...detail };
}

/**
 * How many job openings each account holds now, on our site and on client
 * domains together: { email: count }. One that was copied counts once. Jobs
 * were not counted on the account before December 2026, so the panel shows
 * whichever number is higher.
 */
export async function countOpenings(emails) {
  const databases = env.clientDatabaseUrl ? [runInMainDatabase, runInClientDatabase] : [runInMainDatabase];
  const counts = await Promise.all(databases.map(run => run(
    () => Promise.all(emails.map(e => redis.smembers(`openings:${norm(e)}`))),
  ).catch((err) => {
    console.warn('[licence] job openings could not be counted:', err.message);
    return [];
  })));
  return Object.fromEntries(emails.map((e, i) => [e, new Set(counts.flatMap(c => c[i] || [])).size]));
}

/** The licence block as the admin panel reads it. `openings` comes from countOpenings(). */
export function adminLicenceView(user, { now = new Date(), openings = 0 } = {}) {
  const state = licenceState(user, now);
  const roles = publicLicence(state, user).roles;
  if (roles && openings > roles.jobs.used) {
    roles.jobs = { ...roles.jobs, used: openings, remaining: Math.max(0, roles.jobs.limit - openings) };
  }
  return {
    email: user.email,
    name: user.name || null,
    companyName: user.companyName || null,
    contactPerson: user.contactPerson || null,
    mobile: user.mobile || user.phone || null,
    createdAt: user.createdAt || null,
    kind: state.kind,
    active: state.active,
    reason: state.reason,
    startsAt: state.startsAt,
    endsAt: state.endsAt,
    daysRemaining: state.daysRemaining,
    hoursRemaining: state.hoursRemaining,
    roles,
    // Everything created so far, trial or licence.
    created: {
      assessments: Number(user.usage?.assessmentsCreated) || 0,
      jobs: Math.max(Number(user.usage?.openingsCreated) || 0, openings),
    },
    licence: state.licence,
    trialRoleLimit: user?.licence?.trialRoleLimit ?? null,
    history: Array.isArray(user?.licence?.history) ? user.licence.history.slice(-50) : [],
  };
}

/**
 * Sets or changes a licence. `body` may carry startsAt, endsAt, status,
 * trialRoleLimit and notes; anything omitted keeps its
 * current value, and a first licence defaults to one year from today.
 */
export async function setLicence(email, body, { by = 'admin', notify = false } = {}) {
  const before = await store.getUser(email);
  if (!before) throw new LicenceError('No customer with that email.', 404);

  const current = before.licence && before.licence.endsAt ? before.licence : null;
  const parsed = readLicenceInput(body, current);
  if (parsed.error) throw new LicenceError(parsed.error);

  const user = await store.updateUser(email, (u) => {
    const history = Array.isArray(u.licence?.history) ? u.licence.history : [];
    const changed = !current ? 'created'
      : (current.status !== parsed.licence.status
        ? (parsed.licence.status === 'suspended' ? 'paused' : 'resumed')
        : 'updated');
    u.licence = {
      ...(u.licence || {}),
      ...parsed.licence,
      updatedAt: new Date().toISOString(),
      updatedBy: by,
      history: [...history, historyEntry(changed, by, {
        startsAt: parsed.licence.startsAt,
        endsAt: parsed.licence.endsAt,
        status: parsed.licence.status,
      })].slice(-100),
    };
    // A licence replaces the trial; the trial reminders have nothing to say.
    u.trialRemindersSent = ['h24', 'h0'];
  });

  const state = licenceState(user);
  if (notify && state.active) {
    const mail = licenceActivatedEmail(user, state);
    sendEmail({ to: user.email, ...mail })
      .then(r => { if (!r.sent) console.error(`[licence] activation email to ${user.email} NOT SENT: ${r.reason}`); })
      .catch(err => console.error('[licence] activation email failed:', err.message));
  }
  console.log(`[licence] ${by} set licence for ${user.email}: ${state.startsAt} -> ${state.endsAt} (${user.licence.status})`);
  return user;
}

/** Only the trial's cap (assessments, and as many jobs), for an account that has no licence yet. */
export async function setTrialRoleLimit(email, limit, { by = 'admin' } = {}) {
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new LicenceError('Trial limit must be a whole number from 1 to 5.');
  const user = await store.updateUser(email, (u) => {
    const history = Array.isArray(u.licence?.history) ? u.licence.history : [];
    u.licence = {
      ...(u.licence || {}),
      trialRoleLimit: n,
      history: [...history, historyEntry('trial-limit', by, { trialRoleLimit: n })].slice(-100),
    };
  });
  if (!user) throw new LicenceError('No customer with that email.', 404);
  return user;
}

/**
 * Renews a licence for another 12 months.
 *
 * From its current end date when it is still running, so renewing early never
 * costs the customer days; from today when there is none or it has lapsed.
 * A paused licence is resumed. The app keeps no payment record - how the
 * customer paid is handled outside it.
 */
export async function renewLicence(email, { by = 'admin', notify = false, now = new Date() } = {}) {
  const before = await store.getUser(email);
  if (!before) throw new LicenceError('No customer with that email.', 404);

  const state = licenceState(before, now);
  const running = state.kind === 'licensed' && !state.expired && state.endsAt;
  const startsAt = running ? new Date(state.startsAt || now) : new Date(now);
  const endsAt = new Date(termEndFrom(running ? new Date(state.endsAt) : new Date(now)));

  const user = await store.updateUser(email, (u) => {
    const history = Array.isArray(u.licence?.history) ? u.licence.history : [];
    u.licence = {
      ...(u.licence || {}),
      status: 'active',
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      updatedAt: new Date().toISOString(),
      updatedBy: by,
      history: [...history, historyEntry('renewed', by, {
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        previousEndsAt: state.kind === 'licensed' ? state.endsAt : null,
      })].slice(-100),
    };
    u.trialRemindersSent = ['h24', 'h0'];
  });

  const after = licenceState(user);
  if (notify && after.active) {
    const mail = licenceActivatedEmail(user, after);
    sendEmail({ to: user.email, ...mail })
      .then(r => { if (!r.sent) console.error(`[licence] renewal email to ${user.email} NOT SENT: ${r.reason}`); })
      .catch(err => console.error('[licence] renewal email failed:', err.message));
  }
  console.log(`[licence] ${by} renewed ${user.email}: now ${after.startsAt} -> ${after.endsAt}`);
  return user;
}

/** A renewal notice sent by hand. */
export async function sendLicenceNotice(email, { message = '', by = 'admin' } = {}) {
  const user = await store.getUser(email);
  if (!user) throw new LicenceError('No customer with that email.', 404);
  const state = licenceState(user);
  if (state.kind !== 'licensed') throw new LicenceError('Set a licence for this customer first.');

  const mail = licenceNoticeEmail(user, state, { message });
  const result = await sendEmail({ to: user.email, ...mail }).catch(err => ({ sent: false, reason: err.message }));

  await store.updateUser(user.email, (u) => {
    const history = Array.isArray(u.licence?.history) ? u.licence.history : [];
    u.licence = {
      ...(u.licence || {}),
      lastNoticeAt: new Date().toISOString(),
      history: [...history, historyEntry('notice', by, { sent: !!result.sent, error: result.sent ? null : result.reason })].slice(-100),
    };
  });

  if (!result.sent) throw new LicenceError(`The email could not be sent: ${result.reason || 'unknown error'}`, 502);
  return { sent: true, to: user.email };
}
