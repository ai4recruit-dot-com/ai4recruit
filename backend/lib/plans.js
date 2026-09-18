// Plan catalogue and quota rules.
//
// One source of truth for what each tier allows, shared by the quota
// middleware, the billing routes and the usage endpoint. The numbers here must
// match what /pricing advertises - they were previously only marketing copy,
// so nothing actually stopped a free account creating unlimited assessments.

export const PLAN_RANK = { free: 0, growth: 1, scale: 2 };

export const PLANS = {
  free: {
    id: 'free',
    name: 'Starter',
    // Price in the smallest currency unit (paise), as Razorpay expects.
    amount: 0,
    currency: 'INR',
    // Unlimited, because the limit on Starter is time rather than volume.
    //
    // Capping both would be asking the customer to evaluate the product with
    // one hand tied: five days is already short, and a trial that runs out of
    // assessments on day two has stopped being a trial. The clock is the
    // constraint, and it is the only one.
    assessmentQuota: Infinity,
    // Starter is a trial, not a permanent tier: five days from signup.
    trialDays: 5,
    candidatesPerMonth: 10,
    features: ['mcq', 'proctoring', 'email-invite'],
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    amount: 14_999_00,       // ₹14,999.00
    currency: 'INR',
    assessmentQuota: Infinity,
    candidatesPerMonth: 500,
    features: ['mcq', 'proctoring', 'email-invite', 'pipeline', 'pdf-report', 'expiry',
               'bulk-invite', 'timed-window', 'answer-key', 'bulk-report'],
  },
  scale: {
    id: 'scale',
    name: 'Enterprise',
    amount: 29_999_00,       // ₹29,999.00
    currency: 'INR',
    assessmentQuota: Infinity,
    candidatesPerMonth: 10_000,
    features: ['mcq', 'proctoring', 'email-invite', 'pipeline', 'pdf-report', 'expiry',
               'bulk-invite', 'timed-window', 'answer-key', 'bulk-report',
               'code-challenge', 'ai-code-review', 'bias-audit', 'api-access'],
  },
};

/**
 * What to call a feature when refusing it, so the message names the thing the
 * recruiter was trying to do rather than an internal id.
 */
export const FEATURE_LABELS = {
  'bulk-invite': 'Inviting candidates from a spreadsheet',
  'timed-window': 'Scheduling an assessment window',
  'answer-key': 'The answer key',
  'bulk-report': 'Emailing reports to candidates',
  'code-challenge': 'Code challenge assessments',
  'pdf-report': 'PDF reports',
  pipeline: 'The hiring pipeline',
  expiry: 'Assessment expiry dates',
};

/** Does this account's plan include `feature`? */
export function hasFeature(user, feature) {
  return planOf(user).features.includes(feature);
}

/**
 * The plans that do include `feature`, cheapest first - used to tell someone
 * what to upgrade to instead of only what they cannot do.
 */
export function plansWithFeature(feature) {
  return Object.values(PLANS)
    .filter(p => p.features.includes(feature))
    .sort((a, b) => PLAN_RANK[a.id] - PLAN_RANK[b.id]);
}

export const PAID_PLANS = ['growth', 'scale'];

export function isPlanId(value) {
  return Object.prototype.hasOwnProperty.call(PLANS, value);
}

export function planOf(user) {
  const id = user?.plan;
  return isPlanId(id) ? PLANS[id] : PLANS.free;
}

