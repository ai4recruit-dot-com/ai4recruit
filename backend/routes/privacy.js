// Personal data requests under the DPDP Act - mounted at /api/privacy. They are
// answered at /api/admin/privacy (super admin), /api/client-admin/privacy (one
// client's admin) and /api/recruiter/privacy.
//
// Anyone can ask what is held about them, have it corrected or erased,
// withdraw consent, nominate someone, or raise a grievance (s.11-14). The
// email is proved with a one-time code first, so nobody can ask for another
// person's data to be sent to them or erased.
//
// Requests are answered by a person, in the panel of the site they were made
// on: ours by the super admin, a client's by that client. The panel shows where
// the email appears and can erase it in one step.

import crypto from 'crypto';
import { Router } from 'express';
import { store, norm } from '../data/store.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { currentDeployment } from '../data/tenant.js';
import { rateLimit, clientIp } from '../middleware/rateLimit.js';
import {
  asyncRoute, requireEmail, requireOneOf, optionalString, badRequest, escapeHtml,
} from '../shared/validate.js';
import { sendEmail, emailShell } from '../services/mailer.js';
import { env, isProd } from '../config/env.js';
import { findPersonalData, erasePersonalData } from '../domain/privacy/personalData.js';
import { forgetHiring } from '../domain/clientAdmin/hiring.js';
import { getDeployment } from '../domain/deployments/deployments.js';
import { adminEmails } from '../domain/deployments/clientLogins.js';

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
  const site = currentDeployment();
  const request = {
    id: `DPR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    email,
    name,
    type,
    details,
    nominee,
    status: 'open',
    // The client domain it was made on; that client answers it.
    deploymentId: site?.id || null,
    site: site?.clientName || null,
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
      <p>${site ? escapeHtml(site.clientName) : 'We'} will reply to this email address by <strong>${due}</strong> at the latest.
      To add something, ${contactLine(site)} and quote the reference.</p>
    `),
  }).catch(() => {});
  const panel = site ? `<a href="${escapeHtml(site.publicUrl)}/admin/privacy">admin panel</a>` : 'admin panel';
  const handlers = site ? await adminEmails(site) : [env.supportInboxEmail].filter(Boolean);
  for (const to of handlers) {
    sendEmail({
      to,
      subject: `New personal data request ${request.id}: ${TYPE_LABELS[type]}`,
      html: emailShell(`<p>A personal data request was filed (${escapeHtml(type)}). It is due by ${due}. Open the ${panel}, Privacy requests, to handle it.</p>`),
    }).catch(() => {});
  }

  res.status(201).json({ id: request.id, dueBy: request.dueBy });
}));

export default router;

/* ── The desk: where requests are answered ────────────────────────────── */
//
// Three panels answer requests, each only its own:
//   super admin     requests made on our own site, across the platform
//   client admin    requests made on that client's address, that client's data
//   recruiter       on a client's address the same as its admin; on our own
//                   site only the requests they made themselves

/** Whether a request is this panel's to answer. `desk` is { deployment, by }, deployment null for the super admin. */
async function belongsTo(desk, request) {
  if (desk.deployment) return request.deploymentId === desk.deployment.id;
  // A deleted client domain has no panel left to answer in.
  return !request.deploymentId || !await getDeployment(request.deploymentId);
}

const NOT_FOUND = { error: 'No request with that reference.' };

