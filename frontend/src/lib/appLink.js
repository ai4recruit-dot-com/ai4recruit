import { appLinkAPI } from '../api.js';

/**
 * Opening an emailed link in the mobile app, with the website as the fallback.
 *
 *              Email
 *                │
 *                ▼
 *              link  (/open?to=…)
 *                │
 *       ┌────────┴────────┐
 *       │                 │
 * App installed     App not installed
 *       │                 │
 *       ▼                 ▼
 *  📱 Flutter app     🌐 Website
 *
 * The identifiers — package name, bundle id, scheme, store URLs — are fetched
 * from the API, never hard-coded here. That is the whole point of the design:
 * the backend .env is the single place the app is named, so renaming or
 * re-publishing the app does not need a frontend rebuild.
 *
 * The fork itself has to happen on the device. A browser cannot ask "is this
 * app installed?" — there is no such API, deliberately, because it would be a
 * fingerprinting surface. What it can do is try to hand the URL to the app and
 * watch whether the page loses focus: if it does, the app took it; if it does
 * not, nothing was there to take it. That is what tryOpenApp() below implements,
 * and it is why the chooser exists as a visible fallback rather than a hidden one.
 */

/* ── Platform detection ───────────────────────────────────────────────── */

export function detectPlatform() {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  // iPadOS 13+ reports as a Mac, and is told apart by its touch points.
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1)) return 'ios';
  return 'desktop';
}

export const isMobile = () => ['android', 'ios'].includes(detectPlatform());

/**
 * In-app browsers (Gmail, Instagram, LinkedIn) sandbox navigation hard enough
 * that a custom scheme silently fails. Worth knowing, because the honest
 * response there is to tell someone to open the link in their real browser
 * rather than to spin on a redirect that will never fire.
 */
export function isInAppBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /FBAN|FBAV|Instagram|Line\/|Twitter|LinkedInApp|GSA\//i.test(navigator.userAgent || '');
}

/* ── Config ───────────────────────────────────────────────────────────── */

let cached = null;

/**
 * The app's identity, from the server. Cached for the page's lifetime: it can
 * only change when the API's environment does, and this sits on the critical
 * path of someone opening an assessment from their inbox.
 */
export async function loadAppLinkConfig() {
  if (cached) return cached;
  try {
    cached = await appLinkAPI.config();
  } catch {
    // A failed lookup must never strand someone on an interstitial — it just
    // means the website is the only option, which is the safe one.
    cached = { enabled: false, defaultChoice: 'web' };
  }
  return cached;
}

/** Every form of one target, resolved by the server. */
export async function resolveTarget(to) {
  try {
    return await appLinkAPI.resolve(to);
  } catch {
    return { target: to, webUrl: to, appUrl: null, androidIntentUrl: null, enabled: false };
  }
}

/* ── Target safety ────────────────────────────────────────────────────── */

/**
 * The `to` parameter arrives from a URL, so it is attacker-controlled and is
 * treated that way: only a same-site path is ever navigated to. Without this
 * the /open route would be a textbook open redirect — "click this link from
 * ai4recruit, land on somewhere else entirely".
 */
export function safeTarget(raw) {
  const value = String(raw || '').trim();
  if (!value) return '/';
  // Absolute URLs are refused outright rather than repaired.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return '/';
  // So are protocol-relative ones — in every spelling. Several browsers
  // normalise a backslash to a slash before parsing, so "/\evil.com" and
  // "\/evil.com" both become "//evil.com" and leave the site. Two leading
  // slashes or backslashes in any combination is the test.
  if (/^[/\\]{2}/.test(value) || value.startsWith('\\')) return '/';
  return value.startsWith('/') ? value : `/${value}`;
}

/** A short human label for the destination, so the chooser is not abstract. */
export function describeTarget(path) {
  if (path.startsWith('/assess/')) return { kind: 'assessment', label: 'your assessment' };
  if (path.startsWith('/interview/')) return { kind: 'interview', label: 'your interview room' };
  if (path.startsWith('/offer/')) return { kind: 'offer', label: 'your offer letter' };
  return { kind: 'page', label: 'the page you were sent' };
}

/* ── The attempt ──────────────────────────────────────────────────────── */

/**
 * Tries to hand the URL to the app, and reports whether anything took it.
 *
 * On Android the intent: URL is preferred, because it carries its own fallback:
 * if no app claims the intent, Chrome follows the browser_fallback_url instead
 * of showing an error page. Elsewhere the custom scheme is assigned to
 * location.href inside a timer, and the page watches for a visibility change —
 * if the app opens, this tab is backgrounded before the timer fires.
 *
 * Resolves true if the app appears to have taken it, false otherwise.
 */
export function tryOpenApp({ appUrl, androidIntentUrl, timeoutMs = 1600 }) {
  const platform = detectPlatform();
  const url = platform === 'android' && androidIntentUrl ? androidIntentUrl : appUrl;
  if (!url) return Promise.resolve(false);

  return new Promise((resolve) => {
    let settled = false;
    const start = Date.now();

    const finish = (opened) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('blur', onLeave);
      clearTimeout(timer);
      resolve(opened);
    };

    // The app opening backgrounds this tab. A change that arrives implausibly
    // fast is the browser doing something else, so it is ignored.
    const onHide = () => { if (document.hidden && Date.now() - start > 200) finish(true); };
    const onLeave = () => { if (Date.now() - start > 200) finish(true); };

    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('blur', onLeave);

    const timer = setTimeout(() => finish(false), timeoutMs);

    try {
      window.location.href = url;
    } catch {
      finish(false);
    }
  });
}

/** Where to send someone whose device has no app to open. */
export function storeUrlFor(config) {
  const platform = detectPlatform();
  if (platform === 'android') return config?.playStoreUrl || null;
  if (platform === 'ios') return config?.appStoreUrl || null;
  return null;
}

/* ── Remembering the choice ───────────────────────────────────────────── */

// Someone who has said "always use the browser" should not be asked again on
// the next assessment. Stored per-device; absent storage simply means asking.
const PREFERENCE_KEY = 'ai4recruit_open_preference';

export function readOpenPreference() {
  try {
    const value = localStorage.getItem(PREFERENCE_KEY);
    return value === 'app' || value === 'web' ? value : null;
  } catch {
    return null;
  }
}

export function saveOpenPreference(value) {
  try {
    if (value === 'app' || value === 'web') localStorage.setItem(PREFERENCE_KEY, value);
    else localStorage.removeItem(PREFERENCE_KEY);
  } catch { /* private mode — the chooser just asks again next time */ }
}
