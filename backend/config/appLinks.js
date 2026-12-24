// Deep links: one emailed URL that opens the mobile app when it is installed
// and the website when it is not.
//
//                        Email
//                          │
//                          ▼
//                    smart link  (/open?to=…)
//                          │
//                 ┌────────┴────────┐
//                 │                 │
//           App installed      App not installed
//                 │                 │
//                 ▼                 ▼
//            Flutter app         Website
//
// Every identifier the app is addressed by - package name, bundle id, custom
// scheme, store URLs - comes from this server's environment, never from the
// bundle. Shipping a renamed app is then an environment change and a restart,
// with no rebuild of the web app and no code edit.
//
// Nothing here decides on the server which side of the fork a recipient lands
// on: an email client cannot know what is installed on the device that will
// eventually open it. The link therefore always points at the website's /open
// route, and that page - which does run on the device - makes the call, with
// an explicit "open in app / continue in browser" choice for the recipient.

import { env, primaryFrontendUrl, appLinksReady } from './env.js';
import { currentDeployment, siteUrl } from '../data/tenant.js';

/** Normalises "assess/x", "/assess/x" and a full URL down to "/assess/x". */
export function normaliseTarget(pathOrUrl) {
  const raw = String(pathOrUrl || '/').trim();
  if (!raw) return '/';

  // A full URL on our own site is reduced to its path; anything else is
  // refused rather than turned into an open redirect.
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const allowed = new URL(primaryFrontendUrl);
      if (url.host !== allowed.host) return '/';
      return `${url.pathname}${url.search}${url.hash}` || '/';
    } catch {
      return '/';
    }
  }

  // Protocol-relative forms are the classic open-redirect shape, and they have
  // more than one spelling: several browsers normalise a backslash to a slash
  // before parsing, so "/\evil.com" and "\/evil.com" become "//evil.com" and
  // leave the site. Any target whose first two characters are slashes or
  // backslashes in any combination is refused rather than repaired.
  if (/^[/\\]{2}/.test(raw) || raw.startsWith('\\')) return '/';
  return raw.startsWith('/') ? raw : `/${raw}`;
}

/**
 * The URL to put in an email.
 *
 * With deep links switched off this is just the website URL it always was, so
 * turning the feature off restores the previous behaviour exactly rather than
 * routing everyone through an interstitial for no reason.
 */
export function smartLink(pathOrUrl) {
  const target = normaliseTarget(pathOrUrl);
  // On a client's address the link stays there, and skips the app chooser,
  // which lives on our own site.
  if (currentDeployment()) return `${siteUrl()}${target}`;
  const base = primaryFrontendUrl.replace(/\/$/, '');
  if (!appLinksReady) return `${base}${target}`;
  return `${base}/open?to=${encodeURIComponent(target)}`;
}

/** The same target addressed at the app's own custom scheme. */
export function appSchemeUrl(pathOrUrl) {
  if (!env.appScheme) return null;
  const target = normaliseTarget(pathOrUrl);
  return `${env.appScheme}://open${target}`;
}

/**
 * Android's intent: URL. Preferred over a bare custom scheme on Android
 * because it carries its own fallback: if nothing handles the intent, Chrome
 * follows S.browser_fallback_url instead of showing an error page.
 */
export function androidIntentUrl(pathOrUrl, fallbackUrl) {
  if (!env.androidPackageName || !env.appScheme) return null;
  const target = normaliseTarget(pathOrUrl).replace(/^\//, '');
  const parts = [
    `scheme=${env.appScheme}`,
    `package=${env.androidPackageName}`,
  ];
  if (fallbackUrl) parts.push(`S.browser_fallback_url=${encodeURIComponent(fallbackUrl)}`);
  return `intent://open/${target}#Intent;${parts.join(';')};end`;
}

/**
 * Everything the browser needs to make the choice, served to the /open page.
 *
 * Safe to expose: a package name, a bundle id and a store URL are all public
 * facts about a published app. No secret is involved in opening one.
 */
export function appLinkConfig() {
  return {
    enabled: appLinksReady,
    appName: env.appName,
    scheme: env.appScheme || null,
    androidPackageName: env.androidPackageName || null,
    iosBundleId: env.iosBundleId || null,
    // When the app claims https links directly (App Links / Universal Links),
    // the browser can hand the original URL straight over with no interstitial.
    universalLinkHost: env.appLinkHost || null,
    playStoreUrl: env.playStoreUrl || (env.androidPackageName
      ? `https://play.google.com/store/apps/details?id=${env.androidPackageName}`
      : null),
    appStoreUrl: env.appStoreUrl || null,
    // 'ask' shows the chooser and waits, 'app' tries the app immediately,
    // 'web' stays on the website. Set with APP_LINK_DEFAULT.
    defaultChoice: env.appLinkDefault,
    webBaseUrl: primaryFrontendUrl.replace(/\/$/, ''),
  };
}

/**
 * /.well-known/assetlinks.json - Android Digital Asset Links.
 *
 * Serving this from the API means the signing fingerprint is an environment
 * value, so rotating an upload key does not need a frontend deploy. Returns
 * null when there is nothing to verify, and the route then 404s rather than
 * publishing an empty claim that Android will cache as a failure.
 */
export function assetLinks() {
  if (!env.androidPackageName || !env.androidSha256Fingerprints.length) return null;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: env.androidPackageName,
        sha256_cert_fingerprints: env.androidSha256Fingerprints,
      },
    },
  ];
}

/** /.well-known/apple-app-site-association - iOS Universal Links. */
export function appleAppSiteAssociation() {
  if (!env.iosBundleId || !env.iosTeamId) return null;
  const appId = `${env.iosTeamId}.${env.iosBundleId}`;
  return {
    applinks: {
      apps: [],
      details: [
        {
          appID: appId,
          // The routes the app is allowed to claim. Deliberately narrow: the
          // marketing site and the admin panel must stay in the browser.
          paths: ['/assess/*', '/interview/*', '/offer/*', '/open', '/open*'],
        },
      ],
    },
    webcredentials: { apps: [appId] },
  };
}
