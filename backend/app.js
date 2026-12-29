import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { env, allowedOrigins, isProd } from './config/env.js';
import { store } from './data/store.js';
import { HttpError } from './shared/validate.js';
import { LockBusyError } from './data/store.js';
import { guardInactiveWrites } from './middleware/accountStatus.js';

import authRoutes from './routes/auth.js';
import recruiterRoutes from './routes/recruiter.js';
import candidateRoutes from './routes/candidate.js';
import reportRoutes from './routes/report.js';
import interviewRoutes, { publicInterviewRouter } from './routes/interview.js';
import billingRoutes from './routes/billing.js';
import complianceRoutes from './routes/compliance.js';
import offerRoutes, { publicOfferRouter } from './routes/offer.js';
import brandingRoutes from './routes/branding.js';
import adminRoutes from './routes/admin.js';
import supportRoutes, { adminSupportRouter } from './routes/support.js';
import appLinkRoutes, { wellKnownRouter } from './routes/appLinks.js';
import openingRoutes, { publicApplyRouter } from './routes/openings.js';
import privacyRoutes, { adminPrivacyRouter, recruiterPrivacyRouter } from './routes/privacy.js';
import deploymentRoutes, { publicDeploymentRouter } from './routes/deployments.js';
import clientAdminRoutes from './routes/clientAdmin.js';
import clientLoginRoutes from './routes/clientLogin.js';
import { clientDomain } from './middleware/clientDomain.js';
import { isLiveDeploymentOrigin } from './domain/deployments/deployments.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

