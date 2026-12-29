// The admin panel on a client's own domain - mounted at /api/client-admin.
//
// Two different panels share the word "admin":
//
//   /api/admin          the super admin, on ai4recruit.com: every customer,
//                       licences, client domains.
//   /api/client-admin   one client's admin, on that client's address, e.g.
//                       www.example.com/ta/admin. Their candidates,
//                       licence, support, AI key and privacy requests, and
//                       nothing about any other company.
//
// The client's admin signs in with a login the super admin made for them, kept
// in the client database (domain/deployments/clientLogins.js). The token carries
// its own role, so it opens neither the super admin's endpoints nor the
// recruiter's, and every request checks again that the domain still belongs to
// that account. The account is in the main database, the candidates in the
// client one (data/tenant.js). In the code and the API a candidate is a
// "student", the name this panel first had for them.
//
// Nothing here creates hiring data: this panel reads it, answers privacy
// requests and holds the client's own AI key. When the licence ends it
// therefore keeps working as it is, and creating anything in the recruiter
// panel is refused by middleware/accountStatus.js until the super admin extends
// the licence. Answering a privacy request is a duty that does not end with it.

import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { env } from '../config/env.js';
import { store, norm } from '../data/store.js';
import { rateLimit } from '../middleware/rateLimit.js';
import {
  asyncRoute, requireEmail, requireString, requireInt, badRequest,
} from '../shared/validate.js';
import { compareDummyPassword } from '../domain/identity/password.js';
import { accountState } from '../domain/billing/billingCycle.js';
import { companyLabel } from '../domain/billing/customer.js';
import { getDeployment } from '../domain/deployments/deployments.js';
import { checkLogin, readLogins, sessionLogin } from '../domain/deployments/clientLogins.js';
import { runForDeployment } from '../data/tenant.js';
import { hiringStats, loadHiring } from '../domain/clientAdmin/hiring.js';
import { matchesStage, STAGES } from '../domain/clientAdmin/students.js';
import { aiKeyLimiter, clientAi } from './clientAiHandlers.js';
import { licencePage } from './billing.js';
import { privacyHandlers } from './privacy.js';

const ROLE = 'client-admin';
const router = Router();
const loginLimiter = rateLimit({ name: 'client-admin-login', max: 8, windowSeconds: 15 * 60 });

/** `user` is the client's customer account, `login` the person, if they have a login of their own. */
function adminView(user, deployment, login) {
  const state = accountState(user);
  return {
    email: (login || user).email,
    name: (login || user).name,
    company: companyLabel(user),
    clientName: deployment.clientName,
    // The dates are on the Licence page; only the super admin changes them.
    readOnly: !state.active,
    message: state.message || null,
  };
}

/**
 * POST /api/client-admin/login
 * Body: { email, password, deploymentId }
 */
router.post('/login', loginLimiter, asyncRoute(async (req, res) => {
  const email = norm(requireEmail(req.body?.email));
  const password = requireString(req.body?.password, 'Password', { max: 200 });
  const deploymentId = requireString(req.body?.deploymentId, 'Client domain', { max: 80 });

  const deployment = await getDeployment(deploymentId);
  const refused = () => res.status(401).json({ error: 'That email and password combination is not correct.' });

  const open = (user, login) => res.json({
    token: jwt.sign(
      { sub: user.email, email: user.email, name: (login || user).name, role: ROLE, deploymentId: deployment.id, ...(login ? { loginId: login.id } : {}) },
      env.jwtSecret,
      { expiresIn: env.adminSessionTtl },
    ),
    admin: adminView(user, deployment, login),
  });

  if (deployment) {
    const { ownLogins, login } = await checkLogin(deployment, 'admin', email, password);
    if (ownLogins) {
      const owner = login && await store.getUser(deployment.ownerEmail);
      return owner ? open(owner, login) : refused();
    }
  }

  // No admin login has been made yet: the linked customer account opens it.
  const user = await store.getUser(email);

  // One answer for a wrong password, an unknown account and an account that
  // belongs to another client, so none of them can be told apart.
  if (!user) {
    await compareDummyPassword(password);
    return refused();
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok || !deployment || norm(deployment.ownerEmail) !== email) return refused();

  return open(user, null);
}));

