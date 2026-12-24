// The login a client's admin uses, made by the super admin.
//
// One account per client domain opens both of that client's panels:
// <address>/admin and the recruiter panel. It is an ordinary customer account
// in the main database, so its licence is managed like any other.
//
// Three cases, and only the first two do anything:
//   the linked account's own email   its password is replaced
//   an email nobody uses             the account is created and linked
//   another customer's email         refused: this must never be a way to
//                                    change some other company's password

import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';
import { store, norm, withLock } from '../../data/store.js';
import { runForDeployment } from '../../data/tenant.js';
import { HttpError } from '../../shared/validate.js';
import { BCRYPT_COST } from '../identity/password.js';
import { hiringStats } from '../clientAdmin/hiring.js';
import { updateDeployment } from './deployments.js';

/** Which of the three cases an email is. */
export function loginAction({ email, ownerEmail, exists }) {
  if (!exists) return 'create';
  return norm(email) === norm(ownerEmail) ? 'reset' : 'refuse';
}

/**
 * The new account. It has no licence and no trial, so it can sign in and look
 * around but create nothing until the super admin sets the licence dates.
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

/** Assessments and the rest are filed under the account's email, so a client that has some keeps its account. */
async function refuseIfInUse(deployment) {
  if (!deployment.ownerEmail || !env.clientDatabaseUrl) return;
  const s = await runForDeployment(deployment, () => hiringStats(deployment.ownerEmail));
  if (s.assessments.total + s.jobs.total + s.interviews.total + s.offers.total === 0) return;
  throw new HttpError(409,
    `${deployment.clientName} already has assessments or jobs under ${deployment.ownerEmail}, and a new email would not see them. Set a new password for ${deployment.ownerEmail} instead.`,
    { code: 'ACCOUNT_IN_USE' });
}

/** Returns { deployment, created }, with the deployment linked to the account. */
export async function setClientLogin(deployment, { email: rawEmail, password, name }, { by } = {}) {
  const email = norm(rawEmail);
  const action = loginAction({ email, ownerEmail: deployment.ownerEmail, exists: !!(await store.getUser(email)) });

  if (action === 'refuse') {
    throw new HttpError(409,
      `${email} is already another customer's account, so its password cannot be set here. Use a different email.`,
      { code: 'ACCOUNT_EXISTS' });
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const now = new Date().toISOString();

  if (action === 'reset') {
    await store.updateUser(email, (u) => {
      u.passwordHash = passwordHash;
      u.passwordChangedAt = now; // ends the sessions opened with the old one
    });
    return { deployment, created: false };
  }

  await refuseIfInUse(deployment);
  await withLock(`user:${email}`, async () => {
    if (await store.getUser(email)) {
      throw new HttpError(409, `An account for ${email} was created just now. Reload the page.`, { code: 'ACCOUNT_EXISTS' });
    }
    await store.saveUser(newClientAccount({
      email, name: name || deployment.clientName, company: deployment.clientName, passwordHash, by, now,
    }));
  });
  return { deployment: await updateDeployment(deployment.id, { ownerEmail: email }, { by }), created: true };
}
