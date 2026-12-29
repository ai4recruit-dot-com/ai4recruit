// The people who sign in on a client's address, kept in the client database.
//
// Two databases, two things:
//   main     the customer account: the licence, and the name the client's
//            assessments are filed under. Only the super admin deals with it.
//   client   the logins: an email and password for the admin panel or for the
//            recruiter panel. They work on this client's address and nowhere
//            else, so the same email may also be a customer on our own site.
//
// The super admin makes them; there is no sign-up on a client's address.
// Until a role has a login of its own, the customer account opens that panel,
// so a domain that was already working keeps working.

import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { env } from '../../config/env.js';
import { redis, store, norm, withLock } from '../../data/store.js';
import { runForDeployment } from '../../data/tenant.js';
import { HttpError } from '../../shared/validate.js';
import { BCRYPT_COST, compareDummyPassword } from '../identity/password.js';
import { updateDeployment } from './deployments.js';

export const LOGIN_ROLES = ['admin', 'recruiter'];
const MAX_LOGINS = 100;
const keyOf = (deploymentId) => `client-logins:${deploymentId}`;

/** Every login of one client, password hashes included: never send this out. */
export async function readLogins(deployment) {
  if (!env.clientDatabaseUrl) return [];
  return runForDeployment(deployment, async () => (await redis.get(keyOf(deployment.id))) || []);
}

const publicLogin = ({ id, role, email, name, createdAt, lastLoginAt }) => (
  { id, role, email, name, createdAt, lastLoginAt: lastLoginAt || null });

export const listLogins = async (deployment) => (await readLogins(deployment)).map(publicLogin);

/** Who runs this client's admin panel, for a notice that something waits there. */
export async function adminEmails(deployment) {
  const admins = (await readLogins(deployment)).filter(l => l.role === 'admin').map(l => l.email);
  return admins.length ? admins : [deployment.ownerEmail].filter(Boolean);
}

/** Reads, changes and writes the list under a lock. `change` gets the array and may throw. */
async function changeLogins(deployment, change) {
  if (!env.clientDatabaseUrl) {
    throw new HttpError(409, 'The client database is not connected. Set CLIENT_DATABASE_URL and CLIENT_DIRECT_URL on the API server first.', { code: 'NO_CLIENT_DATABASE' });
  }
  return runForDeployment(deployment, () => withLock(keyOf(deployment.id), async () => {
    const logins = (await redis.get(keyOf(deployment.id))) || [];
    const result = change(logins);
    await redis.set(keyOf(deployment.id), logins);
    return result;
  }));
}

/**
 * The customer account of a client that has none yet. It has no licence and no
 * trial, so it is read-only until the super admin sets the dates, and a
 * password nobody knows, because nobody signs in with it.
 */
export function newClientAccount({ email, name, company, passwordHash, by, now }) {
  return {
    email: norm(email),
    name,
    companyName: company,
    passwordHash,
    plan: 'free',
    createdAt: now,
    trialStartedAt: now,
    trialGranted: false,
    trialRefusedOn: null,
    trialRemindersSent: [],
    createdBy: by || null,
  };
}

async function ensureAccount(deployment, { email, name, by }) {
  if (deployment.ownerEmail && await store.getUser(deployment.ownerEmail)) return deployment;
  await withLock(`user:${email}`, async () => {
    if (await store.getUser(email)) {
      throw new HttpError(409,
        `${email} is already a customer. If it is this client's account, choose it under Details and branding first, then create the login.`,
        { code: 'ACCOUNT_EXISTS' });
    }
    await store.saveUser(newClientAccount({
      email,
      name: name || deployment.clientName,
      company: deployment.clientName,
      passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), BCRYPT_COST),
      by,
      now: new Date().toISOString(),
    }));
  });
  return updateDeployment(deployment.id, { ownerEmail: email }, { by });
}

