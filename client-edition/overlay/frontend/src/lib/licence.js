// Whether this site has a running licence. Without one it is read-only: people
// can sign in, open and download everything, but nothing new can be created.

import { useEffect, useState } from 'react';
import { authAPI } from '../api.js';
import { getUser, saveUser, isLoggedIn } from './auth.js';

const TITLES = {
  missing: 'No licence key is installed',
  invalid: 'The licence key is not valid',
  'not-started': 'The licence has not started yet',
  expired: 'The licence has ended',
};
const REMIND_DAYS = 30;

export function licenceStatus(licence) {
  const readOnly = !!licence && !licence.active;
  return {
    readOnly,
    title: TITLES[licence?.reason] || 'This site is read-only',
    message: licence?.message || null,
    startsAt: licence?.startsAt || null,
    endsAt: licence?.endsAt || null,
    daysRemaining: licence?.daysRemaining ?? null,
    endingSoon: !!licence?.active && licence.daysRemaining <= REMIND_DAYS,
    renewal: licence?.renewal || null,
  };
}

const REFRESH_MS = 30_000;
let lastFetch = 0;
let inFlight = null;

function refreshUser() {
  if (!isLoggedIn() || Date.now() - lastFetch < REFRESH_MS) return Promise.resolve(getUser());
  inFlight ||= authAPI.me()
    .then(({ user }) => {
      if (user) saveUser(user);
      lastFetch = Date.now();
      return user;
    })
    .catch(() => getUser())
    .finally(() => { inFlight = null; });
  return inFlight;
}

/** The licence as the signed-in recruiter's account last reported it. */
export function useLicence() {
  const [user, setUser] = useState(getUser);
  useEffect(() => {
    let alive = true;
    refreshUser().then(next => { if (alive && next) setUser(next); });
    return () => { alive = false; };
  }, []);
  return licenceStatus(user?.licence);
}

export const licenceDay = (iso) => (iso
  ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  : '-');
