// Personal data requests under the DPDP Act - mounted at /api/privacy, and
// the admin side at /api/admin/privacy.
//
// Anyone can ask what is held about them, have it corrected or erased,
// withdraw consent, nominate someone, or raise a grievance (s.11-14). The
// email is proved with a one-time code first, so nobody can ask for another
// person's data to be sent to them or erased.
//
// Requests are answered by a person from the admin panel, which shows where
// the email appears across the platform and can erase it in one step.

import crypto from 'crypto';
import { Router } from 'express';
import { store, norm } from '../data/store.js';
import { requireAdmin } from '../middleware/auth.js';
import { rateLimit, clientIp } from '../middleware/rateLimit.js';
import {
  asyncRoute, requireEmail, requireOneOf, optionalString, badRequest, escapeHtml,
} from '../shared/validate.js';
import { sendEmail, emailShell } from '../services/mailer.js';
import { env, isProd } from '../config/env.js';
import { findPersonalData, erasePersonalData } from '../domain/privacy/personalData.js';

const router = Router();

export const REQUEST_TYPES = ['access', 'correction', 'erasure', 'withdraw-consent', 'nomination', 'grievance'];
const TYPE_LABELS = {
  access: 'A summary of my personal data',
  correction: 'Correct or update my data',
  erasure: 'Erase my data',
  'withdraw-consent': 'Withdraw my consent',
  nomination: 'Nominate someone to act for me',
  grievance: 'A complaint',
};
const STATUSES = ['open', 'in-progress', 'completed', 'rejected'];
// The DPDP Rules give at most 90 days to answer.
const RESPONSE_DAYS = 90;
const OTP_SCOPE = 'privacy-request';
const OTP_TTL_SECONDS = 600;
const MAX_OTP_ATTEMPTS = 5;

const otpLimiter = rateLimit({ name: 'privacy-otp', max: 5, windowSeconds: 60 * 60, keyFn: req => clientIp(req) });
const submitLimiter = rateLimit({ name: 'privacy-submit', max: 10, windowSeconds: 60 * 60, keyFn: req => clientIp(req) });

function hashCode(email, code) {
  return crypto.createHmac('sha256', env.jwtSecret).update(`${OTP_SCOPE}:${norm(email)}:${String(code).trim()}`).digest('hex');
}

