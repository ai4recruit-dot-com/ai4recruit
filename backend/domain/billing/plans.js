// Plan catalogue and quota rules.
//
// One source of truth for what each tier allows, shared by the quota
// middleware, the billing routes and the usage endpoint. The numbers here must
// match what /pricing advertises - they were previously only marketing copy,
// so nothing actually stopped a free account creating unlimited assessments.

import { licenceState } from '../licence/licence.js';

export const PLAN_RANK = { free: 0, growth: 1, scale: 2 };

export const PLANS = {
  free: {
    id: 'free',
    name: 'Starter',
    // Price in the smallest currency unit (paise). Legacy: kept for old records.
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
 * What each feature is called, for a refusal message and for the pricing page.
 *
 * Every id that appears in any plan's `features` needs an entry here, and a
 * test asserts that - a feature with no label silently becomes "This feature",
 * which is the sort of quietly-worse message nobody notices shipping.
 *
 * `label` is the noun phrase a pricing row uses. `refusal` is the sentence
 * subject, which sometimes has to read differently: a row says "Answer key",
 * a refusal says "The answer key is not included in...".
 */
export const FEATURE_CATALOGUE = {
  mcq: { label: 'Multiple-choice assessments' },
  proctoring: { label: 'Proctoring & anti-cheating' },
  'email-invite': { label: 'Email invitations' },
  pipeline: { label: 'Hiring pipeline', refusal: 'The hiring pipeline' },
  'pdf-report': { label: 'PDF reports' },
  expiry: { label: 'Assessment expiry dates' },
  'bulk-invite': {
    label: 'Spreadsheet candidate upload',
    refusal: 'Inviting candidates from a spreadsheet',
  },
  'timed-window': {
    label: 'Scheduled assessment window',
    refusal: 'Scheduling an assessment window',
  },
  'answer-key': { label: 'Answer key', refusal: 'The answer key' },
  'bulk-report': {
    label: 'Email reports to candidates',
    refusal: 'Emailing reports to candidates',
  },
  'code-challenge': { label: 'Code challenge assessments' },
  'ai-code-review': { label: 'AI code review' },
  'bias-audit': { label: 'Bias & fairness audit' },
  'api-access': { label: 'API access' },
};

/** The same thing as a plain id -> words map, for callers that only want that. */
export const FEATURE_LABELS = Object.fromEntries(
  Object.entries(FEATURE_CATALOGUE).map(([id, f]) => [id, f.refusal || f.label]),
);

/** Every feature at least one plan offers, in catalogue order. */
export function allFeatures() {
  return Object.keys(FEATURE_CATALOGUE)
    .filter(id => Object.values(PLANS).some(p => p.features.includes(id)));
}

/**
 * Does this account include `feature`?
 *
 * Always yes now. AI4RECRUIT is licensed, not sold in tiers: a licence and the
 * trial both unlock every feature (the trial is limited by time and by number
 * of roles instead - see domain/licence/licence.js). Read-only accounts are
 * stopped from writing by the licence guard, not here. Kept as a function so
 * the call sites in the routes need no change.
 */
export function hasFeature(_user, _feature) {
  return true;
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

/** "Enterprise" / "Growth and Enterprise" / "Growth, Scale and Enterprise". */
export function listPlanNames(names) {
  if (!names.length) return '';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * The 403 body for a feature this account's plan does not include.
 *
 * One builder, used by every gate, with every word derived from the catalogue
 * above. That is the whole point of it: adding 'code-challenge' to Growth's
 * feature list should both let Growth accounts use it AND make the refusal a
 * Starter account sees say "available on Growth and Enterprise" - without
 * anyone remembering to go and edit a message.
 *
 * The gates used to hardcode their upgrade target ("Upgrade to Scale"), so a
 * feature that moved between plans kept pointing people at the wrong one,
 * which is worse than saying nothing at all.
 */
export function featureUpgradeError(user, feature) {
  const plan = planOf(user);
  const upgrades = plansWithFeature(feature);
  const label = FEATURE_CATALOGUE[feature]?.refusal
    || FEATURE_CATALOGUE[feature]?.label
    || 'This feature';

  return {
    error: upgrades.length
      ? `${label} is not included in the ${plan.name} plan. `
        + `It is available on ${listPlanNames(upgrades.map(p => p.name))}.`
      // No plan offers it at all. Said plainly rather than inviting an upgrade
      // that would not help.
      : `${label} is not available.`,
    code: 'FEATURE_NOT_IN_PLAN',
    feature,
    currentPlan: plan.id,
    requiredPlan: upgrades[0]?.id || null,
    availableOn: upgrades.map(p => p.id),
    upgradeUrl: null,
  };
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
    // The same two counters for job openings.
    freeOpeningsUsed: Number(raw.freeOpeningsUsed) || 0,
    openingsCreated: Number(raw.openingsCreated) || 0,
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
  return trialAllowance(user, readUsage(user, now).freeAssessmentsUsed, now);
}

/** Can this account create another job opening? The same cap, counted on its own. */
export function openingAllowance(user, now = new Date()) {
  return trialAllowance(user, readUsage(user, now).freeOpeningsUsed, now);
}

function trialAllowance(user, used, now) {
  // Only a trial is capped: at the operator-set number (1 to 5). A licensed,
  // legacy or read-only account is not counted here - a read-only one is
  // refused by the licence check before this is asked.
  const state = licenceState(user, now);
  const limit = state.kind === 'trial' ? state.roleLimit : Infinity;
  if (limit === Infinity) return { allowed: true, unlimited: true, used, limit: null, remaining: null };

  const remaining = Math.max(0, limit - used);
  return { allowed: remaining > 0, unlimited: false, used, limit, remaining };
}

/** Can this account invite another candidate in the current month? */
export function candidateAllowance(user, now = new Date()) {
  const usage = readUsage(user, now);
  // Candidate invitations are not metered under a licence or a trial.
  const perDay = null;
  const limit = Infinity;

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
