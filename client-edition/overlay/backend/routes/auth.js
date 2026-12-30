// Recruiter sign-in and account settings, and password reset for everyone.
// There is no sign-up: an admin creates logins on the Team page.

import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { env, isProd, primaryFrontendUrl } from '../config/env.js';
import { store, norm } from '../data/store.js';
import { signRecruiterToken, requireAuth } from '../middleware/auth.js';
import { authLimiter, rateLimit } from '../middleware/rateLimit.js';
import { asyncRoute, requireEmail, requireString, badRequest } from '../shared/validate.js';
import { sendEmail, emailShell, button } from '../services/mailer.js';
import {
  getCompany, updateCompany, companyProfileOf, companyLabel, readCompanyProfile, INDUSTRIES, COMPANY_SIZES,
} from '../domain/company/company.js';
import { checkLogin, readLogins, renameLogin, setPassword, MIN_PASSWORD } from '../domain/team/logins.js';
import { licenceState } from '../domain/licence/licence.js';

const RESET_TTL_SECONDS = 10 * 60;
const router = Router();

const forgotLimiter = rateLimit({
  name: 'pw-forgot', max: 5, windowSeconds: 15 * 60,
  keyFn: (req) => norm(req.body?.email) || `ip:${req.ip || 'unknown'}`,
});
const resetLimiter = rateLimit({ name: 'pw-reset', max: 10, windowSeconds: 15 * 60 });

// Only this hash is stored, so a copy of the database holds no working reset link.
const hashResetToken = (token) => crypto.createHmac('sha256', env.jwtSecret).update(String(token)).digest('hex');

function publicUser(company, login) {
  return {
    email: login.email,
    name: login.name,
    createdAt: login.createdAt,
    ...companyProfileOf(company),
    company: companyLabel(company),
    licence: licenceState(),
  };
}
const session = (company, login) => ({ token: signRecruiterToken(login), user: publicUser(company, login) });

router.post('/login', authLimiter, asyncRoute(async (req, res) => {
  const email = requireEmail(req.body?.email);
  const password = requireString(req.body?.password, 'Password', { max: 200 });
  const login = await checkLogin('recruiter', email, password);
  if (!login) return res.status(401).json({ error: 'That email and password combination is not correct.' });
  return res.json(session(await getCompany(), login));
}));

router.get('/me', requireAuth, asyncRoute(async (req, res) => {
  res.json({ user: publicUser(await getCompany(), req.login) });
}));

/** The name is the person's; the rest is the company's. */
router.patch('/me', requireAuth, asyncRoute(async (req, res) => {
  const name = req.body?.name === undefined ? null : requireString(req.body.name, 'Name', { min: 2, max: 80 });
  const profile = readCompanyProfile(req.body);
  const hasProfile = Object.keys(profile).length > 0;
  if (name === null && !hasProfile) throw badRequest('Send at least one field to update.');

  const company = hasProfile ? await updateCompany(profile) : await getCompany();
  const login = name === null ? req.login : await renameLogin(req.login.id, name);
  res.json(session(company, login || req.login));
}));

router.get('/profile-options', (req, res) => {
  res.json({ industries: INDUSTRIES, companySizes: COMPANY_SIZES });
});

router.post('/change-password', authLimiter, requireAuth, asyncRoute(async (req, res) => {
  const currentPassword = requireString(req.body?.currentPassword, 'Current password', { max: 200 });
  const newPassword = requireString(req.body?.newPassword, 'New password', { min: MIN_PASSWORD, max: 200 });
  if (!(await bcrypt.compare(currentPassword, req.login.passwordHash))) throw badRequest('Your current password is not correct.');
  if (currentPassword === newPassword) throw badRequest('Choose a password different from your current one.');
  await setPassword(l => l.id === req.login.id, newPassword);
  // Every other session of this login has ended; this one goes on with a new token.
  res.json({ message: 'Password changed.', ...session(await getCompany(), req.login) });
}));

router.post('/forgot-password', forgotLimiter, asyncRoute(async (req, res) => {
  const email = norm(requireEmail(req.body?.email));
  if ((await readLogins()).some(l => l.email === email)) {
    const token = crypto.randomBytes(32).toString('hex');
    await store.savePasswordReset(hashResetToken(token), email, RESET_TTL_SECONDS);
    const link = `${primaryFrontendUrl}/reset-password?token=${token}`;
    const result = await sendEmail({
      to: email,
      subject: `Reset your ${env.brandName} password`,
      html: emailShell(`
        <h2 style="margin-top:0">Reset your password</h2>
        <p>We received a request to reset the password for this account. This link is valid for 10 minutes and can be used once.</p>
        ${button(link, 'Choose a new password')}
        <p style="color:#6b7280;font-size:13px;margin-top:16px">If you did not ask for this, ignore this email. Your password will not change.</p>
      `),
    });
    if (!result.sent && !isProd) console.log(`\n[password-reset] Email is not configured. Reset link for ${email}:\n${link}\n`);
  }
  // The same answer either way, so it does not say which emails have a login.
  res.json({ message: 'If an account exists for that email, a reset link is on its way.' });
}));

/** One email may open both panels; the link sets the password of both. */
router.post('/reset-password', resetLimiter, asyncRoute(async (req, res) => {
  const token = requireString(req.body?.token, 'Reset token', { max: 200 });
  const newPassword = requireString(req.body?.newPassword, 'New password', { min: MIN_PASSWORD, max: 200 });
  const tokenHash = hashResetToken(token);
  const record = await store.getPasswordReset(tokenHash);
  if (!record) throw badRequest('This reset link is invalid or has expired. Request a new one.');
  const changed = await setPassword(l => l.email === record.email, newPassword);
  await store.clearPasswordReset(tokenHash);
  if (!changed.length) throw badRequest('This reset link is no longer valid. Request a new one.');
  const recruiter = changed.find(l => l.role === 'recruiter');
  res.json(recruiter ? session(await getCompany(), recruiter) : { signInAt: '/admin/login' });
}));

export default router;