function sameHash(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Sends a code to prove the email. The reply is the same whether or not we hold data on it. */
router.post('/otp', otpLimiter, asyncRoute(async (req, res) => {
  const email = norm(requireEmail(req.body.email));
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await store.saveOtp(email, OTP_SCOPE, hashCode(email, code), OTP_TTL_SECONDS);
  const result = await sendEmail({
    to: email,
    subject: `Your verification code: ${code}`,
    html: emailShell(`
      <h2 style="margin-top:0">Verify your email</h2>
      <p>Enter this code to send your personal data request:</p>
      <p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#1F3AE0;margin:16px 0">${code}</p>
      <p style="color:#6b7280;font-size:13px">This code expires in 10 minutes. If you did not ask for it, you can ignore this email.</p>
    `),
  });
  if (!result.sent && !isProd) console.warn(`\n[privacy] Email is not configured. Code for ${email}: ${code}\n`);
  res.json({ sent: true, expiresInSeconds: OTP_TTL_SECONDS });
}));

/** Files a request once the code checks out. */
router.post('/requests', submitLimiter, asyncRoute(async (req, res) => {
  const email = norm(requireEmail(req.body.email));
  const type = requireOneOf(req.body.type, 'Request type', REQUEST_TYPES);
  const name = optionalString(req.body.name, 'Name', { max: 120 }) || '';
  const details = optionalString(req.body.details, 'Details', { max: 4000 }) || '';
  const code = String(req.body.code || '').trim();
  if (!/^\d{6}$/.test(code)) throw badRequest('Enter the 6-digit code from your email.');

  let nominee = null;
  if (type === 'nomination') {
    const nomineeName = optionalString(req.body.nomineeName, 'Nominee name', { max: 120 });
    const nomineeEmail = req.body.nomineeEmail ? norm(requireEmail(req.body.nomineeEmail, 'nominee email')) : '';
    if (!nomineeName || !nomineeEmail) throw badRequest('Give the name and email of the person you are nominating.');
    nominee = { name: nomineeName, email: nomineeEmail };
  }
  if ((type === 'correction' || type === 'grievance') && !details) {
    throw badRequest(type === 'correction' ? 'Tell us what should be corrected.' : 'Tell us what went wrong.');
  }

  const record = await store.getOtp(email, OTP_SCOPE);
  if (!record) return res.status(400).json({ error: 'That code has expired. Ask for a new one.' });
  if ((record.attempts || 0) >= MAX_OTP_ATTEMPTS) {
    await store.clearOtp(email, OTP_SCOPE);
    return res.status(429).json({ error: 'Too many incorrect attempts. Ask for a new code.' });
  }
  if (!sameHash(record.codeHash, hashCode(email, code))) {
    await store.bumpOtpAttempts(email, OTP_SCOPE);
    return res.status(401).json({ error: 'Incorrect code.' });
  }
  await store.clearOtp(email, OTP_SCOPE);

  const now = new Date();
  const request = {
    id: `DPR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    email,
    name,
    type,
    details,
    nominee,
    status: 'open',
    createdAt: now.toISOString(),
    dueBy: new Date(now.getTime() + RESPONSE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    notes: [],
  };
  await store.savePrivacyRequest(request);

  const due = new Date(request.dueBy).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  sendEmail({
    to: email,
    subject: `We received your request (${request.id})`,
    html: emailShell(`
      <h2 style="margin-top:0">Request received</h2>
      <p>Reference: <strong>${request.id}</strong></p>
      <p>Request: ${escapeHtml(TYPE_LABELS[type])}</p>
      <p>We will reply to this email address by <strong>${due}</strong> at the latest. For questions, write to
      <a href="mailto:${escapeHtml(env.privacyContactEmail)}">${escapeHtml(env.privacyContactEmail)}</a> and quote the reference.</p>
    `),
  }).catch(() => {});
  if (env.supportInboxEmail) {
    sendEmail({
      to: env.supportInboxEmail,
      subject: `New personal data request ${request.id}: ${TYPE_LABELS[type]}`,
      html: emailShell(`<p>A personal data request was filed (${escapeHtml(type)}). It is due by ${due}. Open the admin panel, Privacy requests, to handle it.</p>`),
    }).catch(() => {});
  }

  res.status(201).json({ id: request.id, dueBy: request.dueBy });
}));

export default router;

/* ── Admin ─────────────────────────────────────────────────────────────── */

export const adminPrivacyRouter = Router();
adminPrivacyRouter.use(requireAdmin);

adminPrivacyRouter.get('/requests', asyncRoute(async (req, res) => {
  const list = await store.listPrivacyRequests();
  res.json({
    data: list,
    counts: STATUSES.reduce((acc, s) => ({ ...acc, [s]: list.filter(r => r.status === s).length }), {}),
    statuses: STATUSES,
    types: TYPE_LABELS,
  });
}));

adminPrivacyRouter.get('/requests/:id', asyncRoute(async (req, res) => {
  const request = await store.getPrivacyRequest(String(req.params.id).toUpperCase());
  if (!request) return res.status(404).json({ error: 'No request with that reference.' });
  const data = await findPersonalData(request.email);
  res.json({ request, data, types: TYPE_LABELS });
}));

adminPrivacyRouter.patch('/requests/:id', asyncRoute(async (req, res) => {
  const status = req.body.status === undefined ? null : requireOneOf(req.body.status, 'status', STATUSES);
  const note = optionalString(req.body.note, 'Note', { max: 2000 });
  const updated = await store.updatePrivacyRequest(String(req.params.id).toUpperCase(), (r) => {
    if (status) {
      r.status = status;
      if (status === 'completed' || status === 'rejected') r.closedAt = new Date().toISOString();
    }
    if (note) r.notes = [...(r.notes || []), { at: new Date().toISOString(), by: req.admin.email, note }].slice(-50);
    r.updatedAt = new Date().toISOString();
  });
  if (!updated) return res.status(404).json({ error: 'No request with that reference.' });
  res.json({ request: updated });
}));

/** Erases the requester's data, and records what went on the request. */
adminPrivacyRouter.post('/requests/:id/erase', asyncRoute(async (req, res) => {
  const id = String(req.params.id).toUpperCase();
  const request = await store.getPrivacyRequest(id);
  if (!request) return res.status(404).json({ error: 'No request with that reference.' });
  const result = await erasePersonalData(request.email);
  console.log(`[privacy] ${id}: data erased by ${req.admin.email}`);
  const updated = await store.updatePrivacyRequest(id, (r) => {
    r.erasure = { ...result, by: req.admin.email };
    r.notes = [...(r.notes || []), {
      at: result.erasedAt,
      by: req.admin.email,
      note: `Erased: ${result.attempts} attempts, ${result.files} files, ${result.applications} applications, ${result.supportQueries} support queries.`,
    }].slice(-50);
    r.updatedAt = result.erasedAt;
  });
  res.json({ request: updated, result });
}));

function summaryHtml(data) {
  const fmt = d => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
  const rows = [];
  for (const a of data.assessments) {
    const who = escapeHtml([a.position, a.companyName].filter(Boolean).join(' at ') || 'Assessment');
    if (!a.attempts.length) rows.push(`<li>${who}: invited, not started</li>`);
    for (const s of a.attempts) {
      rows.push(`<li>${who}: ${escapeHtml(s.status)} (started ${fmt(s.startedAt)}). Held: your name and email, your answers and scores, `
        + `${s.snapshots} webcam snapshots and ${s.events} activity flags.</li>`);
    }
  }
  for (const app of data.applications) rows.push(`<li>Job application: ${escapeHtml(app.title || 'an opening')}. Held: your resume text, contact details and the screening result.</li>`);
  for (const o of data.offers) rows.push(`<li>Offer letter${o.position ? ` for ${escapeHtml(o.position)}` : ''}${o.signedAt ? `, signed ${fmt(o.signedAt)}` : ''}.</li>`);
  for (const i of data.interviews) rows.push(`<li>Interview invitation${i.title ? `: ${escapeHtml(i.title)}` : ''}. Held: your name and email.</li>`);
  for (const q of data.supportQueries) rows.push(`<li>Support message sent ${fmt(q.createdAt)}.</li>`);
  if (data.recruiterAccount) rows.push('<li>A recruiter account, with its company and billing details.</li>');
  return rows.length ? `<ul>${rows.join('')}</ul>` : '<p>We hold no personal data on this email address.</p>';
}

/** Emails the requester a summary of what is held on them (s.11). */
adminPrivacyRouter.post('/requests/:id/send-summary', asyncRoute(async (req, res) => {
  const id = String(req.params.id).toUpperCase();
  const request = await store.getPrivacyRequest(id);
  if (!request) return res.status(404).json({ error: 'No request with that reference.' });
  const data = await findPersonalData(request.email);
  const result = await sendEmail({
    to: request.email,
    subject: `Your personal data with ${env.brandName} (${id})`,
    html: emailShell(`
      <h2 style="margin-top:0">Your personal data</h2>
      <p>This is what ${escapeHtml(env.brandName)} holds on ${escapeHtml(request.email)}, for reference ${id}.</p>
      ${summaryHtml(data)}
      <p>It is processed on behalf of the hiring companies named above, to run their assessments and hiring. It is shared with our
      service providers only to do that: hosting and database, file storage, email delivery, and AI models that mark answers and read resumes.</p>
      <p>To have it corrected or erased, reply to this email or write to
      <a href="mailto:${escapeHtml(env.privacyContactEmail)}">${escapeHtml(env.privacyContactEmail)}</a>.</p>
    `),
  });
  if (!result.sent) return res.status(502).json({ error: 'The email could not be sent.' });
  const updated = await store.updatePrivacyRequest(id, (r) => {
    const at = new Date().toISOString();
    r.summarySentAt = at;
    r.notes = [...(r.notes || []), { at, by: req.admin.email, note: 'Data summary emailed to the requester.' }].slice(-50);
    r.updatedAt = at;
  });
  res.json({ request: updated });
}));
