import { store } from '../data/store.js';
import { env } from '../config/env.js';
import { readUsage, assessmentAllowance, openingAllowance, candidateAllowance, allowancePeriod, allFeatures } from '../domain/billing/plans.js';
import { trialExpiredError, trialSnapshot } from '../domain/billing/trial.js';
import { licenceState, publicLicence } from '../domain/licence/licence.js';

// Access checks for the recruiter API.
//
// AI4RECRUIT is licensed, not sold in tiers, so there is nothing to upgrade
// to: a licence or a running trial unlocks every feature. What is still
// enforced here:
//   · a read-only account (licence expired or paused, trial over) cannot
//     create assessments or invite candidates;
//   · a trial can create only as many assessments, and as many job openings, as
//     its cap allows, reserved atomically so parallel requests cannot beat it.

/** Every feature is included; kept as middleware so route wiring is unchanged. */
export function requireFeature(_feature) {
  return (_req, _res, next) => next();
}

/** Every question type is included. */
export function requireTopicFeatures(_req, _res, next) {
  next();
}

/** The refusal once a trial has created all it may. `what` is "assessment" or "job opening". */
export function trialLimitError({ used, limit }, what) {
  return {
    error: `Your free trial includes ${limit} ${what}${limit === 1 ? '' : 's'} and you have created `
      + `${limit === 1 ? 'it' : 'all of them'}. A licence has no limit - contact us at ${env.supportEmail} to get one.`,
    code: 'TRIAL_ROLE_LIMIT',
    usage: { used, limit, remaining: 0 },
    supportEmail: env.supportEmail,
  };
}

/**
 * Blocks creating a `kind` on a read-only account, and on a trial once its cap
 * is spent. Reserves one unit before the route runs, and gives it back when
 * the route fails.
 */
const enforceCreateQuota = (kind, allowanceOf, what) => (req, res, next) => {
  (async () => {
    const email = req.user.email;
    const user = await store.getUser(email);
    if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

    const readOnly = trialExpiredError(user);
    if (readOnly) {
      const { status, ...body } = readOnly;
      return res.status(status).json(body);
    }

    // Checked and reserved in one atomic step, inside the store's lock, so two
    // requests arriving together cannot both take the last place.
    const reservation = await store.reserveQuota(email, kind, (fresh) => allowanceOf(fresh).limit);

    if (reservation?.missing) {
      return res.status(401).json({ error: 'This account no longer exists.' });
    }

    if (!reservation.ok) return res.status(403).json(trialLimitError(reservation, what));

    req.account = reservation.user || user;
    req.quotaReserved = { kind, email };

    res.on('finish', () => {
      if (res.statusCode >= 400 && req.quotaReserved) {
        store.refundQuota(email, kind).catch(
          e => console.error(`[quota] ${kind} refund failed:`, e.message)
        );
      }
    });

    next();
  })().catch(next);
};

export const enforceAssessmentQuota = enforceCreateQuota('assessment', assessmentAllowance, 'assessment');
export const enforceOpeningQuota = enforceCreateQuota('opening', openingAllowance, 'job opening');

/** Blocks candidate invitations on a read-only account. Not metered otherwise. */
export function enforceCandidateQuota(req, res, next) {
  (async () => {
    const email = req.user.email;
    const user = await store.getUser(email);
    if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

    const readOnly = trialExpiredError(user);
    if (readOnly) {
      const { status, ...body } = readOnly;
      return res.status(status).json(body);
    }

    // Still counted, for reporting, through the same atomic path.
    const period = allowancePeriod(user);
    const reservation = await store.reserveQuota(
      email,
      'candidate',
      (fresh) => candidateAllowance(fresh).limit,
      period,
    );
    if (reservation?.missing) {
      return res.status(401).json({ error: 'This account no longer exists.' });
    }

    req.account = reservation.user || user;
    next();
  })().catch(next);
}

/** The usage payload shared by the licence endpoint and the dashboard. */
export function usageSnapshot(user) {
  const usage = readUsage(user);
  const state = licenceState(user);
  return {
    // Kept for the app's feature checks: every feature is included.
    plan: state.kind,
    planName: state.kind === 'licensed' ? 'Licence' : state.kind === 'trial' ? 'Trial' : 'Account',
    features: allFeatures(),
    licence: publicLicence(state, user),
    assessments: assessmentAllowance(user),
    jobs: openingAllowance(user),
    candidates: candidateAllowance(user),
    trial: trialSnapshot(user),
    totals: { assessmentsCreated: usage.assessmentsCreated, openingsCreated: usage.openingsCreated },
  };
}
