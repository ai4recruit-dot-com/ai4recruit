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
import { PLANS, planOf, assessmentAllowance, candidateAllowance } from '../domain/billing/plans.js';
import {
  companyProfileOf, billingProfileOf, companyLabel, corporateDomain, profileCompleteness,
} from '../domain/billing/customer.js';
import {
  accountState, subscriptionSnapshot, ACCOUNT_ACTIVE, ACCOUNT_INACTIVE, DEACTIVATION_REASONS,
} from '../domain/billing/billingCycle.js';
import { streamInvoicePdf } from '../pdf/invoicePdf.js';
import { summarise as diagnoseConfig } from '../config/configDoctor.js';
import { sendEmail, emailShell, button } from '../services/mailer.js';
import { env, primaryFrontendUrl } from '../config/env.js';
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
    // Contact person, mobile, company address and GSTIN: what an operator
    // needs to answer a billing or activation query.
    //
    // PAN is deliberately NOT here. taxProfileOf() exists for it and is only
    // spread into the owner's own payload - a tax identifier is not something
    // an operator browsing the customer list has a reason to read, and once it
    // is in this response it is in the panel, the logs and every screenshot.
    ...billingProfileOf(user),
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

    // ── Account state ────────────────────────────────────────────────────
    // Whether this customer can currently sign in, when their paid period ends
    // and how much they have actually paid us. The list is where an operator
    // notices a lockout, so it belongs on the row rather than one click in.
    ...(() => {
      const state = accountState(user);
      return {
        accountStatus: state.status,
        accountActive: state.active,
        statusReason: state.reason,
        statusChangedAt: state.deactivatedAt,
        statusChangedBy: state.deactivatedBy,
        statusNote: state.note,
        // True when the grace window has lapsed but the sweep has not written
        // it yet - the account is already refused at the door.
        pendingSuspension: state.derived,
        renewsAt: state.subscription.expiresAt,
        graceEndsAt: state.subscription.graceEndsAt,
        daysRemaining: state.subscription.daysRemaining,
        daysOverdue: state.subscription.daysOverdue,
        expired: state.subscription.expired,
        inGrace: state.subscription.inGrace,
        // Razorpay autopay: 'active' | 'pending' | 'halted' | 'cancelled' |
        // 'completed', or null when the customer pays by hand.
        autopayStatus: user.autopay?.subscriptionId ? user.autopay.status : null,
        autopayCancelledAt: user.autopay?.cancelledAt || null,
      };
    })(),
    billing: {
      lastPaymentAt: user.lastPaymentAt || null,
      lastPaymentId: user.lastPaymentId || null,
      lastInvoiceId: user.lastInvoiceId || null,
      invoiceCount: (user.invoices || []).length,
      // Every rupee this customer has actually paid, from their own invoice
      // copies - the figure an operator is asked for on a support call.
      totalPaidPaise: (user.invoices || [])
        .filter(i => i.status === 'paid')
        .reduce((sum, i) => sum + (Number(i.amount) || 0), 0),
    },
  };
}