/** `deskOf(req)` returns the desk, or null when this session has none. */
export function privacyHandlers(deskOf) {
  /** Runs the handler with the request it is about, once that is known to be this desk's. */
  const withRequest = (handler) => asyncRoute(async (req, res) => {
    const desk = deskOf(req);
    const request = desk && await store.getPrivacyRequest(String(req.params.id).toUpperCase());
    if (!request || !await belongsTo(desk, request)) return res.status(404).json(NOT_FOUND);
    return handler({ req, res, desk, request, scope: { deployment: desk.deployment } });
  });
  const note = (r, by, text, at = new Date().toISOString()) => {
    r.notes = [...(r.notes || []), { at, by, note: text }].slice(-50);
    r.updatedAt = at;
  };

  return {
    list: asyncRoute(async (req, res) => {
      const desk = deskOf(req);
      const all = await store.listPrivacyRequests();
      const mine = await Promise.all(all.map(r => belongsTo(desk, r)));
      const list = all.filter((_, i) => mine[i]);
      res.json({
        data: list,
        counts: STATUSES.reduce((acc, s) => ({ ...acc, [s]: list.filter(r => r.status === s).length }), {}),
        statuses: STATUSES,
        types: TYPE_LABELS,
      });
    }),

    get: withRequest(async ({ res, request, scope }) => {
      res.json({ request, data: await findPersonalData(request.email, scope), types: TYPE_LABELS });
    }),

    update: withRequest(async ({ req, res, desk, request }) => {
      const status = req.body.status === undefined ? null : requireOneOf(req.body.status, 'status', STATUSES);
      const text = optionalString(req.body.note, 'Note', { max: 2000 });
      const updated = await store.updatePrivacyRequest(request.id, (r) => {
        if (status) {
          r.status = status;
          if (status === 'completed' || status === 'rejected') r.closedAt = new Date().toISOString();
        }
        if (text) note(r, desk.by, text);
        r.updatedAt = new Date().toISOString();
      });
      res.json({ request: updated });
    }),

    /** Erases the requester's data, and records what went on the request. */
    erase: withRequest(async ({ res, desk, request, scope }) => {
      const result = await erasePersonalData(request.email, scope);
      if (desk.deployment) forgetHiring(norm(desk.deployment.ownerEmail));
      console.log(`[privacy] ${request.id}: data erased by ${desk.by}`);
      const updated = await store.updatePrivacyRequest(request.id, (r) => {
        r.erasure = { ...result, by: desk.by };
        note(r, desk.by, `Erased: ${result.attempts} attempts, ${result.files} files, ${result.applications} applications, ${result.supportQueries} support queries.`, result.erasedAt);
      });
      res.json({ request: updated, result });
    }),

    /** Emails the requester a summary of what is held on them (s.11). */
    sendSummary: withRequest(async ({ res, desk, request, scope }) => {
      const data = await findPersonalData(request.email, scope);
      const holder = desk.deployment?.clientName || env.brandName;
      const processedFor = desk.deployment
        ? `It is used by ${escapeHtml(holder)} to run its assessments and hiring.`
        : 'It is processed on behalf of the hiring companies named above, to run their assessments and hiring.';
      const result = await sendEmail({
        to: request.email,
        subject: `Your personal data with ${holder} (${request.id})`,
        html: emailShell(`
      <h2 style="margin-top:0">Your personal data</h2>
      <p>This is what ${escapeHtml(holder)} holds on ${escapeHtml(request.email)}, for reference ${request.id}.</p>
      ${summaryHtml(data)}
      <p>${processedFor} It is shared with
      service providers only to do that: hosting and database, file storage, email delivery, and AI models that mark answers and read resumes.</p>
      <p>To have it corrected or erased, ${contactLine(desk.deployment)}.</p>
    `),
      });
      if (!result.sent) return res.status(502).json({ error: 'The email could not be sent.' });
      const updated = await store.updatePrivacyRequest(request.id, (r) => {
        const at = new Date().toISOString();
        r.summarySentAt = at;
        note(r, desk.by, 'Data summary emailed to the requester.', at);
      });
      return res.json({ request: updated });
    }),
  };
}

/** Where a requester writes to: the client's own page, or our privacy inbox. */
function contactLine(deployment) {
  if (deployment) {
    const page = `${deployment.publicUrl}/privacy/request`;
    return `make a request at <a href="${escapeHtml(page)}">${escapeHtml(page)}</a>`;
  }
  const inbox = escapeHtml(env.privacyContactEmail);
  return `write to <a href="mailto:${inbox}">${inbox}</a>`;
}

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

/* ── Super admin: /api/admin/privacy ──────────────────────────────────── */

const superAdmin = privacyHandlers(req => ({ deployment: null, by: req.admin.email }));

export const adminPrivacyRouter = Router();
adminPrivacyRouter.use(requireAdmin);
adminPrivacyRouter.get('/requests', superAdmin.list);
adminPrivacyRouter.get('/requests/:id', superAdmin.get);
adminPrivacyRouter.patch('/requests/:id', superAdmin.update);
adminPrivacyRouter.post('/requests/:id/erase', superAdmin.erase);
adminPrivacyRouter.post('/requests/:id/send-summary', superAdmin.sendSummary);

/* ── Recruiter: /api/recruiter/privacy ────────────────────────────────── */

// middleware/clientDomain.js has already checked that the session belongs to
// the client domain the request came from.
const recruiter = privacyHandlers((req) => {
  const deployment = currentDeployment();
  return deployment && { deployment, by: req.clientLogin?.email || req.user.email };
});

export const recruiterPrivacyRouter = Router();
recruiterPrivacyRouter.use(requireAuth);
recruiterPrivacyRouter.get('/requests', asyncRoute(async (req, res, next) => {
  if (currentDeployment()) return recruiter.list(req, res, next);
  const me = norm(req.user.email);
  const list = (await store.listPrivacyRequests()).filter(r => norm(r.email) === me && !r.deploymentId);
  return res.json({
    own: true,
    data: list.map(r => ({ id: r.id, type: r.type, status: r.status, createdAt: r.createdAt, dueBy: r.dueBy })),
    types: TYPE_LABELS,
  });
}));
recruiterPrivacyRouter.get('/requests/:id', recruiter.get);
recruiterPrivacyRouter.patch('/requests/:id', recruiter.update);
recruiterPrivacyRouter.post('/requests/:id/erase', recruiter.erase);
recruiterPrivacyRouter.post('/requests/:id/send-summary', recruiter.sendSummary);
