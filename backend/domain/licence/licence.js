// The licence: what lets a company use AI4RECRUIT, and for how long.
//
// AI4RECRUIT is sold directly, and the app keeps no payment or invoice
// records: how and when a customer pays is handled outside it. An operator
// sets the licence dates in the admin panel (12 months at a time) and that is
// all the app needs. Everything about access follows from three things on the
// account record:
//
//   user.licence          set by an operator - start date, end date, status
//   user.trialStartedAt   set at signup - starts the 48-hour trial
//   user.plan             legacy: accounts that paid under the old plans
//
// Rules
// -----
//   · A licensed account is fully usable from startsAt until endsAt (one year
//     by default). After endsAt it turns READ-ONLY: everything stays readable,
//     nothing new can be created, until an operator renews it.
//   · An operator can suspend a licence at any time; that is read-only too.
//   · A new signup gets a trial: every feature, for TRIAL_HOURS (48), capped at
//     5 assessments and 5 job openings. An operator can lower that number (1 to
//     5) per customer. After that the account is read-only until it is licensed.
//     A licence has no cap.
//   · Accounts that predate licences - existing paying customers and old free
//     accounts with no trial clock - are left fully usable until an operator
//     sets a licence for them. Locking out people who have done nothing wrong
//     because the commercial model changed is not acceptable.
//
// Pure: nothing here writes. The admin routes write, the sweep in
// jobs/dunning.js sends the emails.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** How long a trial runs, in hours. */
export const TRIAL_HOURS = Math.max(1, Number(process.env.TRIAL_HOURS) || 48);

/** Assessments, and as many job openings, a trial may create unless an operator sets another number. */
export const DEFAULT_TRIAL_ROLE_LIMIT = clamp(Number(process.env.TRIAL_ROLE_LIMIT) || 5, 1, 5);
export const TRIAL_ROLE_LIMIT_MIN = 1;
export const TRIAL_ROLE_LIMIT_MAX = 5;

/** Default licence term. */
export const LICENCE_TERM_MONTHS = 12;

/** Days before expiry on which the customer is emailed a renewal notice. */
export const LICENCE_REMINDER_DAYS = [30, 7, 1, 0];

/** Hours before a trial ends on which the customer is reminded. */
export const TRIAL_REMINDER_HOURS = [24, 0];

export const LICENCE_STATUSES = ['active', 'suspended'];

const LEGACY_PAID_PLANS = new Set(['growth', 'scale']);

function toTime(value) {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());

/** One licence term after `from`, calendar months rather than 365 days. */
export function termEndFrom(from = new Date(), months = LICENCE_TERM_MONTHS) {
  const d = new Date(from);
  d.setMonth(d.getMonth() + months);
  return d.toISOString();
}

/** The trial's cap for this account, always within 1..5. It applies to assessments and to jobs. */
export function trialRoleLimitOf(user) {
  const set = Number(user?.licence?.trialRoleLimit);
  return Number.isFinite(set) && set > 0
    ? clamp(Math.round(set), TRIAL_ROLE_LIMIT_MIN, TRIAL_ROLE_LIMIT_MAX)
    : DEFAULT_TRIAL_ROLE_LIMIT;
}

/** The stored licence block, normalised. Null when none has been set. */
export function licenceOf(user) {
  const l = user?.licence;
  if (!l || !l.endsAt) return null;
  return {
    status: LICENCE_STATUSES.includes(l.status) ? l.status : 'active',
    startsAt: l.startsAt || null,
    endsAt: l.endsAt,
    trialRoleLimit: trialRoleLimitOf(user),
    notes: l.notes || null,
    updatedAt: l.updatedAt || null,
    updatedBy: l.updatedBy || null,
  };
}

/**
 * Where an account stands.
 *
 * `kind` is one of:
 *   licensed   an operator-set licence (active, expired or suspended)
 *   trial      the signup trial (running or ended)
 *   no-trial   signed up but refused a trial (already had one)
 *   legacy     predates licences; fully usable until an operator decides
 *
 * `active` is the single yes/no the rest of the app needs: may this account
 * create things right now. An inactive account is read-only, never locked out.
 */
