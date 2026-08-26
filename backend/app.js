import express from 'express';
import cors from 'cors';
import { allowedOrigins, isProd } from './lib/env.js';
import { store } from './store.js';
import { HttpError } from './lib/validate.js';

import authRoutes from './routes/auth.js';
import recruiterRoutes from './routes/recruiter.js';
import candidateRoutes from './routes/candidate.js';
import reportRoutes from './routes/report.js';
import interviewRoutes, { publicInterviewRouter } from './routes/interview.js';
import billingRoutes from './routes/billing.js';
import complianceRoutes from './routes/compliance.js';
import offerRoutes, { publicOfferRouter } from './routes/offer.js';
import adminRoutes from './routes/admin.js';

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
app.use(cors({
  origin(origin, callback) {
    // Same-origin / server-to-server requests send no Origin header.
    if (!origin) return callback(null, true);
    const cleaned = origin.replace(/\/$/, '');
    if (allowedOrigins.includes(cleaned)) return callback(null, true);
    if (!isProd && /^http:\/\/localhost:\d+$/.test(cleaned)) return callback(null, true);
    callback(new Error(`Origin ${origin} is not allowed by CORS`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
}));

// ── Body parsing ─────────────────────────────────────────────────────────
// Webhook signatures are computed over the exact bytes the provider sent, so
// those two routes are mounted with a raw parser before the JSON one.
app.use('/api/billing/webhook', express.raw({ type: 'application/json' }));
app.use('/api/billing/razorpay/webhook', express.raw({ type: '*/*' }));

// Proctoring posts base64 webcam frames; the 100kb express default is too tight.
app.use('/api/assess', express.json({ limit: '2mb' }));
app.use(express.json({ limit: '256kb' }));

// ── Routes ───────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
// Operator-facing. Registration is gated on ADMIN_TOKEN from the environment;
// everything else needs an admin session. See routes/admin.js.
app.use('/api/admin', adminRoutes);
app.use('/api/recruiter/assessments', recruiterRoutes);
app.use('/api/recruiter/assessments', reportRoutes);
app.use('/api/recruiter/assessments', complianceRoutes);
app.use('/api/recruiter/interviews', interviewRoutes);
app.use('/api/recruiter/offers', offerRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/assess', candidateRoutes);
app.use('/api/offers', publicOfferRouter);
// Reached from an emailed link, so it authenticates on the link token rather
// than a session. See routes/interview.js.
app.use('/api/interview', publicInterviewRouter);

// Reports whether dependencies are actually reachable, not just that the
// process is alive — a health check that always returns ok is not a check.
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
