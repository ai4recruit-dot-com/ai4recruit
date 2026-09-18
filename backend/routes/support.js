// Support API - mounted at /api/support.
//
// Deliberately public. The people who most need it are the ones who cannot get
// past the sign-in screen: an account deactivated for non-payment has no
// dashboard left to explain itself, so the help has to live in front of the
// login, not behind it.
//
// Being public shapes what it is allowed to do. It never reveals whether an
// email has an account, never reports another account's status, and never
// changes anything - the only write is a support query, which is the thing a
// human then answers.

import crypto from 'crypto';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { store } from '../data/store.js';
import { requireAdmin } from '../middleware/auth.js';
import { rateLimit, clientIp } from '../middleware/rateLimit.js';
import { asyncRoute, requireString, requireEmail, optionalString, badRequest, escapeHtml } from '../shared/validate.js';
import { sendEmail, emailShell } from '../services/mailer.js';
import { env, primaryFrontendUrl } from '../config/env.js';
import { subscriptionSnapshot } from '../domain/billing/billingCycle.js';
import {
  scriptedAnswer, modelAnswer, fallbackAnswer, QUICK_TOPICS,
} from '../domain/support/knowledgeBase.js';

const router = Router();

// Generous enough for a real conversation, tight enough that the endpoint is
// not free AI capacity for anyone who finds the URL.
const chatLimiter = rateLimit({
  name: 'support-chat', max: 30, windowSeconds: 10 * 60,
  keyFn: (req) => clientIp(req),
});
const queryLimiter = rateLimit({
  name: 'support-query', max: 6, windowSeconds: 60 * 60,
  keyFn: (req) => clientIp(req),
});

const MAX_MESSAGE = 1500;
const MAX_TURNS = 12;

export const SUPPORT_CATEGORIES = [
  'account-activation', 'billing', 'payment', 'assessment', 'interview', 'technical', 'other',
];

const SUPPORT_STATUSES = ['open', 'in-progress', 'resolved', 'closed'];

/**
 * Resolves an optional recruiter session.
 *
 * A signed-in recruiter may be told about their own account; everyone else is
 * told nothing. Failure is silent on purpose - the widget must still work with
 * a stale token in localStorage.
 */
async function optionalAccount(req) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const payload = jwt.verify(header.slice(7).trim(), env.jwtSecret);
    if (payload.role !== 'recruiter' || !payload.email) return null;
    const user = await store.getUser(payload.email);
    if (!user) return null;
    const snapshot = subscriptionSnapshot(user);
    return {
      email: user.email,
      name: user.name,
      plan: user.plan || 'free',
      accountStatus: snapshot.accountStatus,
      statusReason: snapshot.statusReason,
      renewsAt: snapshot.renewsAt,
    };
  } catch {
    return null;
  }
}

/** The widget's opening state: greeting, quick topics, what it can do. */
router.get('/topics', (req, res) => {
  res.json({
    enabled: env.supportBotEnabled,
    supportEmail: env.supportEmail,
    greeting:
      `Hi - I can help with account activation, payments and invoices, plans, and getting `
      + `assessments or interviews running. Ask me anything, or leave a query for a human.`,
    topics: QUICK_TOPICS,
    categories: SUPPORT_CATEGORIES,
  });
});

/**
 * POST /api/support/chat
 * Body: { messages: [{ role: 'user' | 'assistant', content }] }
 *
 * The scripted layer is tried first and wins when it matches, because the
 * answers that matter most here - what deactivation means, who can undo it -
 * must be identical every time and must not depend on a model being reachable.
 */
router.post('/chat', chatLimiter, asyncRoute(async (req, res) => {
  if (!env.supportBotEnabled) {
    return res.status(503).json({
      error: 'The support assistant is switched off on this deployment.',
      code: 'SUPPORT_BOT_DISABLED',
      supportEmail: env.supportEmail,
    });
  }

  const raw = Array.isArray(req.body?.messages) ? req.body.messages : null;
  if (!raw?.length) throw badRequest('messages is required and must not be empty');

  // Only the last few turns are kept: enough for follow-ups, not enough to be
  // used as a general-purpose prompt window.
  const messages = raw
    .slice(-MAX_TURNS)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map(m => ({ role: m.role, content: m.content.trim().slice(0, MAX_MESSAGE) }))
    .filter(m => m.content);

  if (!messages.length) throw badRequest('No usable message content was supplied');

  const question = [...messages].reverse().find(m => m.role === 'user')?.content || '';
  const account = await optionalAccount(req);

  const scripted = scriptedAnswer(question);
  if (scripted) {
    return res.json({
      reply: scripted.reply,
      source: scripted.source,
      suggestions: scripted.suggestions || [],
      // "Leave a query" is always offered for the suspension answers, since
      // that is the only route that actually resolves them.
      escalate: scripted.id === 'reactivate' || scripted.id === 'paid-not-applied',
      account: account ? { accountStatus: account.accountStatus, plan: account.plan } : null,
    });
  }

  try {
    const answered = await modelAnswer(messages, { account });
    if (answered) {
      return res.json({
        reply: answered.reply,
        source: answered.source,
        suggestions: [],
        escalate: false,
        account: account ? { accountStatus: account.accountStatus, plan: account.plan } : null,
      });
    }
  } catch (err) {
    // A provider outage becomes a graceful hand-off, not a 500 in a chat bubble.
    console.error('[support] model answer failed:', err.message);
  }

  const fallback = fallbackAnswer();
  res.json({ ...fallback, account: null });
}));