const SORTS = {
  createdAt: (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
  lastLoginAt: (a, b) => new Date(b.lastLoginAt || 0) - new Date(a.lastLoginAt || 0),
  name: (a, b) => String(a.name || '').localeCompare(String(b.name || '')),
  company: (a, b) => String(a.company || '~').localeCompare(String(b.company || '~')),
  plan: (a, b) => (b.isPaying - a.isPaying) || String(a.plan).localeCompare(String(b.plan)),
  assessments: (a, b) => b.usage.assessmentsCreated - a.usage.assessmentsCreated,
  // Deactivated accounts first - the ones with somebody waiting on an operator.
  status: (a, b) => (a.accountActive - b.accountActive)
    || new Date(b.statusChangedAt || 0) - new Date(a.statusChangedAt || 0),
  // Soonest renewal first, accounts with no renewal date last.
  renewsAt: (a, b) => new Date(a.renewsAt || '9999-12-31') - new Date(b.renewsAt || '9999-12-31'),
  revenue: (a, b) => b.billing.totalPaidPaise - a.billing.totalPaidPaise,
};

const STATUS_FILTERS = ['active', 'inactive', 'expiring', 'overdue'];

/** The account-state filters the panel offers above the customer table. */
function matchesStatus(row, filter) {
  if (filter === 'active') return row.accountActive;
  if (filter === 'inactive') return !row.accountActive;
  // Inside the last stretch of a paid period - worth a nudge before it lapses.
  if (filter === 'expiring') {
    return row.accountActive && row.daysRemaining !== null && row.daysRemaining <= 7 && row.daysRemaining >= 0;
  }
  // Lapsed but not yet switched off: the grace window, where a call still helps.
  if (filter === 'overdue') return row.expired && row.accountActive;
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
  if (planFilter && !PLANS[planFilter]) throw badRequest(`plan must be one of: ${Object.keys(PLANS).join(', ')}`);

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

  const [assessments, interviews] = await Promise.all([
    store.getAssessmentsByRecruiter(email),
    store.getInterviews(email),
  ]);

  const sessions = assessments.flatMap(a => a.sessions || []);

  const invoices = await store.getInvoicesFor(email);
  const paidInvoices = invoices.filter(i => i.status === 'paid');

  res.json({
    customer: customerRow(user),
    planHistory: user.planHistory || [],
    // Who switched this account on or off, when, and why. The single most
    // useful thing on the page when someone calls asking why they are locked out.
    statusHistory: user.statusHistory || [],
    subscription: subscriptionSnapshot(user),
    payments: {
      data: invoices.map(paymentRow),
      total: invoices.length,
      collectedPaise: paidInvoices.reduce((sum, i) => sum + (Number(i.amount) || 0), 0),
      lastPaymentAt: paidInvoices[0]?.issuedAt || null,
    },
    activity: {
      assessments: assessments.length,
      interviews: interviews.length,
      // Candidate counts only - never who they were.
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
//  Payments
//
//  Every invoice on the platform, in one place. Read from the invoice index
//  rather than by walking customer records, so this stays a bounded read as the
//  customer base grows.
// ─────────────────────────────────────────────────────────────────────────

const PAYMENT_SORTS = {
  issuedAt: (a, b) => new Date(b.issuedAt || 0) - new Date(a.issuedAt || 0),
  amount: (a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0),
  customer: (a, b) => String(a.recruiterEmail || '').localeCompare(String(b.recruiterEmail || '')),
};

/** The ledger row. Flattened out of the stored invoice for the table. */
function paymentRow(invoice) {
  return {
    id: invoice.id,
    status: invoice.status,
    issuedAt: invoice.issuedAt,
    customerEmail: invoice.recruiterEmail || invoice.customer?.email || null,
    customerName: invoice.customer?.name || null,
    company: invoice.customer?.company || null,
    plan: invoice.line?.plan || null,
    planName: invoice.line?.planName || null,
    amount: invoice.amount,
    amountDisplay: `₹${((Number(invoice.amount) || 0) / 100).toLocaleString('en-IN')}`,
    currency: invoice.currency,
    taxAmount: invoice.taxAmount || 0,
    provider: invoice.payment?.provider || null,
    paymentId: invoice.payment?.paymentId || null,
    orderId: invoice.payment?.orderId || null,
    periodStart: invoice.period?.start || null,
    periodEnd: invoice.period?.end || null,
  };
}

/**
 * GET /api/admin/payments
 *
 * Query: page, pageSize, q, plan, status, provider, from, to, sort, order
 */
router.get('/payments', asyncRoute(async (req, res) => {
  const page = req.query.page === undefined ? 1 : requireInt(req.query.page, 'page', { min: 1, max: 100_000 });
  const pageSize = req.query.pageSize === undefined ? 25 : requireInt(req.query.pageSize, 'pageSize', { min: 1, max: 100 });

  const q = String(req.query.q || '').trim().toLowerCase();
  const planFilter = req.query.plan ? String(req.query.plan) : null;
  if (planFilter && !PLANS[planFilter]) throw badRequest(`plan must be one of: ${Object.keys(PLANS).join(', ')}`);

  const statusFilter = req.query.status ? String(req.query.status) : null;
  const providerFilter = req.query.provider ? String(req.query.provider) : null;
  const from = req.query.from ? new Date(String(req.query.from)) : null;
  const to = req.query.to ? new Date(String(req.query.to)) : null;
  if (from && Number.isNaN(from.getTime())) throw badRequest('from is not a valid date');
  if (to && Number.isNaN(to.getTime())) throw badRequest('to is not a valid date');

  const sortKey = String(req.query.sort || 'issuedAt');
  if (!PAYMENT_SORTS[sortKey]) throw badRequest(`sort must be one of: ${Object.keys(PAYMENT_SORTS).join(', ')}`);
  const order = req.query.order === 'asc' ? 'asc' : 'desc';

  const invoices = await store.getAllInvoices();

  // The payer's current account status, joined onto each row. Read once per
  // distinct customer rather than per invoice: a customer with twenty payments
  // costs one lookup, not twenty.
  const payers = [...new Set(
    invoices.map(i => i.recruiterEmail || i.customer?.email).filter(Boolean)
  )];
  const statusByEmail = new Map();
  await Promise.all(payers.map(async (email) => {
    try {
      const user = await store.getUser(email);
      if (user) statusByEmail.set(email.toLowerCase(), accountState(user));
    } catch {
      // One unreadable record must not take the whole ledger down with it.
    }
  }));

  let rows = invoices.map((invoice) => {
    const row = paymentRow(invoice);
    const state = statusByEmail.get(String(row.customerEmail || '').toLowerCase());
    return {
      ...row,
      accountStatus: state ? state.status : null,
      statusReason: state ? state.reason : null,
      // The queue this whole feature exists for: paid, and still switched off.
      needsReactivation: !!state && !state.active && row.status === 'paid',
    };
  });

  if (q) {
    rows = rows.filter(r =>
      String(r.customerEmail || '').toLowerCase().includes(q)
      || String(r.customerName || '').toLowerCase().includes(q)
      || String(r.company || '').toLowerCase().includes(q)
      || String(r.id).toLowerCase().includes(q)
      || String(r.paymentId || '').toLowerCase().includes(q));
  }
  if (planFilter) rows = rows.filter(r => r.plan === planFilter);
  if (statusFilter) rows = rows.filter(r => r.status === statusFilter);
  if (providerFilter) rows = rows.filter(r => r.provider === providerFilter);
  if (from) rows = rows.filter(r => new Date(r.issuedAt) >= from);
  if (to) rows = rows.filter(r => new Date(r.issuedAt) <= to);

  // Totals describe the filtered set, not the page - a table showing 25 of 300
  // payments should still total all 300, or the number is worse than useless.
  const paid = rows.filter(r => r.status === 'paid');
  const collectedPaise = paid.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  // Counted over the filtered set, like the totals above, so a filtered view
  // cannot claim a queue length that belongs to the whole ledger.
  const awaitingReactivation = rows.filter(r => r.needsReactivation).length;

  rows.sort(PAYMENT_SORTS[sortKey]);
  if (order === 'asc') rows.reverse();

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;

  res.json({
    data: rows.slice(start, start + pageSize),
    pagination: {
      page: safePage, pageSize, total, totalPages,
      hasPrev: safePage > 1,
      hasNext: safePage < totalPages,
      from: total === 0 ? 0 : start + 1,
      to: Math.min(start + pageSize, total),
    },
    totals: {
      payments: total,
      paidPayments: paid.length,
      collectedPaise,
      collectedDisplay: `₹${(collectedPaise / 100).toLocaleString('en-IN')}`,
      customers: new Set(rows.map(r => r.customerEmail).filter(Boolean)).size,
      // Customers who have paid and are still deactivated. Anything above zero
      // is work waiting for an operator.
      awaitingReactivation,
    },
    filters: {
      q: q || null, plan: planFilter, status: statusFilter,
      provider: providerFilter, sort: sortKey, order,
    },
  });
}));

/** One invoice in full, exactly as it was issued. */
router.get('/payments/:id', asyncRoute(async (req, res) => {
  const invoice = await store.getInvoice(String(req.params.id || '').trim().toUpperCase());
  if (!invoice) return res.status(404).json({ error: 'No invoice with that number.' });
  res.json({ invoice: withoutBuyerPan(invoice) });
}));

/**
 * The stored invoice minus the buyer's PAN.
 *
 * An invoice records the PAN because a tax document has to carry it, and the
 * PDF below is the document the customer received - an operator resending it
 * must send the real thing. But the panel's own JSON is a different audience:
 * it is read on screen, cached, logged and screenshotted, and a government tax
 * identifier has no business being in it. Same reasoning as taxProfileOf() in
 * lib/customer.js, applied to the ledger rather than the profile.
 */
function withoutBuyerPan(invoice) {
  if (!invoice?.customer) return invoice;
  const { pan, ...customer } = invoice.customer;
  return { ...invoice, customer };
}

/** The customer's own PDF, so an operator can resend exactly what they got. */
router.get('/payments/:id/pdf', asyncRoute(async (req, res) => {
  const invoice = await store.getInvoice(String(req.params.id || '').trim().toUpperCase());
  if (!invoice) return res.status(404).json({ error: 'No invoice with that number.' });
  streamInvoicePdf(invoice, res);
}));

/** Everything one customer has ever paid. */
router.get('/customers/:email/payments', asyncRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const invoices = await store.getInvoicesFor(email);
  const paid = invoices.filter(i => i.status === 'paid');
  const collectedPaise = paid.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);

  res.json({
    data: invoices.map(paymentRow),
    total: invoices.length,
    totals: {
      collectedPaise,
      collectedDisplay: `₹${(collectedPaise / 100).toLocaleString('en-IN')}`,
      firstPaymentAt: paid.length ? paid[paid.length - 1].issuedAt : null,
      lastPaymentAt: paid.length ? paid[0].issuedAt : null,
    },
  });
}));

// ─────────────────────────────────────────────────────────────────────────
//  Activation
//
//  Reactivating a deactivated account is an operator-only action - there is no
//  customer-facing route that does it, deliberately. An account switched off
//  for non-payment must not be able to switch itself back on, and one an
//  operator closed must not reopen because a stray webhook arrived.
// ─────────────────────────────────────────────────────────────────────────

function statusEmail({ user, active, note, reason }) {
  if (active) {
    return {
      subject: 'Your account has been reactivated',
      html: emailShell(`
        <h2 style="margin-top:0">You're back in</h2>
        <p>Hi ${escapeHtml(user.name || 'there')},</p>
        <p>An administrator has reactivated your account. You can sign in again straight away, and everything -
           assessments, candidates, reports - is exactly where you left it.</p>
        ${button(`${primaryFrontendUrl}/login`, 'Sign in →')}
        ${note ? `<p style="color:#6b7280;font-size:13px">Note from our team: ${escapeHtml(note)}</p>` : ''}
      `),
    };
  }
  return {
    subject: 'Your account has been deactivated',
    html: emailShell(`
      <h2 style="margin-top:0">Account deactivated</h2>
      <p>Hi ${escapeHtml(user.name || 'there')},</p>
      <p>Your account has been deactivated by an administrator${
        reason === DEACTIVATION_REASONS.PAYMENT_OVERDUE ? ' because a subscription payment is outstanding' : ''
      }. Sign-in is refused until it is switched back on.</p>
      <p><strong>Nothing has been deleted.</strong> Reactivation is done by an administrator - write to
         <a href="mailto:${env.supportEmail}" style="color:#1F3AE0">${env.supportEmail}</a> and we will sort it out.</p>
      ${note ? `<p style="color:#6b7280;font-size:13px">Reason given: ${escapeHtml(note)}</p>` : ''}
    `),
  };
}

/**
 * POST /api/admin/customers/:email/deactivate
 * Body: { reason?: 'admin' | 'payment_overdue', note?, notify?: boolean }
 */
router.post('/customers/:email/deactivate', asyncRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const note = optionalString(req.body.note, 'Note', { max: 500 });
  const reason = req.body.reason === DEACTIVATION_REASONS.PAYMENT_OVERDUE
    ? DEACTIVATION_REASONS.PAYMENT_OVERDUE
    : DEACTIVATION_REASONS.ADMIN;

  const user = await store.getUser(email);
  if (!user) return res.status(404).json({ error: 'No customer with that email.' });

  if (user.accountStatus === ACCOUNT_INACTIVE) {
    return res.status(409).json({
      error: 'That account is already deactivated.',
      code: 'ALREADY_INACTIVE',
      customer: customerRow(user),
    });
  }

  const updated = await store.setAccountStatus(email, {
    status: ACCOUNT_INACTIVE,
    reason,
    by: req.admin.email,
    note,
  });

  if (req.body.notify !== false) {
    const mail = statusEmail({ user: updated, active: false, note, reason });
    sendEmail({ to: email, ...mail })
      .catch(e => console.error(`[admin] deactivation email to ${email} failed:`, e.message));
  }

  console.log(`[admin] ${req.admin.email} deactivated ${email} (${reason})`);
  res.json({ ok: true, customer: customerRow(updated), statusHistory: updated.statusHistory || [] });
}));

