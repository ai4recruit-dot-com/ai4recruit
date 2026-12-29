// Admin panel API - mounted at /api/admin.
//
// The customer of AI4RECRUIT is the recruiter and the company they hire for.
// Candidates are the recruiter's data, not ours, so nothing in this file
// exposes a candidate name, email, answer or score. Assessment and interview
// figures appear only as counts, which is what an operator needs to see how a
// customer is using the product without reading the customer's hiring pipeline.
//
// Two auth paths, deliberately different:
//
//   POST /register  - gated on ADMIN_TOKEN from the environment. There is no
//                     self-serve admin signup and no UI for this; it is an API
//                     call made by someone who already holds the server secret.
//   POST /login     - ordinary credentials, checked against the admin record.

import bcrypt from 'bcryptjs';
import { compareDummyPassword } from '../domain/identity/password.js';
import { Router } from 'express';
import { store } from '../data/store.js';
import {
  signAdminToken, requireAdmin, requireAdminRegistrationToken,
} from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { asyncRoute, requireEmail, requireString, requireInt, optionalString, badRequest, escapeHtml } from '../shared/validate.js';
import { assessmentAllowance, candidateAllowance } from '../domain/billing/plans.js';
import {
  companyProfileOf, billingProfileOf, companyLabel, corporateDomain, profileCompleteness,
} from '../domain/billing/customer.js';
import { accountState, subscriptionSnapshot } from '../domain/billing/billingCycle.js';
import { licenceState, DEFAULT_TRIAL_ROLE_LIMIT, TRIAL_HOURS, LICENCE_TERM_MONTHS } from '../domain/licence/licence.js';
import {
  adminLicenceView, countOpenings, setLicence, setTrialRoleLimit, renewLicence, sendLicenceNotice,
  LicenceError,
} from '../domain/licence/licenceService.js';
import { runDunningSweep } from '../jobs/dunning.js';
import { summarise as diagnoseConfig } from '../config/configDoctor.js';
import { env } from '../config/env.js';
import { allProviders, defaultProvider, PROVIDER_IDS } from '../services/llm.js';
import { usageOverview, updateAiSettings } from '../services/aiUsage.js';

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
 * API-only by design - there is no registration screen in the panel, because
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
  // secret, not of the new account's password - signing in is a separate step.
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
    await compareDummyPassword(password);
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
const LICENCE_LABELS = {
  licensed: 'Licensed',
  trial: 'Trial',
  'no-trial': 'No licence',
  legacy: 'Legacy',
};

function customerRow(user, openings = 0) {
  const licence = licenceState(user);
  const assessments = assessmentAllowance(user);
  const candidates = candidateAllowance(user);

  return {
    email: user.email,
    name: user.name,
    company: companyLabel(user),
    domain: corporateDomain(user.email),
    ...companyProfileOf(user),
    // Contact person, mobile and company address: what an operator needs to
    // answer a licence or activation query.
    ...billingProfileOf(user),
    // The licence kind stands where the plan used to; older panel code that
    // reads `plan` still gets a sensible value.
    plan: licence.kind,
    planName: LICENCE_LABELS[licence.kind] || licence.kind,
    createdAt: user.createdAt || null,
    lastLoginAt: user.lastLoginAt || null,
    usage: {
      assessmentsCreated: Number(user.usage?.assessmentsCreated) || 0,
      freeAssessmentsUsed: assessments.used,
      freeAssessmentsRemaining: assessments.unlimited ? null : assessments.remaining,
      openingsCreated: Math.max(Number(user.usage?.openingsCreated) || 0, openings),
      // On a trial: how many assessments, and how many jobs, it may create.
      trialLimit: assessments.limit,
      candidatesThisMonth: candidates.used,
      candidateLimit: candidates.unlimited ? null : candidates.limit,
    },
    profileCompleteness: profileCompleteness(user),
    isPaying: licence.kind === 'licensed',

    // ── Licence ──────────────────────────────────────────────────────────
    // What this company holds and until when. An account without a running
    // licence or trial is read-only, never locked out.
    licenceKind: licence.kind,
    licenceLabel: LICENCE_LABELS[licence.kind] || licence.kind,
    accountActive: licence.active,
    readOnly: !licence.active,
    statusReason: licence.reason,
    licenceStartsAt: licence.startsAt,
    licenceEndsAt: licence.endsAt,
    renewsAt: licence.kind === 'licensed' ? licence.endsAt : null,
    daysRemaining: licence.daysRemaining,
    hoursRemaining: licence.hoursRemaining,
    expired: licence.expired,
    suspended: licence.suspended,
    trialRoleLimit: licence.kind === 'trial' ? licence.roleLimit : (user.licence?.trialRoleLimit ?? null),
  };
}