export function licenceState(user, now = new Date()) {
  const nowMs = toTime(now) ?? Date.now();
  const licence = licenceOf(user);

  if (licence) {
    const startsMs = toTime(licence.startsAt);
    const endsMs = toTime(licence.endsAt);
    const suspended = licence.status === 'suspended';
    const expired = endsMs !== null && nowMs >= endsMs;
    const daysRemaining = endsMs === null ? null : Math.ceil((endsMs - nowMs) / DAY_MS);

    return {
      kind: 'licensed',
      active: !suspended && !expired,
      suspended,
      expired,
      reason: suspended ? 'suspended' : expired ? 'expired' : null,
      startsAt: iso(startsMs),
      endsAt: iso(endsMs),
      daysRemaining,
      hoursRemaining: endsMs === null ? null : Math.max(0, Math.ceil((endsMs - nowMs) / HOUR_MS)),
      roleLimit: null,
      licence,
    };
  }

  if (user?.trialStartedAt && user?.trialGranted === false) {
    return {
      kind: 'no-trial', active: false, suspended: false, expired: true, reason: 'no-trial',
      startsAt: user.trialStartedAt, endsAt: user.trialStartedAt, daysRemaining: 0, hoursRemaining: 0,
      roleLimit: 0, licence: null,
      // Made by the super admin for a client domain: no trial was ever asked for.
      createdByAdmin: !!user.createdBy,
    };
  }

  // Paid under the old monthly plans: keep them whole until a licence is set.
  if (LEGACY_PAID_PLANS.has(user?.plan) || !user?.trialStartedAt) {
    return {
      kind: 'legacy', active: true, suspended: false, expired: false, reason: null,
      startsAt: null, endsAt: null, daysRemaining: null, hoursRemaining: null,
      roleLimit: null, licence: null,
    };
  }

  const startedMs = toTime(user.trialStartedAt) ?? nowMs;
  const endsMs = startedMs + TRIAL_HOURS * HOUR_MS;
  const expired = nowMs >= endsMs;

  return {
    kind: 'trial',
    active: !expired,
    suspended: false,
    expired,
    reason: expired ? 'trial-ended' : null,
    startsAt: iso(startedMs),
    endsAt: iso(endsMs),
    daysRemaining: Math.ceil((endsMs - nowMs) / DAY_MS),
    hoursRemaining: Math.max(0, Math.ceil((endsMs - nowMs) / HOUR_MS)),
    roleLimit: trialRoleLimitOf(user),
    licence: null,
  };
}

/** What to tell a customer whose account is read-only. */
export function readOnlyMessage(state) {
  switch (state?.reason) {
    case 'suspended':
      return 'Your licence has been paused by an administrator. Everything is still here and readable; '
        + 'contact us to have it resumed.';
    case 'expired':
      return 'Your licence has expired, so this account is read-only. Everything is still here; '
        + 'contact us to renew it.';
    case 'trial-ended':
      return `Your ${TRIAL_HOURS}-hour trial has ended, so this account is read-only. Everything you created is `
        + 'still here; contact us to license it.';
    case 'no-trial':
      if (state.createdByAdmin) {
        return 'This account has no licence yet, so it is read-only. Contact us to have it activated.';
      }
      return 'A trial has already been used from this email, device or network, so this account needs a '
        + 'licence before it can create anything. Contact us to get started.';
    default:
      return null;
  }
}

/** The refusal body for a write attempted while read-only. */
export function readOnlyError(state, supportEmail) {
  return {
    status: 403,
    error: readOnlyMessage(state) || 'This account is read-only.',
    code: 'LICENCE_INACTIVE',
    licence: publicLicence(state),
    supportEmail,
  };
}

/**
 * Assessments used and left on a trial, and the same for job openings in
 * `jobs`. Both count what was created, so deleting one does not free a place.
 */
