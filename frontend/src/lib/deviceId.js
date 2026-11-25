// A stable-ish identifier for this browser, sent once at signup.
//
// The trial is five days per person. Nothing on a signup form identifies a
// person — a second email address takes thirty seconds — so the trial has to
// be attached to something that survives changing it. This is that something:
// the properties of the machine and browser, which stay the same when the
// email changes, when a new browser profile is opened, and when a VPN is
// switched on.
//
// What it is not
// --------------
// Not a tracking identifier, and not used as one. It is computed at signup,
// hashed on the server, compared against previous signups, and never read
// again. It is not sent on any other request, it is not stored in a cookie,
// and it carries nothing that identifies a person — no name, no address, no
// account.
//
// Not reliable on its own, either. Two identical laptops from the same
// corporate fleet produce the same value, and any of the inputs can be faked
// by someone who knows it is here. That is why the server treats it as one
// signal among three rather than as proof, and why a refused trial never
// blocks the signup itself.

const STORAGE_KEY = 'ai4recruit:device';

/** FNV-1a. Short, fast, and good enough for something the server re-hashes. */
function hash(input) {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Properties that describe the machine rather than the session.
 *
 * Screen geometry, timezone, language, platform and core count: stable across
 * restarts and across browser profiles on the same machine, and none of them
 * says anything about who is using it.
 */
function machineTraits() {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  const scr = typeof screen === 'undefined' ? {} : screen;

  let timezone = '';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    timezone = String(new Date().getTimezoneOffset());
  }

  return [
    scr.width || 0,
    scr.height || 0,
    scr.colorDepth || 0,
    // DevicePixelRatio separates a retina machine from a plain one of the same
    // logical size.
    typeof window === 'undefined' ? 0 : Math.round((window.devicePixelRatio || 1) * 100),
    timezone,
    nav.language || '',
    (nav.languages || []).join(','),
    nav.platform || '',
    nav.hardwareConcurrency || 0,
    nav.maxTouchPoints || 0,
    // The major browser, not the full string: a version bump should not look
    // like a new machine.
    String(nav.userAgent || '').replace(/[\d._]+/g, ''),
  ].join('|');
}

/**
 * The identifier for this browser.
 *
 * Kept in localStorage once computed, so that a browser update — which changes
 * the traits slightly — does not make a returning visitor look brand new. A
 * person who clears their storage gets a fresh value, which is the same as
 * having no fingerprint at all: the server falls back to its other signals.
 */
export function deviceFingerprint() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && stored.length >= 16) return stored;
  } catch {
    // Private mode, or storage blocked. Compute it fresh and do not persist.
  }

  const traits = machineTraits();
  // Two rounds over different slices, so the value is long enough for the
  // server's minimum and does not collapse to eight characters.
  const value = `${hash(traits)}${hash(traits.split('').reverse().join(''))}${hash(`${traits}:v1`)}`;

  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Nothing to do — the value still works for this one request.
  }

  return value;
}
