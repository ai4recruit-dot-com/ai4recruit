// The signup trial, in the shapes the routes already read.
//
// A new account gets every feature for TRIAL_HOURS (48), capped at a number of
// roles an operator can set between 1 and 5. When it ends the account becomes
// read-only until an operator licenses it. The rules live in
// domain/licence/licence.js; this file keeps the names the routes import.

import {
  licenceState, readOnlyError, trialRoles, TRIAL_HOURS, dueTrialReminder as dueTrialReminderFor,
} from '../licence/licence.js';
import { env } from '../../config/env.js';

/** Trial length in whole days, for any copy that still speaks in days. */
export const TRIAL_DAYS = Math.max(1, Math.round(TRIAL_HOURS / 24));
export { TRIAL_HOURS };

/** Where an account sits in its trial (legacy shape). */
export function trialState(user, now = new Date()) {
  const state = licenceState(user, now);
  if (state.kind !== 'trial' && state.kind !== 'no-trial') {
    return { applies: false, reason: state.kind, onTrial: false, expired: false, grandfathered: state.kind === 'legacy' };
  }
  return {
    applies: true,
    reason: state.kind === 'no-trial' ? 'refused' : state.expired ? 'expired' : 'active',
    onTrial: state.active,
    expired: state.expired,
    grandfathered: false,
    startedAt: state.startsAt,
    endsAt: state.endsAt,
    daysRemaining: state.active ? Math.max(1, state.daysRemaining) : 0,
    hoursRemaining: state.hoursRemaining,
  };
}

/** Is this account blocked from creating things? (Any read-only reason.) */
export function trialExhausted(user, now = new Date()) {
  return !licenceState(user, now).active;
}

/**
 * The refusal to send when the account is read-only - a trial that ended, a
 * licence that expired or was paused. Null when it may write.
 */
export function trialExpiredError(user, now = new Date()) {
  const state = licenceState(user, now);
  if (state.active) return null;
  return readOnlyError(state, env.supportEmail);
}

/** "2026-09-18" in UTC - kept for callers that bucket by day. */
export function currentDay(now = new Date()) {
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

export function dueTrialReminder(user, now = new Date()) {
  return dueTrialReminderFor(user, now);
}

/** The public shape, for the dashboard banner and the licence page. */
export function trialSnapshot(user, now = new Date()) {
  const state = licenceState(user, now);
  const isTrial = state.kind === 'trial' || state.kind === 'no-trial';
  return {
    applies: isTrial,
    onTrial: isTrial && state.active,
    expired: isTrial && state.expired,
    reason: state.kind === 'no-trial' ? 'refused' : state.reason,
    daysRemaining: isTrial ? state.daysRemaining : null,
    hoursRemaining: isTrial ? state.hoursRemaining : null,
    hoursTotal: TRIAL_HOURS,
    daysTotal: TRIAL_DAYS,
    startedAt: isTrial ? state.startsAt : null,
    endsAt: isTrial ? state.endsAt : null,
    roles: isTrial ? trialRoles(user, state) : null,
  };
}