/** "2026-08" - the monthly bucket candidate-invite usage is counted against. */
export function currentPeriod(now = new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * "2026-08-18" - the daily bucket, for plans whose allowance is per day.
 *
 * UTC rather than the recruiter's local midnight: the server has no idea where
 * they are, and an allowance that resets at an hour the customer cannot
 * predict is worse than one that resets at an hour they can look up.
 */
export function currentDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * The bucket this account's invitations are counted against.
 *
 * Starter counts by the day; the paid plans count by the month. One function,
 * so the allowance check, the reservation and the usage display cannot end up
 * looking at different buckets - which would be a limit that appears to hold
 * and does not.
 */
export function allowancePeriod(user, now = new Date()) {
  return planOf(user).candidatesPerDay ? currentDay(now) : currentPeriod(now);
}

/**
 * Normalises the usage block on a user document. Older records predate these
 * fields, and a missing counter must read as zero rather than NaN.
 */
export function readUsage(user, now = new Date()) {
  // Whichever bucket this plan counts in - a day on Starter, a month on the
  // paid plans. A stored counter from any other bucket is stale by definition
  // and reads as zero, which is what makes both resets work without a job.
  const period = allowancePeriod(user, now);
  const raw = user?.usage || {};
  return {
    // Assessments created while on the free plan, for this account's lifetime.
    freeAssessmentsUsed: Number(raw.freeAssessmentsUsed) || 0,
    // Assessments created on any plan - reporting only, never gates anything.
    assessmentsCreated: Number(raw.assessmentsCreated) || 0,
    candidatePeriod: period,
    candidatesThisMonth: raw.candidatePeriod === period ? (Number(raw.candidatesInPeriod) || 0) : 0,
  };
}

/**
 * Can this account create another assessment right now?
 *
 * Only the free tier is capped, and the cap is spent by free-plan creations
 * alone. So: create one on free (1 spent, 2 left), upgrade and create ten more
 * (still 1 spent), come back to free and two remain.
 */
export function assessmentAllowance(user, now = new Date()) {
  const plan = planOf(user);
  const usage = readUsage(user, now);
  const limit = plan.assessmentQuota;

  if (limit === Infinity) {
    return { allowed: true, unlimited: true, used: usage.freeAssessmentsUsed, limit: null, remaining: null };
  }

  const remaining = Math.max(0, limit - usage.freeAssessmentsUsed);
  return {
    allowed: remaining > 0,
    unlimited: false,
    used: usage.freeAssessmentsUsed,
    limit,
    remaining,
  };
}

/** Can this account invite another candidate in the current month? */
export function candidateAllowance(user, now = new Date()) {
  const plan = planOf(user);
  const usage = readUsage(user, now);
  // Starter is capped per day; the paid plans per month.
  const perDay = plan.candidatesPerDay;
  const limit = perDay ?? plan.candidatesPerMonth;

  if (limit === Infinity) {
    return {
      allowed: true, unlimited: true, used: usage.candidatesThisMonth,
      limit: null, remaining: null, cadence: 'month',
    };
  }

  const remaining = Math.max(0, limit - usage.candidatesThisMonth);
  return {
    allowed: remaining > 0,
    unlimited: false,
    used: usage.candidatesThisMonth,
    limit,
    remaining,
    period: usage.candidatePeriod,
    // So a message can say "today" or "this month" rather than guessing.
    cadence: perDay ? 'day' : 'month',
  };
}

/**
 * Is a move from `user`'s current plan to `target` permitted, and when?
 *
 * Three rules, and the last two both need explaining:
 *
 *   free → paid        immediately. Nothing is in flight, they are paying for
 *                      what they are about to use.
 *
 *   paid → other paid  at the end of the current period, never mid-month.
 *                      Both plans carry a MONTHLY candidate allowance, and
 *                      swapping mid-cycle has no honest answer for the
 *                      allowance already spent: move Growth→Enterprise on day
 *                      20 having sent 450 of 500 invitations and either the
 *                      customer gets a second full allowance for the same
 *                      month, or Enterprise→Growth strands them over a limit
 *                      they were never warned about. Waiting for the boundary
 *                      makes the question disappear.
 *
 *   paid → free        never. Starter is a five-day trial, not a tier to fall
 *                      back to, and a trial is a thing you have once. Allowing
 *                      the return would hand every paying customer an
 *                      unlimited supply of free weeks: cancel to Starter, take
 *                      five more days, pay for one month, repeat. The trial
 *                      would stop being a trial and become a discount for
 *                      anyone willing to click twice a month.
 *
 * `timing` is 'immediate' or 'next-cycle'; the caller decides what to do with
 * it, but the rule lives here so every caller agrees.
 */
export function planChangeCheck(user, target, now = new Date()) {
  if (!isPlanId(target)) {
    return { allowed: false, reason: 'Unknown plan.' };
  }

  const current = planOf(user).id;
  if (current === target) {
    return { allowed: false, reason: `You are already on the ${PLANS[target].name} plan.`, samePlan: true };
  }

  // ── Going back to the trial ──
  // Refused outright. See above: the trial is one-way by design, and the
  // message says so plainly rather than implying some condition would unlock
  // it, because none would.
  if (target === 'free') {
    return {
      allowed: false,
      oneWay: true,
      reason:
        `${PLANS.free.name} is a ${PLANS.free.trialDays}-day free trial, not a plan to return to - `
        + 'once you have moved to a paid plan the trial is finished. You can move between the paid '
        + 'plans at any time, or cancel and keep read-only access to everything you have created.',
    };
  }

  // ── Joining a paid plan from the trial ──
  if (current === 'free') {
    return { allowed: true, timing: 'immediate' };
  }

  // ── Swapping one paid plan for another ──
  return { allowed: true, timing: 'next-cycle' };
}
