// Admin panel API — mounted at /api/admin.
//
// The customer of AI4RECRUIT is the recruiter and the company they hire for.
// Candidates are the recruiter's data, not ours, so nothing in this file
// exposes a candidate name, email, answer or score. Assessment and interview
// figures appear only as counts, which is what an operator needs to see how a
// customer is using the product without reading the customer's hiring pipeline.
//
// Two auth paths, deliberately different:
//
//   POST /register  — gated on ADMIN_TOKEN from the environment. There is no
//                     self-serve admin signup and no UI for this; it is an API
//                     call made by someone who already holds the server secret.
//   POST /login     — ordinary credentials, checked against the admin record.

import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { store } from '../store.js';
import {
  signAdminToken, requireAdmin, requireAdminRegistrationToken,
} from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { asyncRoute, requireEmail, requireString, requireInt, badRequest } from '../lib/validate.js';
import { PLANS, planOf, assessmentAllowance, candidateAllowance } from '../lib/plans.js';
import { companyProfileOf, companyLabel, corporateDomain, profileCompleteness } from '../lib/customer.js';

const router = Router();

const MIN_PASSWORD = 10;   // stricter than the recruiter minimum: this is an operator account

const adminLoginLimiter = rateLimit({ name: 'admin-login', max: 8, windowSeconds: 15 * 60 });
const adminRegisterLimiter = rateLimit({ name: 'admin-register', max: 5, windowSeconds: 60 * 60 });

function publicAdmin(admin) {
  return {
    email: admin.email,
    name: admin.name,
    createdAt: admin.createdAt,
    lastLoginAt: admin.lastLoginAt || null,
  };
}

// ─────────────────────────────────────────────────────────────────────────
//  Auth
// ─────────────────────────────────────────────────────────────────────────

/**
 * POST /api/admin/register
 *
 * Requires: Authorization: Bearer <ADMIN_TOKEN>   (the value from .env)
 * Body:     { name, email, password }
 *
 * API-only by design — there is no registration screen in the panel, because
 * anything reachable from a browser is reachable by anyone who finds the URL.
 */
router.post('/register', adminRegisterLimiter, requireAdminRegistrationToken, asyncRoute(async (req, res) => {
  const name = requireString(req.body.name, 'Name', { min: 2, max: 80 });
  const email = requireEmail(req.body.email, 'admin email');
  const password = requireString(req.body.password, 'Password', { min: MIN_PASSWORD, max: 200 });

  if (await store.adminExists(email)) {
    return res.status(409).json({ error: 'An admin with this email already exists.', code: 'ADMIN_EXISTS' });
  }

  const admin = await store.saveAdmin({
    email,
    name,
    passwordHash: await bcrypt.hash(password, 12),
    createdAt: new Date().toISOString(),
    // Recorded so it is possible to answer "who created this admin, and when"
    // from the record alone.
    createdVia: 'admin-token',
  });

  console.log(`[admin] registered ${admin.email}`);

  // No session token is returned. Registration proves possession of the server
  // secret, not of the new account's password — signing in is a separate step.
  res.status(201).json({ admin: publicAdmin(admin), message: 'Admin registered. Sign in at /admin/login.' });
}));

/**
 * POST /api/admin/login
 * Body: { email, password }
 */