/** One account's licence and row, with its job openings counted. */
async function licenceAndCustomer(user) {
  const openings = (await countOpenings([user.email]))[user.email];
  return { licence: adminLicenceView(user, { openings }), customer: customerRow(user, openings) };
}

const SORTS = {
  createdAt: (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
  lastLoginAt: (a, b) => new Date(b.lastLoginAt || 0) - new Date(a.lastLoginAt || 0),
  name: (a, b) => String(a.name || '').localeCompare(String(b.name || '')),
  company: (a, b) => String(a.company || '~').localeCompare(String(b.company || '~')),
  plan: (a, b) => (b.isPaying - a.isPaying) || String(a.plan).localeCompare(String(b.plan)),
  licence: (a, b) => String(a.licenceKind).localeCompare(String(b.licenceKind)),
  assessments: (a, b) => b.usage.assessmentsCreated - a.usage.assessmentsCreated,
  // Read-only accounts first - the ones a renewal call would help.
  status: (a, b) => (a.accountActive - b.accountActive)
    || new Date(b.licenceEndsAt || 0) - new Date(a.licenceEndsAt || 0),
  // Soonest licence end first, accounts with no end date last.
  renewsAt: (a, b) => new Date(a.renewsAt || '9999-12-31') - new Date(b.renewsAt || '9999-12-31'),
};

const STATUS_FILTERS = ['licensed', 'trial', 'expiring', 'read-only', 'legacy'];

/** The licence filters the panel offers above the customer table. */
function matchesStatus(row, filter) {
  if (filter === 'licensed') return row.licenceKind === 'licensed' && row.accountActive;
  if (filter === 'trial') return row.licenceKind === 'trial' && row.accountActive;
  // A running licence inside its last 30 days: time to send the renewal notice.
  if (filter === 'expiring') {
    return row.licenceKind === 'licensed' && row.accountActive
      && row.daysRemaining !== null && row.daysRemaining <= 30;
  }
  if (filter === 'read-only') return !row.accountActive;
  if (filter === 'legacy') return row.licenceKind === 'legacy';
  return true;
}

/**
 * GET /api/admin/customers
 *
 * Query: page, pageSize, q, plan, sort, order, hasCompany
 *
 * Filtering and sorting happen here rather than in the client, so the page the
 * browser receives is the page it renders - a client-side filter over a
 * server-side page silently hides matches that fall on other pages.
 */
router.get('/customers', asyncRoute(async (req, res) => {
  const page = req.query.page === undefined ? 1 : requireInt(req.query.page, 'page', { min: 1, max: 100_000 });
  const pageSize = req.query.pageSize === undefined ? 20 : requireInt(req.query.pageSize, 'pageSize', { min: 1, max: 100 });

  const q = String(req.query.q || '').trim().toLowerCase();
  const planFilter = req.query.plan ? String(req.query.plan) : null;

  const statusFilter = req.query.status ? String(req.query.status) : null;
  if (statusFilter && !STATUS_FILTERS.includes(statusFilter)) {
    throw badRequest(`status must be one of: ${STATUS_FILTERS.join(', ')}`);
  }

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

  // Counted before the status filter is applied, so each tab shows the number
  // of rows it would produce rather than the number left after it ran.
  const statusCounts = STATUS_FILTERS.reduce((acc, key) => {
    acc[key] = rows.filter(r => matchesStatus(r, key)).length;
    return acc;
  }, {});

  if (statusFilter) rows = rows.filter(r => matchesStatus(r, statusFilter));

  rows.sort(SORTS[sortKey]);
  // Every comparator is written newest/highest first, so ascending is the
  // reverse rather than a second set of comparators to keep in step.
  if (order === 'asc') rows.reverse();

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  // A page beyond the end returns the last page rather than an empty table -
  // narrowing a filter while on page 9 should not look like "no results".
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const shown = rows.slice(start, start + pageSize);
  const openings = await countOpenings(shown.map(r => r.email));

  res.json({
    data: shown.map(r => ({
      ...r, usage: { ...r.usage, openingsCreated: Math.max(r.usage.openingsCreated, openings[r.email]) },
    })),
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
    filters: {
      q: q || null, plan: planFilter, status: statusFilter,
      sort: sortKey, order, hasCompany: req.query.hasCompany || null,
    },
    statusCounts,
  });
}));

/**
 * GET /api/admin/customers/:email
 *
 * One customer in full. Assessment and interview activity is summarised -
 * titles and counts - with no candidate identity anywhere in the payload.
 */
router.get('/customers/:email', asyncRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const user = await store.getUser(email);
  if (!user) return res.status(404).json({ error: 'No customer with that email.' });

  const [assessments, interviews, views] = await Promise.all([
    store.getAssessmentsByRecruiter(email),
    store.getInterviews(email),
    licenceAndCustomer(user),
  ]);

  res.json({
    ...views,
    licenceDefaults: { trialHours: TRIAL_HOURS, trialRoleLimit: DEFAULT_TRIAL_ROLE_LIMIT, termMonths: LICENCE_TERM_MONTHS },
    planHistory: user.planHistory || [],
    // Who switched this account on or off, when, and why. The single most
    // useful thing on the page when someone calls asking why they are locked out.
    statusHistory: user.statusHistory || [],
    subscription: subscriptionSnapshot(user),
    activity: {
      assessments: assessments.length,
      interviews: interviews.length,
      // Candidate counts only - never who they were.
      candidateSessions: assessments.reduce((n, a) => n + (a.sessionCount || 0), 0),
      completedSessions: assessments.reduce((n, a) => n + (a.completedCount || 0), 0),
      lastAssessmentAt: assessments[0]?.createdAt || null,
      lastInterviewAt: interviews[0]?.createdAt || null,
    },
    // The customer's own catalogue of work, by title. No candidate data.
    recentAssessments: assessments.slice(0, 10).map(a => ({
      id: a.id,
      position: a.position,
      createdAt: a.createdAt,
      topicCount: (a.topics || []).length,
      sessionCount: a.sessionCount || 0,
      completedCount: a.completedCount || 0,
    })),
  });
}));

