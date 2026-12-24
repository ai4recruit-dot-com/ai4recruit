// Recruiter sign-in on a client's own address. Mounted on /api/auth in front of
// routes/auth.js: on our own site every request passes straight through, and so
// does a client domain whose recruiter panel has no login of its own yet.
//
// The session token names the customer account in `email`, because that is what
// the assessments are filed under and whose licence counts, and the person in
// `loginId`. middleware/clientDomain.js checks the login on every request and
// refuses the token anywhere but on this client's address.

import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { env } from '../config/env.js';
import { store, norm } from '../data/store.js';
import { currentDeployment } from '../data/tenant.js';
import { authLimiter, rateLimit } from '../middleware/rateLimit.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncRoute, requireEmail, requireString, badRequest } from '../shared/validate.js';
import { readCompanyProfile } from '../domain/billing/customer.js';
import {
  checkLogin, readLogins, renameLogin, setPassword, resetSubject, emailFromReset,
} from '../domain/deployments/clientLogins.js';
import { publicUser, sendResetEmail, hashResetToken, RESET_TTL_SECONDS } from './auth.js';

const MIN_PASSWORD = 8;
const router = Router();
const WRONG = { error: 'That email and password combination is not correct.' };
const forgotLimiter = rateLimit({
  name: 'client-pw-forgot', max: 5, windowSeconds: 15 * 60,
  keyFn: (req) => norm(req.body?.email) || `ip:${req.ip || 'unknown'}`,
});
const resetLimiter = rateLimit({ name: 'client-pw-reset', max: 10, windowSeconds: 15 * 60 });

/** Runs `handler` on a client domain only. */
const onClient = (handler) => asyncRoute(async (req, res, next) => {
  const deployment = currentDeployment();
  return deployment ? handler(req, res, next, deployment) : next();
});
/** Skips a limiter on our own site, where routes/auth.js has its own. */
const limited = (limiter) => (req, res, next) => (currentDeployment() ? limiter(req, res, next) : next());

const asPerson = (owner, login) => ({ ...publicUser(owner), email: login.email, name: login.name });

function sign(owner, login, deployment) {
  return jwt.sign({
    sub: owner.email, email: owner.email, name: login.name, role: 'recruiter',
    deploymentId: deployment.id, loginId: login.id,
  }, env.jwtSecret, { expiresIn: '7d' });
}

router.post('/login', onClient(async (req, res, next, deployment) => {
  const email = requireEmail(req.body?.email);
  const password = requireString(req.body?.password, 'Password', { max: 200 });
  const refuse = () => res.status(401).json(WRONG);

  const probe = (await readLogins(deployment)).some(l => l.role === 'recruiter');
  // Only the linked customer account, checked by routes/auth.js. The answer is
  // the one a wrong password gets, so it does not say the account exists.
  if (!probe) return norm(email) === norm(deployment.ownerEmail) ? next() : refuse();

  return authLimiter(req, res, (err) => {
    if (err) return next(err);
    return (async () => {
      const { login } = await checkLogin(deployment, 'recruiter', email, password);
      const owner = login && await store.getUser(deployment.ownerEmail);
      if (!owner) return refuse();
      return res.json({ token: sign(owner, login, deployment), user: asPerson(owner, login) });
    })().catch(next);
  });
}));

/** The signed-in login, when this session belongs to one. */
const withLogin = (handler) => onClient(async (req, res, next, deployment) => {
  if (!req.clientLogin) return next();
  return requireAuth(req, res, () => handler(req, res, deployment, req.clientLogin).catch(next));
});

router.get('/me', withLogin(async (req, res, deployment, login) => {
  const owner = await store.getUser(req.user.email);
  if (!owner) return res.status(401).json({ error: 'This account no longer exists.' });
  return res.json({ user: asPerson(owner, login) });
}));

/** The name is the person's; the company details belong to the client's account. */
router.patch('/me', withLogin(async (req, res, deployment, login) => {
  const name = req.body.name === undefined ? null : requireString(req.body.name, 'Name', { min: 2, max: 80 });
  const company = readCompanyProfile(req.body);
  const hasCompany = Object.keys(company).length > 0;
  if (name === null && !hasCompany) throw badRequest('Send at least one field to update.');

  const owner = hasCompany
    ? await store.updateUser(req.user.email, (u) => { Object.assign(u, company); })
    : await store.getUser(req.user.email);
  if (!owner) return res.status(404).json({ error: 'This account no longer exists.' });
  const current = name === null ? login : (await renameLogin(deployment, login.id, name))[0] || login;
  return res.json({ token: sign(owner, current, deployment), user: asPerson(owner, current) });
}));

router.post('/change-password', limited(authLimiter), withLogin(async (req, res, deployment, login) => {
  const currentPassword = requireString(req.body.currentPassword, 'Current password', { max: 200 });
  const newPassword = requireString(req.body.newPassword, 'New password', { min: MIN_PASSWORD, max: 200 });
  if (!(await bcrypt.compare(currentPassword, login.passwordHash))) throw badRequest('Your current password is not correct.');
  if (currentPassword === newPassword) throw badRequest('Choose a password different from your current one.');
  await setPassword(deployment, l => l.id === login.id, newPassword);
  // The change ends every session of this login; this one goes on with a new token.
  const owner = await store.getUser(req.user.email);
  return res.json({ message: 'Password changed.', token: sign(owner, login, deployment), user: asPerson(owner, login) });
}));

router.post('/forgot-password', limited(forgotLimiter), onClient(async (req, res, next, deployment) => {
  const email = norm(requireEmail(req.body?.email));
  const logins = await readLogins(deployment);
  if (!logins.some(l => l.email === email)) {
    // The customer account can still reset while it opens one of the panels.
    const ownerUsesIt = email === norm(deployment.ownerEmail)
      && ['admin', 'recruiter'].some(role => !logins.some(l => l.role === role));
    if (ownerUsesIt) return next();
    return res.json({ message: 'If an account exists for that email, a reset link is on its way.' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  await store.savePasswordReset(hashResetToken(token), resetSubject(deployment.id, email), RESET_TTL_SECONDS);
  await sendResetEmail(email, token, { brandName: deployment.brand?.name || deployment.clientName });
  return res.json({ message: 'If an account exists for that email, a reset link is on its way.' });
}));

/** One email may open both panels; the link sets the password of both. */
router.post('/reset-password', limited(resetLimiter), onClient(async (req, res, next, deployment) => {
  const token = requireString(req.body?.token, 'Reset token', { max: 200 });
  const newPassword = requireString(req.body?.newPassword, 'New password', { min: MIN_PASSWORD, max: 200 });
  const tokenHash = hashResetToken(token);
  const record = await store.getPasswordReset(tokenHash);
  const email = emailFromReset(deployment.id, record?.email);
  if (!email) return next();

  const changed = await setPassword(deployment, l => l.email === email, newPassword);
  await store.clearPasswordReset(tokenHash);
  if (!changed.length) throw badRequest('This reset link is no longer valid. Request a new one.');
  const recruiter = changed.find(l => l.role === 'recruiter');
  const owner = recruiter && await store.getUser(deployment.ownerEmail);
  // An admin-only login has no recruiter session to be given: it signs in again.
  return res.json(owner ? { token: sign(owner, recruiter, deployment), user: asPerson(owner, recruiter) } : { signInAt: '/admin/login' });
}));

export default router;
