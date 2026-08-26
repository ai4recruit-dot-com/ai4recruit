import { storageKeys } from '../config/brand.js';

/**
 * Admin session storage.
 *
 * Deliberately separate from lib/auth.js rather than a flag on the same
 * record: an operator often has a recruiter account in the same browser for
 * testing, and sharing one key would make signing into the panel silently sign
 * them out of the product.
 */

export function getAdminToken() {
  try {
    return localStorage.getItem(storageKeys.adminToken);
  } catch {
    return null;
  }
}

export function getAdmin() {
  try {
    const raw = localStorage.getItem(storageKeys.admin);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Reads the exp claim without verifying — enough to skip a doomed request. */
export function isAdminTokenExpired(token = getAdminToken()) {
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

export function isAdminSignedIn() {
  const token = getAdminToken();
  return !!token && !isAdminTokenExpired(token);
}

export function saveAdminAuth(token, admin) {
  try {
    localStorage.setItem(storageKeys.adminToken, token);
    localStorage.setItem(storageKeys.admin, JSON.stringify(admin));
  } catch { /* storage unavailable (private mode) — session stays in memory */ }
}

export function clearAdminAuth() {
  try {
    localStorage.removeItem(storageKeys.adminToken);
    localStorage.removeItem(storageKeys.admin);
  } catch { /* ignore */ }
}