/** Returns { deployment, login }; the deployment changes when its account had to be created. */
export async function createLogin(deployment, { role, email: rawEmail, name, password }, { by } = {}) {
  const email = norm(rawEmail);
  const taken = (logins) => {
    if (logins.some(l => l.role === role && l.email === email)) {
      throw new HttpError(409, `${email} already has a ${role} login here. Set a new password for it instead.`, { code: 'LOGIN_EXISTS' });
    }
    if (logins.length >= MAX_LOGINS) throw new HttpError(409, `A client can have at most ${MAX_LOGINS} logins.`, { code: 'TOO_MANY' });
  };
  // Before anything is created, and again under the lock.
  taken(await readLogins(deployment));
  if (!env.clientDatabaseUrl) await changeLogins(deployment, () => {});

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const linked = await ensureAccount(deployment, { email, name, by });
  const login = await changeLogins(linked, (logins) => {
    taken(logins);
    const now = new Date().toISOString();
    const created = {
      id: crypto.randomUUID(), role, email, name: name || deployment.clientName, passwordHash,
      passwordChangedAt: null, createdAt: now, createdBy: by || null, lastLoginAt: null,
    };
    logins.push(created);
    return created;
  });
  return { deployment: linked, login: publicLogin(login) };
}

/** Applies `fields` to every login `match` picks. Returns the changed ones. */
async function patchLogins(deployment, match, fields) {
  return changeLogins(deployment, (logins) => {
    const hit = logins.filter(match);
    hit.forEach(l => Object.assign(l, fields));
    return hit.map(l => ({ ...l }));
  });
}

/** Sets a new password and ends the sessions opened with the old one. */
export async function setPassword(deployment, match, password) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  return patchLogins(deployment, match, { passwordHash, passwordChangedAt: new Date().toISOString() });
}

export const renameLogin = (deployment, id, name) => patchLogins(deployment, l => l.id === id, { name });

export async function removeLogin(deployment, id) {
  return changeLogins(deployment, (logins) => {
    const at = logins.findIndex(l => l.id === id);
    return at >= 0 && logins.splice(at, 1).length === 1;
  });
}

export async function removeAllLogins(deployment) {
  if (!env.clientDatabaseUrl) return;
  await runForDeployment(deployment, () => redis.del(keyOf(deployment.id)));
}

/**
 * Checks a sign-in for one role.
 *   { login }          right email and password
 *   { ownLogins }      false when the role has no logins, so the customer account is used
 */
export async function checkLogin(deployment, role, rawEmail, password) {
  const logins = (await readLogins(deployment)).filter(l => l.role === role);
  if (!logins.length) return { ownLogins: false, login: null };
  const found = logins.find(l => l.email === norm(rawEmail));
  if (!found) {
    await compareDummyPassword(password);
    return { ownLogins: true, login: null };
  }
  if (!(await bcrypt.compare(password, found.passwordHash))) return { ownLogins: true, login: null };
  // Not waited for: it takes four trips to the database and the sign-in does not need it.
  patchLogins(deployment, l => l.id === found.id, { lastLoginAt: new Date().toISOString() })
    .catch(err => console.warn('[client-login] last sign-in was not recorded:', err.message));
  return { ownLogins: true, login: found };
}

/**
 * Whether a session still stands, given the client's logins. A session of the
 * customer account ends as soon as the role has logins of its own.
 */
export function sessionLogin(logins, role, payload) {
  const ofRole = logins.filter(l => l.role === role);
  if (!payload.loginId) return { valid: ofRole.length === 0, login: null };
  const login = ofRole.find(l => l.id === payload.loginId) || null;
  const changedAt = login?.passwordChangedAt ? new Date(login.passwordChangedAt).getTime() : 0;
  return { valid: !!login && (payload.iat + 1) * 1000 > changedAt, login };
}

/* A reset link asked for on a client's address is stored in the main database
   with the others, under a name no customer email can have. */
export const resetSubject = (deploymentId, email) => `client:${deploymentId}:${norm(email)}`;
export function emailFromReset(deploymentId, subject) {
  const prefix = resetSubject(deploymentId, '');
  return String(subject || '').startsWith(prefix) ? String(subject).slice(prefix.length) : null;
}

