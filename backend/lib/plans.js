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
    // Lifetime cap on assessments created *while on the free plan*. This is a
    // consumed-quota counter, not a live count: deleting an assessment does not
    // hand the slot back, and assessments created on a paid plan never spend it.
    assessmentQuota: 3,
    // Rolling per-calendar-month cap on candidate invitations.
    candidatesPerMonth: 10,
    features: ['mcq', 'proctoring', 'email-invite'],
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    amount: 4_999_00,        // ₹4,999.00
    currency: 'INR',
    assessmentQuota: Infinity,
    candidatesPerMonth: 50,
    features: ['mcq', 'proctoring', 'email-invite', 'pipeline', 'pdf-report', 'expiry',
               'bulk-invite', 'timed-window', 'answer-key', 'bulk-report'],
  },
  scale: {
    id: 'scale',
    name: 'Enterprise',
    amount: 14_999_00,       // ₹14,999.00
    currency: 'INR',
    assessmentQuota: Infinity,
    candidatesPerMonth: 500,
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

/** "2026-08" - the bucket candidate-invite usage is counted against. */
export function currentPeriod(now = new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Normalises the usage block on a user document. Older records predate these
 * fields, and a missing counter must read as zero rather than NaN.
 */
export function readUsage(user, now = new Date()) {
  const period = currentPeriod(now);
  const raw = user?.usage || {};
  return {
    // Assessments created while on the free plan, for this account's lifetime.
    freeAssessmentsUsed: Number(raw.freeAssessmentsUsed) || 0,
    // Assessments created on any plan - reporting only, never gates anything.
    assessmentsCreated: Number(raw.assessmentsCreated) || 0,
    candidatePeriod: period,
    // A counter from a previous month is stale and reads as zero.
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
  const limit = plan.candidatesPerMonth;

  if (limit === Infinity) {
    return { allowed: true, unlimited: true, used: usage.candidatesThisMonth, limit: null, remaining: null };
  }

  const remaining = Math.max(0, limit - usage.candidatesThisMonth);
  return {
    allowed: remaining > 0,
    unlimited: false,
    used: usage.candidatesThisMonth,
    limit,
    remaining,
    period: usage.candidatePeriod,
  };
}

/**
 * Is a move from `user`'s current plan to `target` permitted, and when?
 *
 * Three rules, and the middle one is the reason this is not just a field
 * write:
 *
 *   free → paid        immediately. Nothing is in flight, they are paying for
 *                      what they are about to use.
 *
 *   paid → other paid  at the end of the current period, never mid-month.
 *                      Both plans carry a MONTHLY candidate allowance, and
 *                      swapping mid-cycle has no honest answer for the
 *                      allowance already spent: move Growth→Enterprise on day
 *                      20 having sent 45 of 50 invitations and either the
 *                      customer gets a second full allowance for the same
 *                      month, or Enterprise→Growth strands them over a limit
 *                      they were never warned about. Waiting for the boundary
 *                      makes the question disappear.
 *
 *   paid → free        immediately, provided the free plan still has
 *                      assessments left. Free's three are a LIFETIME
 *                      allowance, not monthly, so there is no mid-cycle
 *                      arithmetic to get wrong - but there is also nothing to
 *                      return to once all three are spent.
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

  // ── Leaving a paid plan for the free one ──
  if (target === 'free') {
    const allowance = assessmentAllowance({ ...user, plan: 'free' }, now);
    if (allowance.remaining > 0) {
      return { allowed: true, timing: 'immediate', remaining: allowance.remaining };
    }
    return {
      allowed: false,
      timing: 'immediate',
      remaining: 0,
      reason:
        `You have used all ${PLANS.free.assessmentQuota} assessments included with the free plan, `
        + `so there is no free allowance to return to. Stay on ${PLANS[current].name} to keep `
        + 'creating assessments.',
    };
  }

  // ── Joining a paid plan from free ──
  if (current === 'free') {
    return { allowed: true, timing: 'immediate' };
  }

  // ── Swapping one paid plan for another ──
  return { allowed: true, timing: 'next-cycle' };
}
