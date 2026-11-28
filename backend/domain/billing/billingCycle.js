// The subscription clock, and what it means for an account.
//
// Plans are sold monthly but nothing in the original billing code ever expired
// one: an account upgraded once stayed on Growth for good. This module adds the
// missing half - when the paid period ends, how long the grace window runs, and
// at what point the account stops being able to sign in.
//
// It is pure: nothing here writes. jobs/dunning.js and the admin routes do the
// writing, so the same rules can be evaluated on a read path (login) and on a
// sweep without the two drifting apart.

import { env } from '../../config/env.js';
import { planOf } from './plans.js';

export const ACCOUNT_ACTIVE = 'active';
export const ACCOUNT_INACTIVE = 'inactive';

/** Why an account is switched off. Stored on the record, shown to the operator. */
export const DEACTIVATION_REASONS = {
  PAYMENT_OVERDUE: 'payment_overdue',
  ADMIN: 'admin',
};

const DAY_MS = 86_400_000;

function toTime(value) {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

const iso = (ms) => new Date(ms).toISOString();

/**
 * Razorpay autopay (a Subscription with a mandate) states we store on
 * `user.autopay.status`. Only `active` and `pending` mean money is still
 * expected to arrive by itself: `pending` is Razorpay retrying a failed debit.
 * `halted` (retries exhausted), `cancelled` and `completed` mean it will not,
 * so the account then runs out at the end of the period it has paid for.
 */
export const AUTOPAY_LIVE = new Set(['active', 'authenticated', 'pending']);

export function autopayLive(user) {
  return AUTOPAY_LIVE.has(user?.autopay?.status);
}

/** One billing cycle after `from` - the date the next payment is due. */
export function cycleEndFrom(from = new Date(), cycleDays = env.planCycleDays) {
  const start = toTime(from) ?? Date.now();
  return iso(start + Math.max(1, cycleDays) * DAY_MS);
}

/**
 * Where this account sits in its billing cycle.
 *
 * A free account has no cycle, so it is never overdue and never suspended for
 * non-payment - the free tier's own quota is what limits it.
 *
 * A paid account records planExpiresAt when it pays. Records created before
 * that field existed fall back to one cycle from planActivatedAt; if even that
 * is missing the account is treated as not expiring, because inventing a due
 * date for an existing paying customer would lock them out of something they
 * have already paid for.
 */
export function subscriptionState(user, now = new Date()) {
  const plan = planOf(user);
  const nowMs = toTime(now) ?? Date.now();
  const paid = plan.id !== 'free';

  const base = {
    plan: plan.id,
    planName: plan.name,
    paid,
    expiresAt: null,
    graceEndsAt: null,
    daysRemaining: null,
    daysOverdue: 0,
    expired: false,
    inGrace: false,
    overdue: false,
    shouldSuspend: false,
  };

  if (!paid) return base;

  const explicit = toTime(user?.planExpiresAt);
  const derived = toTime(user?.planActivatedAt);
  const expiresMs = explicit ?? (derived === null ? null : derived + Math.max(1, env.planCycleDays) * DAY_MS);

  if (expiresMs === null) return base;

  // A live autopay mandate earns a few extra days: the charge happens at the
  // boundary, may be retried, and its webhook can arrive late. A cancelled one
  // does not - the customer keeps exactly the period they paid for.
  const autopayDays = autopayLive(user) ? env.autopayGraceDays : 0;
  const graceMs = expiresMs + (Math.max(0, env.planGraceDays) + autopayDays) * DAY_MS;
  const expired = nowMs >= expiresMs;
  const overdue = nowMs >= graceMs;

  return {
    ...base,
    expiresAt: iso(expiresMs),
    graceEndsAt: iso(graceMs),
    // Whole days left before the renewal is due; negative once it has passed.
    daysRemaining: Math.ceil((expiresMs - nowMs) / DAY_MS),
    daysOverdue: expired ? Math.floor((nowMs - expiresMs) / DAY_MS) : 0,
    expired,
    inGrace: expired && !overdue,
    overdue,
    // The grace window has run out, so the sweep should switch this account off.
    shouldSuspend: overdue && env.autoSuspendOnOverdue,
  };
}

/**
 * Whether this account may sign in, and why not when it may not.
 *
 * Two independent things can switch an account off:
 *
 *   1. An operator did it, deliberately, from the admin panel. That flag is
 *      stored, and only an operator can clear it.
 *   2. The subscription lapsed and the grace window ran out. This is evaluated
 *      live as well as being written by the sweep, so an account whose grace
 *      expires between two sweeps is refused at the door rather than staying
 *      open until the next run.
 *
 * Reactivation is an admin action either way. The customer cannot pay their way
 * back in on their own - which is the rule the product asked for, and also what
 * stops a renewal from silently reopening an account an operator closed.
 */
export function accountState(user, now = new Date()) {
  const subscription = subscriptionState(user, now);
  const storedStatus = user?.accountStatus === ACCOUNT_INACTIVE ? ACCOUNT_INACTIVE : ACCOUNT_ACTIVE;

  if (storedStatus === ACCOUNT_INACTIVE) {
    const reason = user?.statusReason || DEACTIVATION_REASONS.ADMIN;
    return {
      active: false,
      status: ACCOUNT_INACTIVE,
      reason,
      deactivatedAt: user?.statusChangedAt || null,
      deactivatedBy: user?.statusChangedBy || null,
      note: user?.statusNote || null,
      message: messageFor(reason),
      subscription,
      // Distinguishes "switched off and stored" from "about to be switched off".
      derived: false,
    };
  }

  if (subscription.shouldSuspend) {
    return {
      active: false,
      status: ACCOUNT_INACTIVE,
      reason: DEACTIVATION_REASONS.PAYMENT_OVERDUE,
      deactivatedAt: subscription.graceEndsAt,
      deactivatedBy: 'system',
      note: null,
      message: messageFor(DEACTIVATION_REASONS.PAYMENT_OVERDUE),
      subscription,
      // Not yet written to the record - the next sweep will persist it.
      derived: true,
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
    derived: false,
  };
}

/** Convenience wrapper for call sites that only need the yes/no. */
export function isAccountActive(user, now = new Date()) {
  return accountState(user, now).active;
}

function messageFor(reason) {
  if (reason === DEACTIVATION_REASONS.PAYMENT_OVERDUE) {
    return 'Your subscription payment is overdue, so this account has been deactivated. '
      + 'Settle the outstanding invoice and ask support to have an administrator reactivate it.';
  }
  return 'This account has been deactivated by an administrator. Contact support to have it reactivated.';
}

/**
 * Should a renewal reminder go out, and for which milestone?
 *
 * Returns the configured day bucket (7, 3, 1 ...) the account has just crossed,
 * or null. The caller records which buckets it has already sent, so a sweep
 * running hourly does not email the same customer twenty-four times.
 */
export function dueReminder(user, now = new Date()) {
  const subscription = subscriptionState(user, now);
  if (!subscription.paid || !subscription.expiresAt || subscription.expired) return null;

  const sorted = [...env.dunningReminderDays].sort((a, b) => a - b);
  const hit = sorted.find(days => subscription.daysRemaining <= days);
  return hit === undefined ? null : { days: hit, subscription };
}

/** The public shape of the billing cycle, for the dashboard and the panel. */
export function subscriptionSnapshot(user, now = new Date()) {
  const state = accountState(user, now);
  return {
    accountStatus: state.status,
    accountActive: state.active,
    statusReason: state.reason,
    statusMessage: state.message,
    statusChangedAt: state.deactivatedAt,
    statusChangedBy: state.deactivatedBy,
    renewsAt: state.subscription.expiresAt,
    graceEndsAt: state.subscription.graceEndsAt,
    daysRemaining: state.subscription.daysRemaining,
    daysOverdue: state.subscription.daysOverdue,
    expired: state.subscription.expired,
    inGrace: state.subscription.inGrace,
    cycleDays: env.planCycleDays,
    graceDays: env.planGraceDays,
    // A downgrade the customer has asked for that has not landed yet. Exposed
    // so the billing page can say "Growth until 4 October, then Starter"
    // rather than showing a plan that is quietly about to change.
    pendingPlan: user?.pendingPlanChange?.plan || null,
    pendingPlanAt: user?.pendingPlanChange?.effectiveAt || null,
    // Razorpay autopay. `live` means the next period will be charged by
    // itself; after a cancel it is false and `accessUntil` is the last day of
    // the period already paid for.
    autopay: user?.autopay?.subscriptionId ? {
      status: user.autopay.status,
      live: autopayLive(user),
      plan: user.autopay.plan || null,
      startedAt: user.autopay.startedAt || null,
      cancelledAt: user.autopay.cancelledAt || null,
      cancelledBy: user.autopay.cancelledBy || null,
      lastChargedAt: user.autopay.lastChargedAt || null,
      failedAt: user.autopay.failedAt || null,
      nextChargeAt: autopayLive(user) ? state.subscription.expiresAt : null,
      accessUntil: state.subscription.expiresAt,
    } : null,
  };
}
