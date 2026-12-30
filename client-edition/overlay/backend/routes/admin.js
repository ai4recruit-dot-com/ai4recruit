// The admin panel: numbers, candidates, the team's logins, the licence, help
// messages, AI usage and personal data requests. Mounted at /api/admin.

import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { env } from '../config/env.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireLicence } from '../middleware/licence.js';
import { asyncRoute, requireEmail, requireString, requireInt, badRequest } from '../shared/validate.js';
import { COMPANY_ID, getCompany, companyLabel } from '../domain/company/company.js';
import { licenceState } from '../domain/licence/licence.js';
import { codeVersion } from '../domain/licence/codeVersion.js';
import { hiringStats, loadHiring } from '../domain/admin/hiring.js';
import { matchesStage, STAGES } from '../domain/admin/students.js';
import {
  LOGIN_ROLES, MIN_PASSWORD, checkLogin, createLogin, listLogins, readLogins, removeLogin, sessionLogin, setPassword,
} from '../domain/team/logins.js';
import { PROVIDER_IDS, allProviders, defaultProvider } from '../services/llm.js';
import { ourUsage } from '../services/aiUsage.js';
import { adminPrivacyRouter } from './privacy.js';
import { adminSupportRouter } from './support.js';

const router = Router();
const loginLimiter = rateLimit({ name: 'admin-login', max: 8, windowSeconds: 15 * 60 });

const adminView = async (login) => ({
  email: login.email, name: login.name, company: companyLabel(await getCompany()), licence: licenceState(),
});
const signToken = (login) => jwt.sign(
  { sub: login.id, loginId: login.id, email: login.email, name: login.name, role: 'admin' },
  env.jwtSecret, { expiresIn: env.adminSessionTtl },
);

router.post('/login', loginLimiter, asyncRoute(async (req, res) => {
  const email = requireEmail(req.body?.email);
  const password = requireString(req.body?.password, 'Password', { max: 200 });
  const login = await checkLogin('admin', email, password);
  if (!login) return res.status(401).json({ error: 'That email and password combination is not correct.' });
  return res.json({ token: signToken(login), admin: await adminView(login) });
}));

/* Everything below needs a signed-in admin. */
router.use(asyncRoute(async (req, res, next) => {
  const header = req.headers.authorization || '';
  let payload = null;
  try {
    payload = jwt.verify(header.startsWith('Bearer ') ? header.slice(7).trim() : '', env.jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Sign in to the admin panel to continue.', code: 'NO_TOKEN' });
  }
  if (payload.role !== 'admin') return res.status(403).json({ error: 'This needs an admin account.', code: 'NOT_ADMIN' });
  req.admin = sessionLogin(await readLogins(), 'admin', payload);
  if (!req.admin) return res.status(401).json({ error: 'This admin session has ended. Sign in again.', code: 'SESSION_ENDED' });
  return next();
}));

router.get('/me', asyncRoute(async (req, res) => {
  res.json({ admin: await adminView(req.admin) });
}));

router.get('/stats', asyncRoute(async (req, res) => {
  const [stats, { students }] = await Promise.all([hiringStats(COMPANY_ID), loadHiring(COMPANY_ID)]);
  res.json({
    ...stats,
    recentStudents: students.slice(0, 6).map(({ attempts, ...row }) => ({ ...row, position: attempts[0]?.position || null })),
  });
}));

/** Query: page, pageSize, q, stage */
router.get('/students', asyncRoute(async (req, res) => {
  const page = req.query.page === undefined ? 1 : requireInt(req.query.page, 'page', { min: 1, max: 100_000 });
  const pageSize = req.query.pageSize === undefined ? 20 : requireInt(req.query.pageSize, 'pageSize', { min: 1, max: 100 });
  const stage = req.query.stage ? String(req.query.stage) : '';
  if (stage && !STAGES.includes(stage)) throw badRequest(`stage must be one of: ${STAGES.join(', ')}`);
  const q = String(req.query.q || '').trim().toLowerCase();

  let { students: rows } = await loadHiring(COMPANY_ID);
  if (q) {
    rows = rows.filter(r => r.email.includes(q) || r.name.toLowerCase().includes(q)
      || r.attempts.some(a => String(a.position).toLowerCase().includes(q)));
  }
  const counts = { all: rows.length };
  for (const s of STAGES) counts[s] = rows.filter(r => matchesStage(r, s)).length;
  rows = rows.filter(r => matchesStage(r, stage));

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  res.json({
    data: rows.slice(start, start + pageSize),
    counts,
    pagination: {
      page: safePage, pageSize, total, totalPages,
      hasPrev: safePage > 1, hasNext: safePage < totalPages,
      from: total ? start + 1 : 0, to: Math.min(start + pageSize, total),
    },
  });
}));

/* ── Licence and AI usage ─────────────────────────────────────────────── */

router.get('/licence', (req, res) => {
  res.json({ licence: licenceState(), code: codeVersion() });
});

const aiUsage = async () => ({ providers: await ourUsage.overview(allProviders(), await defaultProvider()) });

/** What each AI provider was used for, and what is left of the balance you entered. */
router.get('/ai', asyncRoute(async (req, res) => {
  res.json(await aiUsage());
}));

/** One change at a time: { defaultProvider } or { provider, enabled?, balanceUsd?, price? }. */
router.patch('/ai', asyncRoute(async (req, res) => {
  try {
    await ourUsage.update(req.body || {}, PROVIDER_IDS);
  } catch (err) {
    if (err.status === 400) throw badRequest(err.message);
    throw err;
  }
  res.json(await aiUsage());
}));

/* ── Team ─────────────────────────────────────────────────────────────── */

const readPassword = (req) => requireString(req.body?.password, 'Password', { min: MIN_PASSWORD, max: 200 });

router.get('/team', asyncRoute(async (req, res) => {
  res.json({ logins: await listLogins(), you: req.admin.id });
}));

/** Body: { role: 'admin' | 'recruiter', email, password, name? } */
router.post('/team', requireLicence, asyncRoute(async (req, res) => {
  const role = req.body?.role;
  if (!LOGIN_ROLES.includes(role)) throw badRequest(`role must be one of: ${LOGIN_ROLES.join(', ')}`);
  const email = requireEmail(req.body?.email);
  const name = req.body?.name ? requireString(req.body.name, 'Name', { min: 2, max: 80 }) : null;
  const login = await createLogin({ role, email, name, password: readPassword(req) }, { by: req.admin.email });
  res.status(201).json({ login, logins: await listLogins() });
}));

/** Body: { password }. Changing your own password keeps you signed in. */
router.put('/team/:id/password', asyncRoute(async (req, res) => {
  const [login] = await setPassword(l => l.id === req.params.id, readPassword(req));
  if (!login) return res.status(404).json({ error: 'That login no longer exists.' });
  return res.json({ logins: await listLogins(), ...(login.id === req.admin.id ? { token: signToken(login) } : {}) });
}));

router.delete('/team/:id', asyncRoute(async (req, res) => {
  if (req.params.id === req.admin.id) throw badRequest('You cannot remove your own login. Ask another admin to do it.');
  if (!(await removeLogin(req.params.id))) return res.status(404).json({ error: 'That login no longer exists.' });
  return res.json({ logins: await listLogins() });
}));

router.use('/privacy', adminPrivacyRouter);
router.use('/support', adminSupportRouter);

export default router;
