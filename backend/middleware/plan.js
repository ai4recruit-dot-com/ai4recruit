import { store } from '../store.js';

const PLAN_RANK = { free: 0, growth: 1, scale: 2 };

/**
 * requirePlan('growth') — 403 if user's plan < growth
 */
export function requirePlan(minPlan) {
  return async (req, res, next) => {
    try {
      const user = await store.getUser(req.user.email);
      const userRank = PLAN_RANK[user?.plan || 'free'] ?? 0;
      const requiredRank = PLAN_RANK[minPlan] ?? 1;
      if (userRank >= requiredRank) return next();
      res.status(403).json({
        error: `This feature requires the ${minPlan} plan or higher.`,
        upgradeUrl: '/pricing',
      });
    } catch {
      res.status(500).json({ error: 'Failed to verify plan' });
    }
  };
}
