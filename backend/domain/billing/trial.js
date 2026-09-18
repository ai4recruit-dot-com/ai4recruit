// Where an account sits in its free trial.
//
// The Starter plan is a trial now, not a permanent free tier: five days, and
// five candidate invitations on each of them. After that the account keeps
// everything it has — the assessments, the results, the reports — and stops
// being able to create anything new until a plan is bought.
//
// Reading, not writing
// --------------------
// Nothing here changes a record. The state is computed from two stored fields
// every time it is asked for, so an account whose trial ends at two in the
// morning is refused at two in the morning rather than whenever a sweep next
// runs. The sweep only sends the emails.
//
// Accounts that predate this
// --------------------------
// An account with no trialStartedAt is grandfathered: it keeps the open-ended
// free plan it signed up for. Back-dating a trial onto existing customers
// would expire all of them the moment this deploys, which is not a thing to do
// to people who have done nothing wrong. New signups get a trial; old accounts
// keep what they had until someone decides otherwise.

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a Starter trial runs. */
export const TRIAL_DAYS = 5;

/** Milestones a trial account is emailed on, in days remaining. */
export const TRIAL_REMINDER_DAYS = [2, 1, 0];

const startOfUtcDay = (date) => {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

/**
 * The trial state of an account.
 *
 * `applies` is false for anyone this does not concern — a paying customer, or
 * an account from before trials existed — so callers can treat "no trial" and
 * "trial not over" the same way without asking twice.
 */
export function trialState(user, now = new Date()) {
  const plan = user?.plan || 'free';

  // A paying account has no trial to be in, whatever it did before.
  if (plan !== 'free') {
    return { applies: false, reason: 'paid', onTrial: false, expired: false, grandfathered: false };
  }

  if (!user?.trialStartedAt) {
    // Predates trials. Left alone deliberately — see the header.
    return { applies: false, reason: 'grandfathered', onTrial: false, expired: false, grandfathered: true };
  }

  // The trial was refused at signup: the account exists on the free plan but
  // was never given any days, because the same person had already had some.
  if (user.trialGranted === false) {
    return {
      applies: true,
      reason: 'refused',
      onTrial: false,
      expired: true,
      grandfathered: false,
      startedAt: user.trialStartedAt,
      endsAt: user.trialStartedAt,
      daysRemaining: 0,
      refusedOn: user.trialRefusedOn || null,
    };
  }

  const started = new Date(user.trialStartedAt);
  const ends = new Date(started.getTime() + TRIAL_DAYS * DAY_MS);
  const expired = now.getTime() >= ends.getTime();

  // Counted in whole days remaining, rounded up, so the last partial day reads
  // as "1 day left" rather than as zero while it is still usable.
  const daysRemaining = expired ? 0 : Math.ceil((ends.getTime() - now.getTime()) / DAY_MS);

  return {
    applies: true,
    reason: expired ? 'expired' : 'active',
    onTrial: !expired,
    expired,
    grandfathered: false,
    startedAt: started.toISOString(),
    endsAt: ends.toISOString(),
    daysRemaining,
    // For the banner: how far through they are.
    daysUsed: Math.min(TRIAL_DAYS, Math.floor((now.getTime() - started.getTime()) / DAY_MS)),
  };
}

/** Is this account blocked from creating things because its trial ran out? */
export function trialExhausted(user, now = new Date()) {
  const state = trialState(user, now);
  return state.applies && state.expired;
}

/** The refusal to send when it has. */
export function trialExpiredError(user, now = new Date()) {
  const state = trialState(user, now);
  if (!state.applies || !state.expired) return null;

  return {
    status: 402,
    error: state.reason === 'refused'
      ? 'This account does not have a free trial, so a plan is needed before you can create anything. '
        + 'Everything already here stays readable.'
      : `Your ${TRIAL_DAYS}-day free trial has ended. Everything you created is still here and still `
        + 'readable — choose a plan to start creating again.',
    code: 'TRIAL_ENDED',
    trial: {
      startedAt: state.startedAt || null,
      endsAt: state.endsAt || null,
      daysRemaining: 0,
      reason: state.reason,
    },
    upgradeUrl: '/pricing',
  };
}

/**
 * The UTC day a daily allowance is counted against — "2026-09-18".
 *
 * UTC rather than the recruiter's local midnight, because the allowance is
 * enforced on a server that has no idea where they are, and a limit that
 * resets at a time the customer cannot predict is worse than one that resets
 * at a time they can look up.
 */
export function currentDay(now = new Date()) {
  return startOfUtcDay(now).toISOString().slice(0, 10);
}

/**
 * Which reminder milestone an account has just reached, or null.
 *
 * The caller records what it has already sent, so a sweep running hourly does
 * not email the same person once an hour.
 */
export function dueTrialReminder(user, now = new Date()) {
  const state = trialState(user, now);
  if (!state.applies || state.reason === 'refused') return null;

  const sent = Array.isArray(user?.trialRemindersSent) ? user.trialRemindersSent : [];

  // Sorted ascending so the most urgent unsent milestone wins: an account that
  // has been quiet for a week gets "your trial has ended", not "2 days left".
  for (const days of [...TRIAL_REMINDER_DAYS].sort((a, b) => a - b)) {
    if (state.daysRemaining <= days && !sent.includes(days)) {
      return { days, state };
    }
  }

  return null;
}

/** The public shape, for the dashboard banner and the billing page. */
export function trialSnapshot(user, now = new Date()) {
  const state = trialState(user, now);
  return {
    applies: state.applies,
    onTrial: state.onTrial,
    expired: state.expired,
    reason: state.reason,
    daysRemaining: state.daysRemaining ?? null,
    daysTotal: TRIAL_DAYS,
    startedAt: state.startedAt || null,
    endsAt: state.endsAt || null,
  };
}
