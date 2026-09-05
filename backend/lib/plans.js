// Plan catalogue and quota rules.
//
// One source of truth for what each tier allows, shared by the quota
// middleware, the billing routes and the usage endpoint. The numbers here must
// match what /pricing advertises — they were previously only marketing copy,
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
    features: ['mcq', 'proctoring', 'email-invite', 'pipeline', 'pdf-report', 'expiry'],
  },
  scale: {
    id: 'scale',
    name: 'Enterprise',
    amount: 14_999_00,       // ₹14,999.00
    currency: 'INR',
    assessmentQuota: Infinity,
    candidatesPerMonth: 500,
    features: ['mcq', 'proctoring', 'email-invite', 'pipeline', 'pdf-report', 'expiry',
               'code-challenge', 'ai-code-review', 'bias-audit', 'api-access'],
  },
};

export const PAID_PLANS = ['growth', 'scale'];

export function isPlanId(value) {
  return Object.prototype.hasOwnProperty.call(PLANS, value);
}

export function planOf(user) {
  const id = user?.plan;
  return isPlanId(id) ? PLANS[id] : PLANS.free;
}

/** "2026-08" — the bucket candidate-invite usage is counted against. */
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
    // Assessments created on any plan — reporting only, never gates anything.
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
 * Is a move from `user`'s current plan to `target` permitted?
 *
 * Downgrading to free is refused once the three free assessments have been
 * spent — there would be no allowance left to come back to, so the account
 * would land on a plan it cannot use. Upgrades are always permitted.
 */
export function planChangeCheck(user, target, now = new Date()) {
  if (!isPlanId(target)) {
    return { allowed: false, reason: 'Unknown plan.' };
  }

  const current = planOf(user).id;
  if (current === target) {
    return { allowed: false, reason: `You are already on the ${PLANS[target].name} plan.`, samePlan: true };
  }

  if (target !== 'free') return { allowed: true };

  // A downgrade to free is always permitted now.
  //
  // It used to be refused once the three lifetime free assessments were spent,
  // on the grounds that there was "no free allowance to return to". That made
  // sense while a downgrade took effect immediately — it would have dropped
  // someone onto a plan they could not use.
  //
  // Downgrades are now scheduled for the end of the period the customer has
  // already paid for (see routes/billing.js), so nothing is taken away early
  // and there is nothing left to protect them from. Refusing would only trap a
  // customer on a paid plan they have said they want to leave, which is the
  // opposite of "cancel anytime".
  const allowance = assessmentAllowance({ ...user, plan: 'free' }, now);
  return { allowed: true, remaining: allowance.remaining };
}
