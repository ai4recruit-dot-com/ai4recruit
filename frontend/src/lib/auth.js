import { storageKeys } from '../config/brand.js';

// Legacy keys from before the rename, so existing sessions are not logged out
// by the upgrade.
const LEGACY_TOKEN = 'hireiq_token';
const LEGACY_USER = 'hireiq_user';

function read(key, legacyKey) {
  try {
    return localStorage.getItem(key) ?? (legacyKey ? localStorage.getItem(legacyKey) : null);
  } catch {
    return null;
  }
}

export function getToken() {
  return read(storageKeys.token, LEGACY_TOKEN);
}

export function getUser() {
  try {
    const raw = read(storageKeys.user, LEGACY_USER);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Reads the exp claim without verifying — enough to avoid a doomed request. */
export function isTokenExpired(token = getToken()) {
  if (!token) return true;
  try {
    const [, payload] = token.split('.');
    const { exp } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    if (!exp) return false;
    return Date.now() >= exp * 1000;
  } catch {
    return false;
  }
}

export function isLoggedIn() {
  const token = getToken();
  return !!token && !isTokenExpired(token);
}

export function saveAuth(token, user) {
  try {
    localStorage.setItem(storageKeys.token, token);
    localStorage.setItem(storageKeys.user, JSON.stringify(user));
    localStorage.removeItem(LEGACY_TOKEN);
    localStorage.removeItem(LEGACY_USER);
  } catch { /* storage unavailable (private mode) — session stays in memory */ }
}

export function saveUser(user) {
  try {
    localStorage.setItem(storageKeys.user, JSON.stringify(user));
  } catch { /* ignore */ }
}

export function clearAuth() {
  try {
    localStorage.removeItem(storageKeys.token);
    localStorage.removeItem(storageKeys.user);
    localStorage.removeItem(LEGACY_TOKEN);
    localStorage.removeItem(LEGACY_USER);
  } catch { /* ignore */ }
}

/**
 * Kept for compatibility with the previous entry point. Auth headers are now
 * attached per-request by the api client rather than mutated onto a global
 * axios default, so there is nothing to initialise.
 */
export function initAuth() {}

// ── Candidate session tokens ────────────────────────────────────────────
// Scoped to one assessment and held in sessionStorage so closing the tab ends
// the attempt.

export function saveCandidateAuth(assessmentId, token, sessionId) {
  try {
    sessionStorage.setItem(storageKeys.candidateToken(assessmentId), token);
    sessionStorage.setItem(storageKeys.session(assessmentId), sessionId);
  } catch { /* ignore */ }
}

export function getCandidateToken(assessmentId) {
  try {
    return sessionStorage.getItem(storageKeys.candidateToken(assessmentId));
  } catch {
    return null;
  }
}

export function getCandidateSessionId(assessmentId) {
  try {
    return sessionStorage.getItem(storageKeys.session(assessmentId))
      ?? sessionStorage.getItem(`session_${assessmentId}`);
  } catch {
    return null;
  }
}

export function clearCandidateAuth(assessmentId) {
  try {
    sessionStorage.removeItem(storageKeys.candidateToken(assessmentId));
    sessionStorage.removeItem(storageKeys.session(assessmentId));
    sessionStorage.removeItem(`session_${assessmentId}`);
    sessionStorage.removeItem(`assessment_${assessmentId}`);
  } catch { /* ignore */ }
}