// ─────────────────────────────────────────────────────────────────────────
//  Licences
//
//  AI4RECRUIT is sold directly, company by company. An operator sets each
//  company's licence dates here - 12 months at a time - and renews it. The
//  app keeps no payment or invoice records; payment happens outside it.
//  Nothing is ever locked - an account without a running licence or trial is
//  read-only until it is renewed.
// ─────────────────────────────────────────────────────────────────────────

/** Turns a LicenceError into the right response; anything else propagates. */
function licenceRoute(handler) {
  return asyncRoute(async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof LicenceError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  });
}

const LICENCE_FILTERS = ['all', 'licensed', 'expiring', 'expired', 'suspended', 'trial', 'trial-ended', 'legacy'];

function matchesLicenceFilter(view, filter) {
  switch (filter) {
    case 'licensed': return view.kind === 'licensed' && view.active;
    case 'expiring': return view.kind === 'licensed' && view.active && view.daysRemaining !== null && view.daysRemaining <= 30;
    case 'expired': return view.kind === 'licensed' && view.reason === 'expired';
    case 'suspended': return view.kind === 'licensed' && view.reason === 'suspended';
    case 'trial': return view.kind === 'trial' && view.active;
    case 'trial-ended': return (view.kind === 'trial' && !view.active) || view.kind === 'no-trial';
    case 'legacy': return view.kind === 'legacy';
    default: return true;
  }
}

/**
 * GET /api/admin/licences
 *
 * Every company and where its licence stands, soonest to end first.
 * Query: q, filter (one of LICENCE_FILTERS)
 */
router.get('/licences', asyncRoute(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const filter = LICENCE_FILTERS.includes(req.query.filter) ? req.query.filter : 'all';

  const users = (await store.getAllUsers()).filter(u => u?.email);
  const openings = await countOpenings(users.map(u => u.email));
  let views = users.map(u => adminLicenceView(u, { openings: openings[u.email] }));

  if (q) {
    views = views.filter(v => String(v.email).toLowerCase().includes(q)
      || String(v.companyName || '').toLowerCase().includes(q)
      || String(v.name || '').toLowerCase().includes(q));
  }

  const counts = Object.fromEntries(LICENCE_FILTERS.map(f => [f, views.filter(v => matchesLicenceFilter(v, f)).length]));
  views = views.filter(v => matchesLicenceFilter(v, filter));

  // Soonest to end first; accounts with no end date last, newest first.
  views.sort((a, b) => {
    const ae = a.endsAt ? new Date(a.endsAt).getTime() : Infinity;
    const be = b.endsAt ? new Date(b.endsAt).getTime() : Infinity;
    if (ae !== be) return ae - be;
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });

  res.json({
    data: views.map(v => ({ ...v, history: v.history.slice(-8) })),
    counts,
    filter,
    defaults: { trialHours: TRIAL_HOURS, trialRoleLimit: DEFAULT_TRIAL_ROLE_LIMIT, termMonths: LICENCE_TERM_MONTHS },
  });
}));

