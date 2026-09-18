import { store } from '../store.js';
import {
  PLAN_RANK, planOf, readUsage, allowancePeriod,
  assessmentAllowance, candidateAllowance,
  FEATURE_LABELS, plansWithFeature,
} from '../lib/plans.js';
import { notifyQuotaExhausted } from '../lib/quotaNotice.js';
import { trialExpiredError, trialSnapshot } from '../lib/trial.js';

/**
 * requirePlan('growth') - 403 if the account's plan ranks below `minPlan`.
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
 * requireFeature('bulk-invite') - 403 unless the account's plan includes it.
 *
 * Ranks are the wrong tool for this. requirePlan() asks "is this account at
 * least Growth", which happens to be true for every feature Growth has today
 * but stops being true the moment one is added to Enterprise alone. Asking the
 * plan whether it lists the feature keeps the catalogue in lib/plans.js as the
 * single answer, and the refusal names the plans that would allow it rather
 * than leaving the recruiter to work that out from the pricing page.
 */
export function requireFeature(feature) {
  return (req, res, next) => {
    (async () => {
      const user = req.account || await store.getUser(req.user.email);
      req.account = user;
      const plan = planOf(user);
      if (plan.features.includes(feature)) return next();

      const upgrades = plansWithFeature(feature);
      const names = upgrades.map(p => p.name);
      const label = FEATURE_LABELS[feature] || 'This feature';

      res.status(403).json({
        error: names.length
          ? `${label} is not included in the ${plan.name} plan. `
            + `It is available on ${names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0]}.`
          : `${label} is not included in the ${plan.name} plan.`,
        code: 'FEATURE_NOT_IN_PLAN',
        feature,
        currentPlan: plan.id,
        requiredPlan: upgrades[0]?.id || null,
        availableOn: upgrades.map(p => p.id),
        upgradeUrl: '/pricing',
      });
    })().catch(next);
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

    // The trial is checked first, and separately from the allowance: an
    // account whose five days are up has not run out of assessments, it has
    // run out of time, and being told the wrong one sends them looking for
    // a limit to raise instead of a plan to buy.
    const ended = trialExpiredError(user);
    if (ended) {
      const { status, ...body } = ended;
      return res.status(status).json(body);
    }

    // Checked and reserved in one atomic step.
    //
    // This used to read the allowance, decide, and then spend it - three
    // awaits apart. Two requests arriving together both read the same "2 of 3
    // used", both decided one was left, and both spent it: a free account
    // could create four assessments, or ten, by firing the requests at once.
    // The limit now holds because the decision happens inside the same lock as
    // the write, so the second request reads what the first one wrote.
    const reservation = await store.reserveQuota(
      email,
      'assessment',
      (fresh) => assessmentAllowance(fresh).limit,
    );

    if (reservation?.missing) {
      return res.status(401).json({ error: 'This account no longer exists.' });
    }

    if (!reservation.ok) {
      const allowance = assessmentAllowance(user);
      // The 403 below is only seen by whoever happens to be looking at the
      // screen. Tell the account holder too, once - running out of allowance
      // is the moment an upgrade is actually relevant to them.
      notifyQuotaExhausted(user, 'assessment', allowance);
      return res.status(403).json({
        error:
          `The free plan includes ${reservation.limit} assessments and you have used all of them. ` +
          `Upgrade to Growth or Scale to create more.`,
        code: 'ASSESSMENT_QUOTA_EXCEEDED',
        currentPlan: planOf(user).id,
        usage: { used: reservation.used, limit: reservation.limit, remaining: 0 },
        upgradeUrl: '/pricing',
      });
    }

    req.account = reservation.user || user;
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
    const user = await store.getUser(email);
    if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

    // Starter counts invitations by the day, the paid plans by the month.
    // Read from the account rather than assumed, so both resets work
    // without anything having to run on a schedule.
    const period = allowancePeriod(user);

    // A trial that has run out stops new work before any allowance is
    // touched - reserving a unit and then refusing would spend it.
    const ended = trialExpiredError(user);
    if (ended) {
      const { status, ...body } = ended;
      return res.status(status).json(body);
    }

    // Atomic for the same reason as the assessment allowance above: a monthly
    // 50-invitation cap that can be beaten by sending 50 invitations at once
    // is not a cap.
    const reservation = await store.reserveQuota(
      email,
      'candidate',
      (fresh) => candidateAllowance(fresh).limit,
      period,
    );

    if (reservation?.missing) {
      return res.status(401).json({ error: 'This account no longer exists.' });
    }

    if (!reservation.ok) {
      const allowance = candidateAllowance(user);
      notifyQuotaExhausted(user, 'candidate', allowance);
      return res.status(403).json({
        error: allowance.cadence === 'day'
          ? `The Starter trial includes ${reservation.limit} candidate invitations a day and you have used `
            + 'all of today\'s. More become available tomorrow, or choose a plan for a monthly allowance.'
          : `Your plan includes ${reservation.limit} candidate invitations per month and you have used all `
            + 'of them. Upgrade for a higher limit - the allowance resets at the start of next month.',
        code: 'CANDIDATE_QUOTA_EXCEEDED',
        currentPlan: planOf(user).id,
        usage: { used: reservation.used, limit: reservation.limit, remaining: 0, period },
        upgradeUrl: '/pricing',
      });
    }

    req.account = reservation.user || user;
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
    // What this plan includes, so the app can show an upgrade prompt in place
    // of a control that would only ever return 403. The server still refuses
    // on its own account - this decides what to offer, never what to allow.
    features: plan.features,
    planActivatedAt: user?.planActivatedAt || null,
    provider: user?.planProvider || null,
    assessments: assessmentAllowance(user),
    candidates: candidateAllowance(user),
    // Where the account sits in its five days, for the banner and the
    // billing page. Null-ish for anyone this does not concern.
    trial: trialSnapshot(user),
    totals: { assessmentsCreated: usage.assessmentsCreated },
  };
}
