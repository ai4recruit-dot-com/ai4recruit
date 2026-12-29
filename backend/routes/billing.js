// The customer's side of the licence: what they hold, and from when to when.
//
// AI4RECRUIT is sold directly and keeps no payment or invoice records: an
// operator sets the licence dates from the admin panel
// (domain/licence/licenceService.js) and payment is arranged outside the app.
// Everything here is read-only.
//
// Mounted at /api/billing; the path is kept so existing links keep working.

import { Router } from 'express';
import { store } from '../data/store.js';
import { requireAuth } from '../middleware/auth.js';
import { usageSnapshot } from '../middleware/plan.js';
import { asyncRoute } from '../shared/validate.js';
import { FEATURE_CATALOGUE, allFeatures } from '../domain/billing/plans.js';
import { env } from '../config/env.js';
import { subscriptionSnapshot } from '../domain/billing/billingCycle.js';
import { licenceState, publicLicence, LICENCE_TERM_MONTHS } from '../domain/licence/licence.js';

const router = Router();

// ── Feature names ────────────────────────────────────────────────────────
// Every licensed account has every feature; the labels are still served so
// screens that list features have one source for what each is called.
router.get('/plans', (req, res) => {
  res.json({
    provider: null,
    plans: [],
    featureLabels: Object.fromEntries(allFeatures().map(id => [id, FEATURE_CATALOGUE[id].label])),
    featureOrder: allFeatures(),
  });
});

// ── Licence ──────────────────────────────────────────────────────────────
/** The licence page, for a recruiter here and for a client's admin. No notes or history. */
export const licencePage = (user) => ({
  licence: publicLicence(licenceState(user), user),
  termMonths: LICENCE_TERM_MONTHS,
  company: user.companyName || null,
  contactEmail: env.supportEmail,
});

router.get('/licence', requireAuth, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });
  res.json(licencePage(user));
}));

// ── Current entitlement + live usage ─────────────────────────────────────
router.get('/plan', requireAuth, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  res.json({
    ...usageSnapshot(user),
    planHistory: user.planHistory || [],
    // Nothing to switch to any more; kept so older clients do not break.
    allowedChanges: {},
    subscription: subscriptionSnapshot(user),
  });
}));

router.get('/usage', requireAuth, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });
  res.json(usageSnapshot(user));
}));

export default router;