/**
 * PUT /api/admin/customers/:email/licence
 * Body: { startsAt?, endsAt?, status?, trialRoleLimit?, notes?, notify? }
 *
 * Sets or edits the licence. A first licence defaults to one year from today.
 * status 'suspended' pauses it (the account becomes read-only); 'active'
 * resumes it.
 */
router.put('/customers/:email/licence', licenceRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const user = await setLicence(email, req.body || {}, { by: req.admin.email, notify: req.body?.notify === true });
  res.json({ ok: true, ...(await licenceAndCustomer(user)) });
}));

/**
 * POST /api/admin/customers/:email/licence/renew
 * Body: { notify? }
 *
 * Renews the licence for another 12 months: from its current end date while it
 * is still running, from today when there is none or it has lapsed. A paused
 * licence is resumed. No payment is recorded - that happens outside the app.
 */
router.post('/customers/:email/licence/renew', licenceRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const user = await renewLicence(email, { by: req.admin.email, notify: req.body?.notify === true });
  res.json({ ok: true, ...(await licenceAndCustomer(user)) });
}));

/**
 * POST /api/admin/customers/:email/licence/notice
 * Body: { message? }
 *
 * Emails the renewal notice now: the licence end date and who to contact.
 */
router.post('/customers/:email/licence/notice', licenceRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const message = optionalString(req.body?.message, 'Message', { max: 2000 });
  const result = await sendLicenceNotice(email, { message, by: req.admin.email });
  res.json({ ok: true, ...result });
}));

/**
 * PUT /api/admin/customers/:email/trial-limit
 * Body: { limit } - how many assessments, and how many jobs, this trial may create: 1 to 5.
 */
router.put('/customers/:email/trial-limit', licenceRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const user = await setTrialRoleLimit(email, req.body?.limit, { by: req.admin.email });
  res.json({ ok: true, ...(await licenceAndCustomer(user)) });
}));