/** Verifies the session and loads the account and client domain it is for. */
const requireClientAdmin = asyncRoute(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return res.status(401).json({ error: 'Sign in to the admin panel to continue.', code: 'NO_TOKEN' });

  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Your admin session expired. Sign in again.', code: 'TOKEN_INVALID' });
  }
  if (payload.role !== ROLE) {
    return res.status(403).json({ error: 'This endpoint requires this site\'s admin account.', code: 'NOT_CLIENT_ADMIN' });
  }

  // Read together: the logins are in the other database.
  const [user, deployment, logins] = await Promise.all([
    store.getUser(payload.email), getDeployment(payload.deploymentId), readLogins({ id: payload.deploymentId }),
  ]);
  const session = deployment ? sessionLogin(logins, 'admin', payload) : { valid: false };
  // A customer account's own password change ends its own sessions, not its logins'.
  const changedAt = !payload.loginId && user?.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : 0;
  const valid = user && session.valid
    && norm(deployment.ownerEmail) === norm(payload.email)
    && (payload.iat + 1) * 1000 > changedAt;
  if (!valid) return res.status(401).json({ error: 'This admin session has ended. Sign in again.', code: 'SESSION_ENDED' });

  req.client = { user, deployment, login: session.login, email: norm(user.email) };
  // The token says which client this is, whatever the request's header said.
  runForDeployment(deployment, () => next());
});

router.use(requireClientAdmin);

/* ── Data ─────────────────────────────────────────────────────────────── */

router.get('/me', (req, res) => {
  res.json({ admin: adminView(req.client.user, req.client.deployment, req.client.login) });
});

router.get('/stats', asyncRoute(async (req, res) => {
  const { email } = req.client;
  const [stats, { students }] = await Promise.all([hiringStats(email), loadHiring(email)]);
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

  let { students: rows } = await loadHiring(req.client.email);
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

/** The licence as the super admin set it. Shown, not changed, here. */
router.get('/licence', (req, res) => {
  res.json(licencePage(req.client.user));
});

/** Support questions sent from this address or this account, and the answers. Never internal notes. */
router.get('/support', asyncRoute(async (req, res) => {
  const all = await store.listSupportQueries();
  const { deployment, email } = req.client;
  const mine = all.filter(q => q.deploymentId === deployment.id || norm(q.fromAccount) === email);
  res.json({
    data: mine.map(q => ({
      id: q.id, name: q.name, email: q.email, subject: q.subject, message: q.message, status: q.status, createdAt: q.createdAt,
      replies: (q.replies || []).map(r => ({ at: r.at, body: r.body })),
    })),
  });
}));

/* ── The client's own AI keys and what they have used ─────────────────── */

// Our own AI usage is never here. See clientAiHandlers.js.
const ai = (handler) => asyncRoute((req, res) => handler(req, res, {
  deployment: req.client.deployment, by: (req.client.login || req.client.user).email,
}));

router.get('/ai', ai(clientAi.view));
router.patch('/ai', ai(clientAi.update));
router.put('/ai/key', aiKeyLimiter, ai(clientAi.saveKey));
router.delete('/ai/key/:provider', ai(clientAi.removeKey));

/* ── Personal data requests made on this client's address ─────────────── */

const privacy = privacyHandlers(req => ({
  deployment: req.client.deployment, by: (req.client.login || req.client.user).email,
}));

router.get('/privacy', privacy.list);
router.get('/privacy/:id', privacy.get);
router.patch('/privacy/:id', privacy.update);
router.post('/privacy/:id/erase', privacy.erase);
router.post('/privacy/:id/send-summary', privacy.sendSummary);

export default router;
