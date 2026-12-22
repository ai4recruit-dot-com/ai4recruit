// What a read-only account is allowed to do, read from one place.
//
// The rule lives on the server (backend/middleware/accountStatus.js): an
// account whose licence has expired or been paused, or whose trial has ended,
// is read-only, never locked out. It signs in and reads everything it already
// has. What it cannot do is create: an assessment, a candidate invitation, an
// interview link, a topic, a new AI disclosure run.
//
// This module is the client's copy of that rule, and it is only ever a
// courtesy: it exists so the interface explains the restriction and stops
// offering buttons that would 403. The enforcement is the API's. Nothing here
// grants access, so a stale cache can at worst show a disabled button to
// someone who has just been reactivated - never the reverse.

import { useCallback, useEffect, useState } from 'react';
import { authAPI } from '../api.js';
import { getUser, saveUser, isLoggedIn } from './auth.js';

/** Reasons the server sends back, mapped to what the customer should do next. */
const REASON_COPY = {
  expired: {
    title: 'Your licence has expired',
    next: 'Renew the licence and everything switches back on straight away.',
  },
  suspended: {
    title: 'Your licence is paused',
    next: 'Contact us and we will resume it.',
  },
  'trial-ended': {
    title: 'Your trial has ended',
    next: 'Get a licence for your company and carry on from where you left off.',
  },
  'no-trial': {
    title: 'This account needs a licence',
    next: 'A trial was already used from this email, device or network. Contact us for a licence.',
  },
};

const FALLBACK = {
  title: 'This account is read-only',
  next: 'Contact us to renew the licence.',
};

/**
 * Derives the account's state from a stored user record.
 *
 * `subscription` is the snapshot the API has attached to every user payload
 * since the billing cycle landed. A record saved before that - or a payload
 * from an older API build - has no snapshot at all, and is read as active:
 * assuming the worst would lock out working accounts on a deploy skew.
 */
export function accountStatusOf(user = getUser()) {
  const snapshot = user?.subscription || null;
  const active = snapshot ? snapshot.accountActive !== false : true;
  const reason = snapshot?.statusReason || null;
  const copy = (reason && REASON_COPY[reason]) || FALLBACK;

  return {
    /** False when there is no snapshot to read - treat as active, but say so. */
    known: !!snapshot,
    active,
    /** The single flag every screen branches on. */
    readOnly: !active,
    status: snapshot?.accountStatus || 'active',
    reason,
    title: copy.title,
    nextStep: copy.next,
    /** The server's own sentence. Preferred over anything written here. */
    message: snapshot?.statusMessage || null,

    plan: user?.plan || 'free',
    licenceKind: snapshot?.licenceKind || null,
    renewsAt: snapshot?.renewsAt || null,
    graceEndsAt: snapshot?.graceEndsAt || null,
    daysRemaining: snapshot?.daysRemaining ?? null,
    daysOverdue: snapshot?.daysOverdue ?? 0,
    expired: !!snapshot?.expired,
    /** A running licence inside its last week - worth a reminder. */
    endingSoon: snapshot?.licenceKind === 'licensed' && active
      && snapshot?.daysRemaining !== null && snapshot?.daysRemaining !== undefined && snapshot.daysRemaining <= 7,
    inGrace: false,
  };
}

// One refresh per screen, not one per component. Several things on a page ask
// for this state at once (the shell's banner, a form's submit button, a row's
// delete icon), and each of them mounting its own GET /auth/me would be three
// identical requests for one answer.
const REFRESH_TTL_MS = 30_000;
let lastFetch = 0;
let inFlight = null;

function refreshUser({ force = false } = {}) {
  if (!isLoggedIn()) return Promise.resolve(getUser());
  if (inFlight) return inFlight;
  if (!force && Date.now() - lastFetch < REFRESH_TTL_MS) return Promise.resolve(getUser());

  inFlight = authAPI.me()
    .then(({ user }) => {
      // Persisted so the next screen starts from the truth rather than from
      // whatever the login response said several navigations ago.
      if (user) saveUser(user);
      lastFetch = Date.now();
      return user;
    })
    .catch(() => getUser())   // offline or 401 - the interceptor handles 401
    .finally(() => { inFlight = null; });

  return inFlight;
}

/**
 * The hook every recruiter screen uses.
 *
 * Returns immediately from the cached user so there is no flash of the wrong
 * state, then refreshes in the background. `reload` forces a re-read, which is
 * what a screen calls after something changes the account.
 */
export function useAccountStatus() {
  const [user, setUser] = useState(getUser);

  const reload = useCallback(() => refreshUser({ force: true }).then(setUser), []);

  useEffect(() => {
    let alive = true;
    refreshUser().then(next => { if (alive && next) setUser(next); });
    return () => { alive = false; };
  }, []);

  return { ...accountStatusOf(user), user, reload };
}

/**
 * Opens the help widget from anywhere.
 *
 * The widget owns its own open/closed state and has no props, so rather than
 * lifting that state up - which would mean touching every page that mounts it
 * - it listens for this event. A page with no widget mounted simply has
 * nothing listening, and the caller's fallback (a mailto) still applies.
 */
export const SUPPORT_OPEN_EVENT = 'ai4recruit:support-open';

export function openSupport() {
  try {
    window.dispatchEvent(new CustomEvent(SUPPORT_OPEN_EVENT));
    return true;
  } catch {
    return false;
  }
}
