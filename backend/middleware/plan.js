import { store } from '../store.js';
import {
  PLAN_RANK, planOf, readUsage, currentPeriod,
  assessmentAllowance, candidateAllowance,
} from '../lib/plans.js';
import { notifyQuotaExhausted } from '../lib/quotaNotice.js';

/**
 * requirePlan('growth') — 403 if the account's plan ranks below `minPlan`.
 * Attaches the loaded user to req.account so a later middleware in the same
 * chain does not have to read it again.
 */
export function requirePlan(minPlan) {
  return async (req, res, next) => {
    try {
      const user = await store.getUser(req.user.email);
      req.account = user;
      const userRank = PLAN_RANK[user?.plan || 'free'] ?? 0;
      const requiredRank = PLAN_RANK[minPlan] ?? 1;
      if (userRank >= requiredRank) return next();
      res.status(403).json({
        error: `This feature requires the ${minPlan} plan or higher.`,
        code: 'PLAN_REQUIRED',
        currentPlan: user?.plan || 'free',
        requiredPlan: minPlan,
        upgradeUrl: '/pricing',
      });
    } catch {
      res.status(500).json({ error: 'Failed to verify plan' });
    }
  };
}

/**
 * Checks the requested topic types against the plan, before any quota is
 * reserved.
 *
 * Order matters here: `enforceAssessmentQuota` reserves a slot up front,
 * because generation takes tens of seconds and checking on the way in while
 * counting on the way out would leave that whole window open. A request
 * rejected *after* the reservation has to be refunded asynchronously, which
 * briefly shows a wrong remaining count. Validating first means the common
 * rejections never spend a slot at all.
 */
export function requireTopicFeatures(req, res, next) {
  (async () => {
    const topics = Array.isArray(req.body?.topics) ? req.body.topics : [];
    if (!topics.some(t => t?.type === 'code')) return next();

    const user = req.account || await store.getUser(req.user.email);
    req.account = user;
    const plan = planOf(user);
    if (plan.features.includes('code-challenge')) return next();

    res.status(403).json({
      error: `Code challenge assessments are not included in the ${plan.name} plan. Upgrade to Scale to use them.`,
      code: 'FEATURE_NOT_IN_PLAN',
      feature: 'code-challenge',
      currentPlan: plan.id,
      requiredPlan: 'scale',
      upgradeUrl: '/pricing',
    });
  })().catch(next);
}

/**
 * Blocks assessment creation once the plan's allowance is spent, and reserves
 * one unit before the route runs.
 */
export function enforceAssessmentQuota(req, res, next) {
  (async () => {
    const email = req.user.email;
    const user = await store.getUser(email);
    if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

    const allowance = assessmentAllowance(user);
    if (!allowance.allowed) {
      // The 403 below is only seen by whoever happens to be looking at the
      // screen. Tell the account holder too, once — running out of allowance
      // is the moment an upgrade is actually relevant to them.
      notifyQuotaExhausted(user, 'assessment', allowance);
      return res.status(403).json({
        error:
          `The free plan includes ${allowance.limit} assessments and you have used all of them. ` +
          `Upgrade to Growth or Scale to create more.`,
        code: 'ASSESSMENT_QUOTA_EXCEEDED',
        currentPlan: planOf(user).id,
        usage: { used: allowance.used, limit: allowance.limit, remaining: 0 },
        upgradeUrl: '/pricing',
      });
    }

    // Reserve now; refund below if the assessment was not actually created.
    const updated = await store.spendQuota(email, 'assessment');
    req.account = updated || user;
    req.quotaReserved = { kind: 'assessment', email };

    res.on('finish', () => {
      if (res.statusCode >= 400 && req.quotaReserved) {
        store.refundQuota(email, 'assessment').catch(
          e => console.error('[quota] assessment refund failed:', e.message)
        );
      }
    });

    next();
  })().catch(next);
}

/** Same shape as above, for the monthly candidate-invitation allowance. */
export function enforceCandidateQuota(req, res, next) {
  (async () => {
    const email = req.user.email;
    const period = currentPeriod();
    const user = await store.getUser(email);
    if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

    const allowance = candidateAllowance(user);
    if (!allowance.allowed) {
      notifyQuotaExhausted(user, 'candidate', allowance);
      return res.status(403).json({
        error:
          `Your plan includes ${allowance.limit} candidate invitations per month and you have used all of them. ` +
          `Upgrade for a higher limit — the allowance resets at the start of next month.`,
        code: 'CANDIDATE_QUOTA_EXCEEDED',
        currentPlan: planOf(user).id,
        usage: { used: allowance.used, limit: allowance.limit, remaining: 0, period: allowance.period },
        upgradeUrl: '/pricing',
      });
    }

    const updated = await store.spendQuota(email, 'candidate', period);
    req.account = updated || user;
    req.quotaReserved = { kind: 'candidate', email, period };

    res.on('finish', () => {
      if (res.statusCode >= 400 && req.quotaReserved) {
        store.refundQuota(email, 'candidate', period).catch(
          e => console.error('[quota] candidate refund failed:', e.message)
        );
      }
    });

    next();
  })().catch(next);
}

/** The usage payload shared by the billing endpoint and the dashboard. */
export function usageSnapshot(user) {
  const plan = planOf(user);
  const usage = readUsage(user);
  return {
    plan: plan.id,
    planName: plan.name,
    planActivatedAt: user?.planActivatedAt || null,
    provider: user?.planProvider || null,
    assessments: assessmentAllowance(user),
    candidates: candidateAllowance(user),
    totals: { assessmentsCreated: usage.assessmentsCreated },
  };
}
