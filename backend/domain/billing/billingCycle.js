// Account access, expressed in the shapes the rest of the app already reads.
//
// This module used to run a monthly subscription clock with card autopay and
// a grace window that switched accounts off. AI4RECRUIT is now sold directly
// as a licence (see domain/licence/licence.js), so everything here is derived
// from the licence. The export names and return shapes are kept so login, the
// admin panel and the support assistant keep working unchanged.
//
// Two rules replaced the old ones:
//   · Nothing locks a customer out any more. An account whose licence has
//     expired, been paused, or whose trial has ended is READ-ONLY: it can sign
//     in and read everything, and cannot create anything new.
//   · Only an operator changes a licence; there is no self-service payment.

import { licenceState, readOnlyMessage, TRIAL_HOURS } from '../licence/licence.js';

export const ACCOUNT_ACTIVE = 'active';
export const ACCOUNT_INACTIVE = 'inactive';

/** Why an account is read-only. Shown to the operator. */
export const DEACTIVATION_REASONS = {
  LICENCE_EXPIRED: 'expired',
  LICENCE_SUSPENDED: 'suspended',
  TRIAL_ENDED: 'trial-ended',
  NO_TRIAL: 'no-trial',
};

/**
 * The licence, in the subscription shape older callers read: an expiry date,
 * days remaining, expired or not.
 */
export function subscriptionState(user, now = new Date()) {
  const state = licenceState(user, now);
  return {
    plan: state.kind,
    planName: state.kind === 'licensed' ? 'Licence' : state.kind === 'trial' ? 'Trial' : 'Account',
    paid: state.kind === 'licensed',
    expiresAt: state.endsAt,
    graceEndsAt: null,
    daysRemaining: state.daysRemaining,
    daysOverdue: state.expired && state.daysRemaining !== null ? Math.max(0, -state.daysRemaining) : 0,
    expired: state.expired,
    inGrace: false,
    overdue: false,
    shouldSuspend: false,
  };
}

/**
 * Whether this account may create things right now, and why not.
 *
 * `active: false` means read-only, never locked out - login and every read
 * still work.
 */
export function accountState(user, now = new Date()) {
  const state = licenceState(user, now);
  const subscription = subscriptionState(user, now);

  if (!state.active) {
    return {
      active: false,
      status: ACCOUNT_INACTIVE,
      reason: state.reason,
      deactivatedAt: state.endsAt,
      deactivatedBy: state.reason === 'suspended' ? (state.licence?.updatedBy || 'admin') : 'system',
      note: state.licence?.notes || null,
      message: readOnlyMessage(state),
      subscription,
      licence: state,
      derived: false,
    };
  }

  return {
    active: true,
    status: ACCOUNT_ACTIVE,
    reason: null,
    deactivatedAt: null,
    deactivatedBy: null,
    note: null,
    message: null,
    subscription,
    licence: state,
    derived: false,
  };
}

/** Convenience wrapper for call sites that only need the yes/no. */
export function isAccountActive(user, now = new Date()) {
  return accountState(user, now).active;
}

/** The public shape, for the dashboard, settings and the support assistant. */
export function subscriptionSnapshot(user, now = new Date()) {
  const state = accountState(user, now);
  const l = state.licence;
  return {
    accountStatus: state.status,
    accountActive: state.active,
    readOnly: !state.active,
    statusReason: state.reason,
    statusMessage: state.message,
    statusChangedAt: state.deactivatedAt,
    statusChangedBy: state.deactivatedBy,
    licenceKind: l.kind,
    renewsAt: l.endsAt,
    startsAt: l.startsAt,
    graceEndsAt: null,
    daysRemaining: l.daysRemaining,
    hoursRemaining: l.hoursRemaining,
    daysOverdue: state.subscription.daysOverdue,
    expired: l.expired,
    inGrace: false,
    trialHours: TRIAL_HOURS,
    pendingPlan: null,
    pendingPlanAt: null,
    autopay: null,
  };
}