router.post('/login', adminLoginLimiter, asyncRoute(async (req, res) => {
  const email = requireEmail(req.body.email);
  const password = requireString(req.body.password, 'Password', { max: 200 });

  const admin = await store.getAdmin(email);

  // Same message and comparable timing whether the admin exists or the password
  // is wrong, so this cannot be used to discover which addresses are admins.
  if (!admin) {
    await bcrypt.compare(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin');
    return res.status(401).json({ error: 'That email and password combination is not correct.' });
  }
  if (!(await bcrypt.compare(password, admin.passwordHash))) {
    return res.status(401).json({ error: 'That email and password combination is not correct.' });
  }

  await store.updateAdmin(email, (a) => { a.lastLoginAt = new Date().toISOString(); });

  res.json({ token: signAdminToken(admin), admin: publicAdmin(admin) });
}));

/** Confirms the session is still good. The panel calls this before rendering. */
router.get('/me', requireAdmin, asyncRoute(async (req, res) => {
  const admin = await store.getAdmin(req.admin.email);
  if (!admin) return res.status(401).json({ error: 'This admin account no longer exists.' });
  res.json({ admin: publicAdmin(admin) });
}));

// Everything below is admin-only.
router.use(requireAdmin);

// ─────────────────────────────────────────────────────────────────────────
//  Customers
// ─────────────────────────────────────────────────────────────────────────

/**
 * Flattens a stored user into the row the panel renders.
 *
 * Assessments and interviews are counted, never listed: an operator needs to
 * know how much a customer is using the product, not who they are hiring.
 */
function customerRow(user) {
  const plan = planOf(user);
  const assessments = assessmentAllowance(user);
  const candidates = candidateAllowance(user);

  return {
    email: user.email,
    name: user.name,
    company: companyLabel(user),
    domain: corporateDomain(user.email),
    ...companyProfileOf(user),
    plan: plan.id,
    planName: plan.name,
    planActivatedAt: user.planActivatedAt || null,
    planProvider: user.planProvider || null,
    createdAt: user.createdAt || null,
    lastLoginAt: user.lastLoginAt || null,
    usage: {
      assessmentsCreated: Number(user.usage?.assessmentsCreated) || 0,
      freeAssessmentsUsed: assessments.used,
      freeAssessmentsRemaining: assessments.unlimited ? null : assessments.remaining,
      candidatesThisMonth: candidates.used,
      candidateLimit: candidates.unlimited ? null : candidates.limit,
    },
    profileCompleteness: profileCompleteness(user),
    // A paying customer is the one an operator scans for first.
    isPaying: plan.id !== 'free',
  };
}

const SORTS = {
  createdAt: (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
  lastLoginAt: (a, b) => new Date(b.lastLoginAt || 0) - new Date(a.lastLoginAt || 0),
  name: (a, b) => String(a.name || '').localeCompare(String(b.name || '')),
  company: (a, b) => String(a.company || '~').localeCompare(String(b.company || '~')),
  plan: (a, b) => (b.isPaying - a.isPaying) || String(a.plan).localeCompare(String(b.plan)),
  assessments: (a, b) => b.usage.assessmentsCreated - a.usage.assessmentsCreated,
};

/**
 * GET /api/admin/customers
 *
 * Query: page, pageSize, q, plan, sort, order, hasCompany
 *
 * Filtering and sorting happen here rather than in the client, so the page the
 * browser receives is the page it renders — a client-side filter over a
 * server-side page silently hides matches that fall on other pages.
 */
router.get('/customers', asyncRoute(async (req, res) => {
  const page = req.query.page === undefined ? 1 : requireInt(req.query.page, 'page', { min: 1, max: 100_000 });
  const pageSize = req.query.pageSize === undefined ? 20 : requireInt(req.query.pageSize, 'pageSize', { min: 1, max: 100 });

  const q = String(req.query.q || '').trim().toLowerCase();
  const planFilter = req.query.plan ? String(req.query.plan) : null;
  if (planFilter && !PLANS[planFilter]) throw badRequest(`plan must be one of: ${Object.keys(PLANS).join(', ')}`);

  const sortKey = String(req.query.sort || 'createdAt');
  if (!SORTS[sortKey]) throw badRequest(`sort must be one of: ${Object.keys(SORTS).join(', ')}`);
  const order = req.query.order === 'asc' ? 'asc' : 'desc';

  const users = await store.getAllUsers();
  let rows = users.map(customerRow);

  if (q) {
    rows = rows.filter(r =>
      String(r.email).toLowerCase().includes(q) ||
      String(r.name || '').toLowerCase().includes(q) ||
      String(r.company || '').toLowerCase().includes(q) ||
      String(r.industry || '').toLowerCase().includes(q) ||
      String(r.country || '').toLowerCase().includes(q)
    );
  }
  if (planFilter) rows = rows.filter(r => r.plan === planFilter);
  if (req.query.hasCompany === 'true') rows = rows.filter(r => !!r.companyName);
  if (req.query.hasCompany === 'false') rows = rows.filter(r => !r.companyName);

  rows.sort(SORTS[sortKey]);
  // Every comparator is written newest/highest first, so ascending is the
  // reverse rather than a second set of comparators to keep in step.
  if (order === 'asc') rows.reverse();

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  // A page beyond the end returns the last page rather than an empty table —
  // narrowing a filter while on page 9 should not look like "no results".
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;

  res.json({
    data: rows.slice(start, start + pageSize),
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
      hasPrev: safePage > 1,
      hasNext: safePage < totalPages,
      // 1-based inclusive range, for the "Showing 21–40 of 137" line.
      from: total === 0 ? 0 : start + 1,
      to: Math.min(start + pageSize, total),
    },
    filters: { q: q || null, plan: planFilter, sort: sortKey, order, hasCompany: req.query.hasCompany || null },
  });
}));

/**
 * GET /api/admin/customers/:email
 *
 * One customer in full. Assessment and interview activity is summarised —
 * titles and counts — with no candidate identity anywhere in the payload.
 */
router.get('/customers/:email', asyncRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const user = await store.getUser(email);
  if (!user) return res.status(404).json({ error: 'No customer with that email.' });

  const [assessments, interviews] = await Promise.all([
    store.getAssessmentsByRecruiter(email),
    store.getInterviews(email),
  ]);

  const sessions = assessments.flatMap(a => a.sessions || []);

  res.json({
    customer: customerRow(user),
    planHistory: user.planHistory || [],
    activity: {
      assessments: assessments.length,
      interviews: interviews.length,
      // Candidate counts only — never who they were.
      candidateSessions: sessions.length,
      completedSessions: sessions.filter(s => s.status === 'completed').length,
      lastAssessmentAt: assessments[0]?.createdAt || null,
      lastInterviewAt: interviews[0]?.createdAt || null,
    },
    // The customer's own catalogue of work, by title. No candidate data.
    recentAssessments: assessments.slice(0, 10).map(a => ({
      id: a.id,
      position: a.position,
      createdAt: a.createdAt,
      topicCount: (a.topics || []).length,
      sessionCount: (a.sessions || []).length,
      completedCount: (a.sessions || []).filter(s => s.status === 'completed').length,
    })),
  });
}));