/** POST /api/admin/licences/sweep - send any reminders that are due, now. */
router.post('/licences/sweep', asyncRoute(async (req, res) => {
  const summary = await runDunningSweep();
  res.json({ ok: true, summary });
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
/**
 * What is misconfigured on THIS deployment.
 *
 * Admin-only: the findings name environment variables and the hosts they point
 * at, which is not information for a customer. It reads configuration only, and
 * no secret value is ever included - only whether one is present and whether it
 * looks right.
 */
router.get('/config-check', (req, res) => {
  res.json(diagnoseConfig());
});

/**
 * Day-by-day new sign-ups, for the dashboard's chart.
 *
 * Query: from, to (YYYY-MM-DD, inclusive). Default: the last 30 days.
 *
 * Days are Indian calendar days (IST, UTC+5:30, no daylight saving), because
 * that is the calendar the business and its customers live on - a sign-up at
 * 1am IST belongs to that day, not to the previous UTC day. Every day in the
 * range is present, including the empty ones, so a chart never skips a date.
 * The same-length period before the range comes back too, for "vs previous".
 */
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;
const istDay = (iso) => {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10) : null;
};
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;

router.get('/stats/daily', asyncRoute(async (req, res) => {
  const today = istDay(new Date().toISOString());
  const to = req.query.to ? String(req.query.to) : today;
  const from = req.query.from
    ? String(req.query.from)
    : new Date(Date.parse(`${to}T00:00:00Z`) - 29 * DAY_MS).toISOString().slice(0, 10);
  if (!DAY_RE.test(from) || Number.isNaN(Date.parse(`${from}T00:00:00Z`))) throw badRequest('from must be a date like 2026-11-01');
  if (!DAY_RE.test(to) || Number.isNaN(Date.parse(`${to}T00:00:00Z`))) throw badRequest('to must be a date like 2026-11-30');

  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (end < start) throw badRequest('to must be on or after from');
  const span = Math.round((end - start) / DAY_MS) + 1;
  if (span > MAX_RANGE_DAYS) throw badRequest(`Pick a range of at most ${MAX_RANGE_DAYS} days`);

  const dates = Array.from({ length: span }, (_, i) => new Date(start + i * DAY_MS).toISOString().slice(0, 10));
  const prevFrom = new Date(start - span * DAY_MS).toISOString().slice(0, 10);
  const prevTo = new Date(start - DAY_MS).toISOString().slice(0, 10);
  const byDay = new Map(dates.map(d => [d, { date: d, signups: 0 }]));
  const previous = { signups: 0 };
  const inPrev = (d) => d >= prevFrom && d <= prevTo;

  const users = await store.getAllUsers();
  for (const u of users) {
    const d = istDay(u?.createdAt);
    const bucket = d && byDay.get(d);
    if (bucket) bucket.signups += 1;
    else if (d && inPrev(d)) previous.signups += 1;
  }

  const days = [...byDay.values()];
  res.json({
    from, to, timezone: 'Asia/Kolkata',
    days,
    totals: {
      signups: days.reduce((s, d) => s + d.signups, 0),
    },
    previous: { from: prevFrom, to: prevTo, ...previous },
  });
}));

/**
 * AI providers: which are configured, what each has used, and how much of the
 * balance the admin entered is left. Balances are estimates from metered
 * tokens - no provider tells an API key its remaining credit.
 */
router.get('/ai', asyncRoute(async (req, res) => {
  const providers = await usageOverview(allProviders(), await defaultProvider());
  res.json({ providers });
}));

/**
 * One change at a time: { defaultProvider } or
 * { provider, enabled?, balanceUsd?, price? }.
 */
router.patch('/ai', asyncRoute(async (req, res) => {
  try {
    await updateAiSettings(req.body || {}, PROVIDER_IDS);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    throw err;
  }
  const providers = await usageOverview(allProviders(), await defaultProvider());
  res.json({ providers });
}));

router.get('/stats', asyncRoute(async (req, res) => {
  const users = await store.getAllUsers();
  const rows = users.map(customerRow);

  const now = Date.now();
  const within = (iso, days) => iso && (now - new Date(iso).getTime()) <= days * 86_400_000;

  const companies = new Set(rows.map(r => r.company).filter(Boolean));
  const kind = (k) => rows.filter(r => r.licenceKind === k);
  const licensed = kind('licensed');
  const trials = kind('trial');

  res.json({
    customers: {
      total: rows.length,
      paying: licensed.length,
      newThisWeek: rows.filter(r => within(r.createdAt, 7)).length,
      newThisMonth: rows.filter(r => within(r.createdAt, 30)).length,
      activeThisWeek: rows.filter(r => within(r.lastLoginAt, 7)).length,
      // Never signed in since signing up - the ones onboarding lost.
      neverLoggedIn: rows.filter(r => !r.lastLoginAt).length,
      withCompanyDetails: rows.filter(r => r.companyName).length,
    },
    companies: { total: companies.size },
    usage: {
      assessmentsCreated: rows.reduce((s, r) => s + r.usage.assessmentsCreated, 0),
      candidatesThisMonth: rows.reduce((s, r) => s + r.usage.candidatesThisMonth, 0),
    },

    // ── Licences ─────────────────────────────────────────────────────────
    licences: {
      active: licensed.filter(r => r.accountActive).length,
      expiring30: licensed.filter(r => r.accountActive && r.daysRemaining !== null && r.daysRemaining <= 30).length,
      expiring7: licensed.filter(r => r.accountActive && r.daysRemaining !== null && r.daysRemaining <= 7).length,
      expired: licensed.filter(r => r.statusReason === 'expired').length,
      suspended: licensed.filter(r => r.statusReason === 'suspended').length,
      trialsRunning: trials.filter(r => r.accountActive).length,
      trialsEnded: trials.filter(r => !r.accountActive).length + kind('no-trial').length,
      legacy: kind('legacy').length,
      readOnly: rows.filter(r => !r.accountActive).length,
      trialHours: TRIAL_HOURS,
    },

    generatedAt: new Date().toISOString(),
  });
}));

/** GET /api/admin/admins - who else can sign in here. */
router.get('/admins', asyncRoute(async (req, res) => {
  const admins = await store.listAdmins();
  res.json({ data: admins.map(publicAdmin), total: admins.length });
}));

export default router;
