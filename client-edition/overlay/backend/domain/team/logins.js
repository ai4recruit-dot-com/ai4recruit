// The people who can sign in: admins (the /admin panel) and recruiters (the
// /recruiter panel). An admin manages them on the Team page. The same email may
// have one login of each kind.

import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { redis, norm, withLock } from '../../data/store.js';
import { HttpError } from '../../shared/validate.js';
import { BCRYPT_COST, compareDummyPassword } from '../identity/password.js';

export const LOGIN_ROLES = ['admin', 'recruiter'];
export const MIN_PASSWORD = 8;
const MAX_LOGINS = 100;
const KEY = 'team:logins';

/** Every login, password hashes included: never send this out. */
export const readLogins = async () => (await redis.get(KEY)) || [];

const publicLogin = ({ id, role, email, name, createdAt, lastLoginAt }) => (
  { id, role, email, name, createdAt, lastLoginAt: lastLoginAt || null });

export const listLogins = async () => (await readLogins()).map(publicLogin);

/** Reads, changes and writes the list under a lock. `change` gets the array and may throw. */
function changeLogins(change) {
  return withLock(KEY, async () => {
    const logins = await readLogins();
    const result = change(logins);
    await redis.set(KEY, logins);
    return result;
  });
}

export async function createLogin({ role, email: rawEmail, name, password }, { by = null } = {}) {
  const email = norm(rawEmail);
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const login = await changeLogins((logins) => {
    if (logins.some(l => l.role === role && l.email === email)) {
      throw new HttpError(409, `${email} already has a ${role} login. Set a new password for it instead.`, { code: 'LOGIN_EXISTS' });
    }
    if (logins.length >= MAX_LOGINS) throw new HttpError(409, `There can be at most ${MAX_LOGINS} logins.`);
    const created = {
      id: crypto.randomUUID(), role, email, name: name || email.split('@')[0], passwordHash,
      passwordChangedAt: null, createdAt: new Date().toISOString(), createdBy: by, lastLoginAt: null,
    };
    logins.push(created);
    return created;
  });
  return publicLogin(login);
}

/** Applies `fields` to every login `match` picks. Returns the changed ones. */
function patchLogins(match, fields) {
  return changeLogins((logins) => {
    const hit = logins.filter(match);
    hit.forEach(l => Object.assign(l, fields));
    return hit.map(l => ({ ...l }));
  });
}

/** Sets a new password and ends the sessions opened with the old one. */
export async function setPassword(match, password) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  return patchLogins(match, { passwordHash, passwordChangedAt: new Date().toISOString() });
}

export const renameLogin = async (id, name) => (await patchLogins(l => l.id === id, { name }))[0] || null;

/** Removes a login. The last admin stays, or nobody could open the admin panel. */
export function removeLogin(id) {
  return changeLogins((logins) => {
    const at = logins.findIndex(l => l.id === id);
    if (at < 0) return false;
    if (logins[at].role === 'admin' && logins.filter(l => l.role === 'admin').length === 1) {
      throw new HttpError(409, 'This is the only admin. Add another admin before removing it.', { code: 'LAST_ADMIN' });
    }
    logins.splice(at, 1);
    return true;
  });
}

/** The login for a right email and password, otherwise null. */
export async function checkLogin(role, email, password) {
  const found = (await readLogins()).find(l => l.role === role && l.email === norm(email));
  if (!found) {
    await compareDummyPassword(password);
    return null;
  }
  if (!(await bcrypt.compare(password, found.passwordHash))) return null;
  await patchLogins(l => l.id === found.id, { lastLoginAt: new Date().toISOString() });
  return found;
}

/** The login a session belongs to, or null once it was removed or its password changed. */
export function sessionLogin(logins, role, payload) {
  const login = logins.find(l => l.role === role && l.id === payload?.loginId);
  if (!login) return null;
  const changedAt = login.passwordChangedAt ? new Date(login.passwordChangedAt).getTime() : 0;
  return (payload.iat + 1) * 1000 > changedAt ? login : null;
}