export function trialRoles(user, state = licenceState(user)) {
  if (state.kind !== 'trial') return null;
  const count = (created) => {
    const used = Number(created) || 0;
    return { used, limit: state.roleLimit, remaining: Math.max(0, state.roleLimit - used) };
  };
  return { ...count(user?.usage?.freeAssessmentsUsed), jobs: count(user?.usage?.freeOpeningsUsed) };
}

/** The shape the customer's app reads. */
export function publicLicence(state, user = null) {
  return {
    kind: state.kind,
    active: state.active,
    readOnly: !state.active,
    reason: state.reason,
    message: readOnlyMessage(state),
    startsAt: state.startsAt,
    endsAt: state.endsAt,
    daysRemaining: state.daysRemaining,
    hoursRemaining: state.hoursRemaining,
    trialHours: TRIAL_HOURS,
    roles: user ? trialRoles(user, state) : null,
  };
}

/** Which renewal reminder (days before expiry) is due, if any. */
export function dueLicenceReminder(user, now = new Date()) {
  const state = licenceState(user, now);
  if (state.kind !== 'licensed' || state.suspended || state.daysRemaining === null) return null;
  // Reminders belong to one licence term; a renewal starts a fresh list.
  const sent = user?.licence?.remindersSentFor === state.endsAt
    ? (Array.isArray(user?.licence?.remindersSent) ? user.licence.remindersSent : [])
    : [];
  for (const days of [...LICENCE_REMINDER_DAYS].sort((a, b) => a - b)) {
    if (state.daysRemaining <= days && !sent.includes(days)) {
      // A licence that ended long ago only gets the "expired" notice once.
      if (days > 0 && state.expired) continue;
      return { days, state };
    }
  }
  return null;
}

/** Which trial reminder (hours before the end) is due, if any. */
export function dueTrialReminder(user, now = new Date()) {
  const state = licenceState(user, now);
  if (state.kind !== 'trial') return null;
  const sent = Array.isArray(user?.trialRemindersSent) ? user.trialRemindersSent : [];
  for (const hours of [...TRIAL_REMINDER_HOURS].sort((a, b) => a - b)) {
    const key = `h${hours}`;
    if (state.hoursRemaining <= hours && !sent.includes(key)) return { hours, key, state };
  }
  return null;
}

/**
 * Validate an operator's licence edit. Returns { licence } or { error }.
 * Dates default to a one-year term starting today.
 */
export function readLicenceInput(body = {}, current = null, now = new Date()) {
  const startsAt = body.startsAt ? new Date(body.startsAt) : (current?.startsAt ? new Date(current.startsAt) : now);
  if (!Number.isFinite(startsAt.getTime())) return { error: 'Start date is not a valid date.' };

  const endsAt = body.endsAt ? new Date(body.endsAt) : new Date(termEndFrom(startsAt));
  if (!Number.isFinite(endsAt.getTime())) return { error: 'End date is not a valid date.' };
  if (endsAt.getTime() <= startsAt.getTime()) return { error: 'The licence must end after it starts.' };

  const status = body.status || current?.status || 'active';
  if (!LICENCE_STATUSES.includes(status)) return { error: 'Status must be active or suspended.' };

  let trialRoleLimit = current?.trialRoleLimit ?? DEFAULT_TRIAL_ROLE_LIMIT;
  if (body.trialRoleLimit !== undefined && body.trialRoleLimit !== null && body.trialRoleLimit !== '') {
    const n = Number(body.trialRoleLimit);
    if (!Number.isInteger(n) || n < TRIAL_ROLE_LIMIT_MIN || n > TRIAL_ROLE_LIMIT_MAX) {
      return { error: `Trial limit must be a whole number from ${TRIAL_ROLE_LIMIT_MIN} to ${TRIAL_ROLE_LIMIT_MAX}.` };
    }
    trialRoleLimit = n;
  }

  const notes = body.notes !== undefined ? String(body.notes || '').slice(0, 2000) : (current?.notes || null);

  return {
    licence: {
      status,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      trialRoleLimit,
      notes: notes || null,
    },
  };
}