/**
 * POST /api/admin/customers/:email/activate
 * Body: { note?, extendDays?, notify?: boolean }
 *
 * `extendDays` exists for the ordinary case behind a reactivation: the customer
 * has paid out of band, so the operator both reopens the account and puts a
 * paid period back on it. Without it, an account reactivated after expiry would
 * be re-suspended by the very next sweep.
 */
router.post('/customers/:email/activate', asyncRoute(async (req, res) => {
  const email = requireEmail(req.params.email, 'customer email');
  const note = optionalString(req.body.note, 'Note', { max: 500 });
  const extendDays = req.body.extendDays === undefined || req.body.extendDays === null || req.body.extendDays === ''
    ? null
    : requireInt(req.body.extendDays, 'extendDays', { min: 1, max: 3650 });

  const user = await store.getUser(email);
  if (!user) return res.status(404).json({ error: 'No customer with that email.' });

  const state = accountState(user);
  if (state.active) {
    return res.status(409).json({
      error: 'That account is already active.',
      code: 'ALREADY_ACTIVE',
      customer: customerRow(user),
    });
  }

  if (extendDays) {
    // Recorded as an operator-granted period, not as a payment: it produces no
    // invoice, because no money moved through the gateway.
    await store.startBillingPeriod(email, {
      plan: user.plan || 'free',
      expiresAt: new Date(Date.now() + extendDays * 86_400_000).toISOString(),
      invoiceId: null,
      paymentId: null,
      amount: null,
      currency: null,
      provider: 'admin-grant',
    });
  }

  const updated = await store.setAccountStatus(email, {
    status: ACCOUNT_ACTIVE,
    reason: null,
    by: req.admin.email,
    note,
  });

  if (req.body.notify !== false) {
    const mail = statusEmail({ user: updated, active: true, note });
    sendEmail({ to: email, ...mail })
      .catch(e => console.error(`[admin] reactivation email to ${email} failed:`, e.message));
  }

  console.log(`[admin] ${req.admin.email} activated ${email}${extendDays ? ` (+${extendDays}d)` : ''}`);
  res.json({
    ok: true,
    customer: customerRow(await store.getUser(email)),
    statusHistory: updated.statusHistory || [],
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
 * Day-by-day money collected and new sign-ups, for the dashboard's charts.
 *
 * Query: from, to (YYYY-MM-DD, inclusive). Default: the last 30 days.
 *
 * Days are Indian calendar days (IST, UTC+5:30, no daylight saving), because
 * that is the calendar the business and its customers live on - a payment at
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
  const byDay = new Map(dates.map(d => [d, { date: d, collectedPaise: 0, payments: 0, signups: 0 }]));
  const previous = { collectedPaise: 0, payments: 0, signups: 0 };
  const inPrev = (d) => d >= prevFrom && d <= prevTo;

  const [invoices, users] = await Promise.all([store.getAllInvoices(), store.getAllUsers()]);

  for (const inv of invoices) {
    // Collected money only: the same rule as the payments ledger's total.
    if (inv?.status !== 'paid') continue;
    const d = istDay(inv.issuedAt);
    const amount = Number(inv.amount) || 0;
    const bucket = d && byDay.get(d);
    if (bucket) { bucket.collectedPaise += amount; bucket.payments += 1; }
    else if (d && inPrev(d)) { previous.collectedPaise += amount; previous.payments += 1; }
  }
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
      collectedPaise: days.reduce((s, d) => s + d.collectedPaise, 0),
      payments: days.reduce((s, d) => s + d.payments, 0),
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

  const byPlan = Object.fromEntries(Object.keys(PLANS).map(id => [id, 0]));
  for (const r of rows) byPlan[r.plan] = (byPlan[r.plan] || 0) + 1;

  // Monthly recurring revenue in paise, from the plan catalogue - the same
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
      // Never signed in since signing up - the ones onboarding lost.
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

    // ── Account state ────────────────────────────────────────────────────
    // MRR above is what the plan mix is worth on paper. These are the accounts
    // that have stopped paying for it, at each stage of stopping.
    accounts: {
      active: rows.filter(r => r.accountActive).length,
      inactive: rows.filter(r => !r.accountActive).length,
      // Lapsed, still inside the grace window: reachable by a phone call.
      inGrace: rows.filter(r => r.inGrace && r.accountActive).length,
      // Suspended by the sweep for non-payment, as opposed to by an operator.
      suspendedForPayment: rows.filter(r => !r.accountActive && r.statusReason === 'payment_overdue').length,
      suspendedByAdmin: rows.filter(r => !r.accountActive && r.statusReason === 'admin').length,
      renewingThisWeek: rows.filter(r =>
        r.accountActive && r.daysRemaining !== null && r.daysRemaining >= 0 && r.daysRemaining <= 7).length,
    },

    // ── Money actually collected ─────────────────────────────────────────
    // MRR is a projection from the plan mix; this is the invoice ledger, which
    // is what was really charged. Keeping both visible is the point - a gap
    // between them is exactly what an operator needs to notice.
    payments: await (async () => {
      const invoices = await store.getAllInvoices();
      const paid = invoices.filter(i => i.status === 'paid');

      // Customers who have paid and are still switched off. Reactivation is
      // deliberately an operator action, so nothing clears this by itself -
      // which is exactly why it has to be visible rather than only emailed.
      const deactivated = new Set(
        rows.filter(r => !r.accountActive).map(r => String(r.email).toLowerCase())
      );
      const awaitingReactivation = new Set(
        paid
          .map(i => String(i.recruiterEmail || i.customer?.email || '').toLowerCase())
          .filter(email => email && deactivated.has(email))
      ).size;
      const collectedPaise = paid.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      monthStart.setUTCHours(0, 0, 0, 0);
      const thisMonth = paid.filter(i => new Date(i.issuedAt) >= monthStart);
      const thisMonthPaise = thisMonth.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);

      return {
        total: paid.length,
        awaitingReactivation,
        collectedPaise,
        collectedDisplay: `₹${(collectedPaise / 100).toLocaleString('en-IN')}`,
        thisMonth: thisMonth.length,
        thisMonthPaise,
        thisMonthDisplay: `₹${(thisMonthPaise / 100).toLocaleString('en-IN')}`,
        last30Days: paid.filter(i => within(i.issuedAt, 30)).length,
        payingCustomers: new Set(paid.map(i => i.recruiterEmail).filter(Boolean)).size,
      };
    })(),

    generatedAt: new Date().toISOString(),
  });
}));

/** GET /api/admin/admins - who else can sign in here. */
router.get('/admins', asyncRoute(async (req, res) => {
  const admins = await store.listAdmins();
  res.json({ data: admins.map(publicAdmin), total: admins.length });
}));

export default router;