// ─────────────────────────────────────────────────────────────────────────
//  Overview
// ─────────────────────────────────────────────────────────────────────────

/**
 * GET /api/admin/stats
 *
 * The dashboard header. Computed from the same records the customer list
 * reads, so the totals and the table can never disagree.
 */
router.get('/stats', asyncRoute(async (req, res) => {
  const users = await store.getAllUsers();
  const rows = users.map(customerRow);

  const now = Date.now();
  const within = (iso, days) => iso && (now - new Date(iso).getTime()) <= days * 86_400_000;

  const byPlan = Object.fromEntries(Object.keys(PLANS).map(id => [id, 0]));
  for (const r of rows) byPlan[r.plan] = (byPlan[r.plan] || 0) + 1;

  // Monthly recurring revenue in paise, from the plan catalogue — the same
  // numbers the checkout charges, so this cannot drift from what was billed.
  const mrrPaise = rows.reduce((sum, r) => sum + (PLANS[r.plan]?.amount || 0), 0);

  const companies = new Set(rows.map(r => r.company).filter(Boolean));

  res.json({
    customers: {
      total: rows.length,
      paying: rows.filter(r => r.isPaying).length,
      newThisWeek: rows.filter(r => within(r.createdAt, 7)).length,
      newThisMonth: rows.filter(r => within(r.createdAt, 30)).length,
      activeThisWeek: rows.filter(r => within(r.lastLoginAt, 7)).length,
      // Never signed in since signing up — the ones onboarding lost.
      neverLoggedIn: rows.filter(r => !r.lastLoginAt).length,
      withCompanyDetails: rows.filter(r => r.companyName).length,
    },
    companies: { total: companies.size },
    plans: byPlan,
    revenue: {
      mrrPaise,
      mrrDisplay: `₹${(mrrPaise / 100).toLocaleString('en-IN')}`,
      currency: PLANS.growth.currency,
      arpuPaise: rows.length ? Math.round(mrrPaise / rows.length) : 0,
    },
    usage: {
      assessmentsCreated: rows.reduce((s, r) => s + r.usage.assessmentsCreated, 0),
      candidatesThisMonth: rows.reduce((s, r) => s + r.usage.candidatesThisMonth, 0),
    },
    // Free accounts that have spent all three assessments: the customers with a
    // concrete reason to upgrade today.
    upgradeReady: rows.filter(r => r.plan === 'free' && r.usage.freeAssessmentsRemaining === 0).length,
    generatedAt: new Date().toISOString(),
  });
}));

/** GET /api/admin/admins — who else can sign in here. */
router.get('/admins', asyncRoute(async (req, res) => {
  const admins = await store.listAdmins();
  res.json({ data: admins.map(publicAdmin), total: admins.length });
}));

export default router;