// ── Security headers ─────────────────────────────────────────────────────
// Hand-rolled rather than pulling in helmet, to keep the dependency set as-is.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// ── CORS ─────────────────────────────────────────────────────────────────
// An allowlist rather than a single origin, so staging, production and local
// development can share one deployment without editing code.
const allowlistCors = cors({
  origin(origin, callback) {
    // Same-origin / server-to-server requests send no Origin header.
    if (!origin) return callback(null, true);
    const cleaned = origin.replace(/\/$/, '');
    if (allowedOrigins.includes(cleaned)) return callback(null, true);
    if (!isProd && /^http:\/\/localhost:\d+$/.test(cleaned)) return callback(null, true);
    // A live client domain (e.g. https://www.example.com serving /ta),
    // set up from the admin panel. Cached in memory; see domain/deployments.
    isLiveDeploymentOrigin(cleaned)
      .catch(() => false)
      .then(ok => (ok ? callback(null, true) : callback(new Error(`Origin ${origin} is not allowed by CORS`))));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  // The browser asks permission before each call from another address. Without
  // this it asks again every few seconds, which doubles the wait for the data.
  // The answer to the call itself is still checked against the list above.
  maxAge: 7200,
});
// "Which client site is this?" is asked before the answer is known, so it is
// open to every origin: it is public, read-only and holds no personal data.
// Behind the allowlist a draft or paused site was refused by CORS, and showed
// "temporarily unavailable" instead of "not configured".
const openCors = cors({ origin: '*', methods: ['GET'] });
app.use((req, res, next) => (
  req.path === '/api/public/deployment' || req.path.startsWith('/api/public/deployment/')
    ? openCors : allowlistCors)(req, res, next));

// ── Body parsing ─────────────────────────────────────────────────────────
// Proctoring posts base64 webcam frames; the 100kb express default is too tight.
app.use('/api/assess', express.json({ limit: '2mb' }));
// Resume uploads carry the text of up to 25 resumes at a time.
app.use('/api/recruiter/openings', express.json({ limit: '2mb' }));
app.use(express.json({ limit: '256kb' }));

// ── Client domains ───────────────────────────────────────────────────────
// A call made on a client's address works on the client database from here on.
app.use(clientDomain);

// ── Brand assets ─────────────────────────────────────────────────────────
// backend/public holds the one logo, so an email has an https URL to point at
// even when the web app is deployed somewhere the API cannot assume.
app.use(express.static(path.join(here, 'public'), {
  maxAge: isProd ? '7d' : 0,
  index: false,
}));

// A stable name for the same file. An email sits in an inbox for years, so the
// URL inside one must not depend on a hashed filename a redesign will change.
app.get('/logo.png', (req, res, next) => {
  res.sendFile(path.join(here, 'public', env.brandLogoFile), (err) => {
    if (err) next();
  });
});

// ── Mobile deep links ────────────────────────────────────────────────────
// Served before the API prefix because the platforms fetch them from the site
// root, with no /api and no auth.
app.use('/.well-known', wellKnownRouter);

// ── Read-only accounts ───────────────────────────────────────────────────
// An account whose licence has expired or been paused, or whose trial has
// ended, is read-only - never locked out. It can sign in and open every
// assessment, pipeline and report it has; what it cannot do is create. Every
// create is a POST/PATCH/PUT/DELETE, so the guard gates on the method and
// covers every recruiter route, including ones added later, while every GET
// passes through. See middleware/accountStatus.js and domain/licence/licence.js.
app.use('/api/recruiter', guardInactiveWrites);

// ── Routes ───────────────────────────────────────────────────────────────
app.use('/api/auth', clientLoginRoutes); // a client domain's own logins; passes through on our site
app.use('/api/auth', authRoutes);
// Public by design: the people who most need help are the ones who cannot get
// past the sign-in screen. See routes/support.js.
app.use('/api/support', supportRoutes);
app.use('/api/admin/support', adminSupportRouter);
// Personal data requests under the DPDP Act. Public, proved by an emailed code.
app.use('/api/privacy', privacyRoutes);
app.use('/api/admin/privacy', adminPrivacyRouter);
app.use('/api/recruiter/privacy', recruiterPrivacyRouter);
app.use('/api/admin/deployments', deploymentRoutes);
app.use('/api/public/deployment', publicDeploymentRouter);
// One client's own admin panel, on that client's address. See routes/clientAdmin.js.
app.use('/api/client-admin', clientAdminRoutes);
app.use('/api/app-links', appLinkRoutes);
// Operator-facing. Registration is gated on ADMIN_TOKEN from the environment;
// everything else needs an admin session. See routes/admin.js.
app.use('/api/admin', adminRoutes);
app.use('/api/recruiter/assessments', recruiterRoutes);
app.use('/api/recruiter/assessments', reportRoutes);
app.use('/api/recruiter/assessments', complianceRoutes);
app.use('/api/recruiter/interviews', interviewRoutes);
app.use('/api/recruiter/offers', offerRoutes);
// Job openings and the resumes that came in for them. See routes/openings.js.
app.use('/api/recruiter/openings', openingRoutes);
// The logo upload reads its own raw image body, so it needs no change to the
// JSON limit above. See routes/branding.js.
app.use('/api/recruiter/branding', brandingRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/assess', candidateRoutes);
app.use('/api/offers', publicOfferRouter);
// The public apply page a recruiter links to from a job post.
app.use('/api/apply', publicApplyRouter);
// Reached from an emailed link, so it authenticates on the link token rather
// than a session. See routes/interview.js.
app.use('/api/interview', publicInterviewRouter);

// Reports whether dependencies are actually reachable, not just that the
// process is alive - a health check that always returns ok is not a check.
app.get('/api/health', async (req, res) => {
  const redisOk = await store.ping();
  res.status(redisOk ? 200 : 503).json({
    status: redisOk ? 'ok' : 'degraded',
    checks: { redis: redisOk ? 'ok' : 'unreachable' },
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// ── 404 ──────────────────────────────────────────────────────────────────
app.use('/api', (req, res) => {
  res.status(404).json({ error: `No such endpoint: ${req.method} ${req.originalUrl}` });
});

// ── Central error handler ────────────────────────────────────────────────
// Routes throw; this is the only place that formats an error response. Keeps
// internal messages out of client payloads in production.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  // A document that stayed locked. Answered as "busy, try again" rather than
  // as a failure: nothing was written, so a retry is safe and is what the
  // caller should do. Retry-After keeps a well-behaved client from hammering.
  if (err instanceof LockBusyError) {
    res.setHeader('Retry-After', '1');
    return res.status(err.status).json({ error: err.message, code: err.code });
  }

  if (err instanceof HttpError) {
    // A machine-readable code, when the thrower supplied one, sits at the top
    // level so clients read it the same way as on every other error shape.
    const { code, ...rest } = err.details || {};
    return res.status(err.status).json({
      error: err.message,
      ...(code ? { code } : {}),
      ...(Object.keys(rest).length ? { details: rest } : {}),
    });
  }
  if (err?.message?.includes('not allowed by CORS')) {
    return res.status(403).json({ error: 'This origin is not permitted.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'That upload is too large.' });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: 'Request body is not valid JSON.' });
  }

  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  res.status(500).json({
    error: isProd ? 'Something went wrong on our end.' : (err.message || 'Internal server error'),
  });
});

export default app;