/**
 * POST /api/support/queries
 *
 * The escape hatch, and for a locked-out customer the only one. Stored for the
 * admin panel and emailed to the support inbox; the sender gets an
 * acknowledgement with their reference so they have something to quote.
 */
router.post('/queries', queryLimiter, asyncRoute(async (req, res) => {
  const name = requireString(req.body.name, 'Name', { min: 2, max: 80 });
  const email = requireEmail(req.body.email, 'email');
  const message = requireString(req.body.message, 'Message', { min: 10, max: 4000 });
  const subject = optionalString(req.body.subject, 'Subject', { max: 140 }) || 'Support request';
  const category = SUPPORT_CATEGORIES.includes(req.body.category) ? req.body.category : 'other';
  const transcript = Array.isArray(req.body.transcript)
    ? req.body.transcript
      .slice(-MAX_TURNS)
      .filter(m => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'))
      .map(m => ({ role: m.role, content: String(m.content).slice(0, MAX_MESSAGE) }))
    : [];

  const account = await optionalAccount(req);

  const query = {
    id: `SUP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    name,
    email,
    subject,
    category,
    message,
    transcript,
    status: 'open',
    createdAt: new Date().toISOString(),
    // Recorded when the sender happened to be signed in. Never asked for, and
    // never used to confirm to an anonymous caller that an account exists.
    fromAccount: account?.email || null,
    accountStatusAtSubmit: account?.accountStatus || null,
    replies: [],
  };

  await store.saveSupportQuery(query, env.supportQueryTtlDays * 86_400);

  const inbox = env.supportInboxEmail || env.supportEmail;
  if (inbox) {
    await sendEmail({
      to: inbox,
      replyTo: email,
      subject: `[${query.id}] ${subject} - ${category}`,
      html: emailShell(`
        <h2 style="margin-top:0">New support query</h2>
        <table style="border-collapse:collapse;font-size:14px;margin:12px 0">
          <tr><td style="padding:4px 16px 4px 0;color:#6b7280">Reference</td><td style="padding:4px 0"><strong>${escapeHtml(query.id)}</strong></td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#6b7280">From</td><td style="padding:4px 0">${escapeHtml(name)} &lt;${escapeHtml(email)}&gt;</td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#6b7280">Category</td><td style="padding:4px 0">${escapeHtml(category)}</td></tr>
          ${account ? `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Account</td><td style="padding:4px 0">${escapeHtml(account.email)} - ${escapeHtml(account.plan)}, ${escapeHtml(account.accountStatus)}</td></tr>` : ''}
        </table>
        <p style="white-space:pre-wrap;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 14px;font-size:14px">${escapeHtml(message)}</p>
        ${transcript.length ? `<p style="color:#6b7280;font-size:13px;margin-top:16px">Assistant transcript attached below:</p>
          <div style="font-size:13px;color:#374151">${transcript.map(m => `<p style="margin:6px 0"><strong>${escapeHtml(m.role)}:</strong> ${escapeHtml(m.content)}</p>`).join('')}</div>` : ''}
        <p style="color:#6b7280;font-size:13px;margin-top:16px">Answer it from the admin panel at ${escapeHtml(primaryFrontendUrl)}/admin/support</p>
      `),
    }).catch(e => console.error('[support] inbox email failed:', e.message));
  }

  await sendEmail({
    to: email,
    subject: `We have your message - ${query.id}`,
    html: emailShell(`
      <h2 style="margin-top:0">Thanks, we have it</h2>
      <p>Hi ${escapeHtml(name)},</p>
      <p>Your query has been logged as <strong>${escapeHtml(query.id)}</strong>. Quote that reference in any reply and we will find it straight away.</p>
      <p style="white-space:pre-wrap;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 14px;font-size:14px;color:#374151">${escapeHtml(message)}</p>
      <p style="color:#6b7280;font-size:13px">If this is about a deactivated account: reactivation is done by an administrator, so nothing further is needed from you until we reply.</p>
    `),
  }).catch(e => console.error('[support] acknowledgement email failed:', e.message));

  res.status(201).json({
    ok: true,
    id: query.id,
    message: `Logged as ${query.id}. We have emailed a copy to ${email}.`,
  });
}));

/**
 * GET /api/support/queries/:id - the sender checking on their own reference.
 *
 * Requires the email as well as the reference. The id alone is guessable
 * enough that it should not be a bearer credential for someone else's message.
 */
router.get('/queries/:id', asyncRoute(async (req, res) => {
  const email = requireEmail(req.query.email, 'email');
  const query = await store.getSupportQuery(String(req.params.id || '').trim().toUpperCase());

  if (!query || query.email !== email) {
    return res.status(404).json({ error: 'No query with that reference and email.' });
  }

  res.json({
    id: query.id,
    subject: query.subject,
    category: query.category,
    status: query.status,
    createdAt: query.createdAt,
    replies: (query.replies || []).map(r => ({ at: r.at, body: r.body })),
  });
}));

/* ─────────────────────────────────────────────────────────────────────────
 *  Operator side - mounted separately at /api/admin/support so the whole
 *  surface stays behind the admin guard.
 * ───────────────────────────────────────────────────────────────────────── */

export const adminSupportRouter = Router();
adminSupportRouter.use(requireAdmin);

adminSupportRouter.get('/queries', asyncRoute(async (req, res) => {
  const statusFilter = req.query.status ? String(req.query.status) : null;
  if (statusFilter && !SUPPORT_STATUSES.includes(statusFilter)) {
    throw badRequest(`status must be one of: ${SUPPORT_STATUSES.join(', ')}`);
  }
  const q = String(req.query.q || '').trim().toLowerCase();

  let queries = await store.listSupportQueries();
  if (statusFilter) queries = queries.filter(item => item.status === statusFilter);
  if (q) {
    queries = queries.filter(item =>
      String(item.email).toLowerCase().includes(q)
      || String(item.name || '').toLowerCase().includes(q)
      || String(item.subject || '').toLowerCase().includes(q)
      || String(item.message || '').toLowerCase().includes(q)
      || String(item.id).toLowerCase().includes(q));
  }

  res.json({
    data: queries,
    total: queries.length,
    counts: SUPPORT_STATUSES.reduce((acc, status) => {
      acc[status] = queries.filter(item => item.status === status).length;
      return acc;
    }, {}),
    statuses: SUPPORT_STATUSES,
  });
}));

adminSupportRouter.patch('/queries/:id', asyncRoute(async (req, res) => {
  const id = String(req.params.id || '').trim().toUpperCase();
  const status = req.body.status === undefined ? null : String(req.body.status);
  if (status && !SUPPORT_STATUSES.includes(status)) {
    throw badRequest(`status must be one of: ${SUPPORT_STATUSES.join(', ')}`);
  }
  const note = optionalString(req.body.note, 'Note', { max: 2000 });

  const updated = await store.updateSupportQuery(id, (query) => {
    if (status) query.status = status;
    if (note) {
      query.notes = [...(query.notes || []), { at: new Date().toISOString(), by: req.admin.email, note }].slice(-50);
    }
    query.updatedAt = new Date().toISOString();
    query.handledBy = req.admin.email;
  });

  if (!updated) return res.status(404).json({ error: 'No query with that reference.' });
  res.json({ query: updated });
}));

/** Answers the sender by email and records the reply on the query. */
adminSupportRouter.post('/queries/:id/reply', asyncRoute(async (req, res) => {
  const id = String(req.params.id || '').trim().toUpperCase();
  const body = requireString(req.body.body, 'Reply', { min: 2, max: 4000 });

  const query = await store.getSupportQuery(id);
  if (!query) return res.status(404).json({ error: 'No query with that reference.' });

  const result = await sendEmail({
    to: query.email,
    replyTo: env.supportInboxEmail || env.supportEmail,
    subject: `Re: ${query.subject} - ${query.id}`,
    html: emailShell(`
      <h2 style="margin-top:0">${escapeHtml(query.subject)}</h2>
      <p style="white-space:pre-wrap">${escapeHtml(body)}</p>
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0">
      <p style="color:#6b7280;font-size:13px">Your original message:</p>
      <p style="white-space:pre-wrap;color:#6b7280;font-size:13px">${escapeHtml(query.message)}</p>
    `),
  });

  const updated = await store.updateSupportQuery(id, (item) => {
    item.replies = [...(item.replies || []), {
      at: new Date().toISOString(), by: req.admin.email, body, emailSent: result.sent,
    }].slice(-50);
    item.status = item.status === 'open' ? 'in-progress' : item.status;
    item.updatedAt = new Date().toISOString();
    item.handledBy = req.admin.email;
  });

  res.json({ query: updated, emailSent: result.sent, emailReason: result.reason || null });
}));

export default router;
