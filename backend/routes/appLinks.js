// Mobile deep-link configuration - mounted at /api/app-links, plus the two
// /.well-known documents the mobile platforms fetch.
//
// The web app asks this endpoint what the mobile app is called and how to
// address it, rather than shipping those identifiers in its own bundle. That is
// what makes the whole thing environment-driven: point ANDROID_PACKAGE_NAME at
// a new build, restart the API, and every emailed link starts offering the new
// app without rebuilding or redeploying the frontend.

import { Router } from 'express';
import { env } from '../config/env.js';
import {
  appLinkConfig, assetLinks, appleAppSiteAssociation,
  normaliseTarget, appSchemeUrl, androidIntentUrl,
} from '../config/appLinks.js';
import { primaryFrontendUrl } from '../config/env.js';

const router = Router();

/**
 * GET /api/app-links/config
 *
 * Read by the /open page in the browser. Cached briefly: this changes only
 * when the server's environment does, and the page is on the critical path of
 * someone opening an assessment from their email.
 */
router.get('/config', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(appLinkConfig());
});

/**
 * GET /api/app-links/resolve?to=/assess/123
 *
 * Every form of the target, resolved server-side, so the browser does not have
 * to know how to build an Android intent URL or where the app's scheme came
 * from. The target is normalised here too, which is the only place an
 * open-redirect could otherwise creep in.
 */
router.get('/resolve', (req, res) => {
  const target = normaliseTarget(req.query.to);
  const webUrl = `${primaryFrontendUrl.replace(/\/$/, '')}${target}`;

  res.json({
    target,
    webUrl,
    appUrl: appSchemeUrl(target),
    androidIntentUrl: androidIntentUrl(target, webUrl),
    // Set when the app claims https links: the plain web URL is then already
    // the deep link and the browser hands it over with no interstitial at all.
    universalUrl: env.appLinkHost ? `https://${env.appLinkHost}${target}` : null,
    ...appLinkConfig(),
  });
});

export default router;

/* ─────────────────────────────────────────────────────────────────────────
 *  /.well-known - served from the API so the verification material is an
 *  environment value. Both 404 when nothing is configured: publishing an empty
 *  claim is worse than publishing none, because the platforms cache a failed
 *  verification for a long time.
 * ───────────────────────────────────────────────────────────────────────── */

export const wellKnownRouter = Router();

wellKnownRouter.get('/assetlinks.json', (req, res) => {
  const body = assetLinks();
  if (!body) {
    return res.status(404).json({
      error: 'Android App Links are not configured on this deployment.',
      hint: 'Set ANDROID_PACKAGE_NAME and ANDROID_SHA256_FINGERPRINTS.',
    });
  }
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(body);
});

wellKnownRouter.get('/apple-app-site-association', (req, res) => {
  const body = appleAppSiteAssociation();
  if (!body) {
    return res.status(404).json({
      error: 'iOS Universal Links are not configured on this deployment.',
      hint: 'Set IOS_BUNDLE_ID and IOS_TEAM_ID.',
    });
  }
  // Apple fetches this with no extension and expects JSON without one.
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(body);
});
