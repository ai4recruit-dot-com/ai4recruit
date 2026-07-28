import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { store } from '../store.js';
import { signRecruiterToken, requireAuth } from '../middleware/auth.js';
import { authLimiter, signupLimiter } from '../middleware/rateLimit.js';
import { asyncRoute, requireEmail, requireString, badRequest } from '../lib/validate.js';

const router = Router();

const MIN_PASSWORD = 8;

function publicUser(user) {
  return {
    email: user.email,
    name: user.name,
    plan: user.plan || 'free',
    createdAt: user.createdAt,
  };
}

// Deliberately no unauthenticated "does this user exist" endpoint. The previous
// POST /verify-user confirmed both account existence and password correctness
// without any credentials, which is a free enumeration and password-testing
// oracle. GET /me below covers the legitimate use with a token.

router.post('/signup', signupLimiter, asyncRoute(async (req, res) => {
  const name = requireString(req.body.name, 'Name', { min: 2, max: 80 });
  const email = requireEmail(req.body.email, 'work email');
  const password = requireString(req.body.password, 'Password', { min: MIN_PASSWORD, max: 200 });

  if (await store.userExists(email)) {
    return res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
  }

  const user = await store.saveUser({
    email,
    name,
    passwordHash: await bcrypt.hash(password, 12),
    plan: 'free',
    createdAt: new Date().toISOString(),
  });

  res.status(201).json({ token: signRecruiterToken(user), user: publicUser(user) });
}));

router.post('/login', authLimiter, asyncRoute(async (req, res) => {
  const email = requireEmail(req.body.email);
  const password = requireString(req.body.password, 'Password', { max: 200 });

  const user = await store.getUser(email);

  // Same message and comparable timing whether the account exists or the
  // password is wrong, so the response cannot be used to enumerate accounts.
  if (!user) {
    await bcrypt.compare(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin');
    return res.status(401).json({ error: 'That email and password combination is not correct.' });
  }

  if (!(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: 'That email and password combination is not correct.' });
  }

  await store.updateUser(email, (u) => { u.lastLoginAt = new Date().toISOString(); });

  res.json({ token: signRecruiterToken(user), user: publicUser(user) });
}));

/** Confirms the caller's token is still good and returns fresh account state. */
router.get('/me', requireAuth, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });
  res.json({ user: publicUser(user) });
}));

router.patch('/me', requireAuth, asyncRoute(async (req, res) => {
  const name = requireString(req.body.name, 'Name', { min: 2, max: 80 });
  const updated = await store.updateUser(req.user.email, (u) => { u.name = name; });
  if (!updated) return res.status(404).json({ error: 'This account no longer exists.' });
  res.json({ token: signRecruiterToken(updated), user: publicUser(updated) });
}));

router.post('/change-password', authLimiter, requireAuth, asyncRoute(async (req, res) => {
  const currentPassword = requireString(req.body.currentPassword, 'Current password', { max: 200 });
  const newPassword = requireString(req.body.newPassword, 'New password', { min: MIN_PASSWORD, max: 200 });

  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw badRequest('Your current password is not correct.');
  }
  if (currentPassword === newPassword) {
    throw badRequest('Choose a password different from your current one.');
  }

  const hash = await bcrypt.hash(newPassword, 12);
  await store.updateUser(user.email, (u) => {
    u.passwordHash = hash;
    u.passwordChangedAt = new Date().toISOString();
  });

  res.json({ message: 'Password changed.' });
}));

export default router;
