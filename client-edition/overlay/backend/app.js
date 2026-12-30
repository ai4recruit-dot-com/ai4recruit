import express from 'express';
import cors from 'cors';
import { allowedOrigins, isProd } from './config/env.js';
import { store, LockBusyError } from './data/store.js';
import { HttpError } from './shared/validate.js';
import { requireLicenceToWrite } from './middleware/licence.js';
import { checkSession } from './middleware/session.js';

import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import recruiterRoutes from './routes/recruiter.js';
import reportRoutes from './routes/report.js';
import complianceRoutes from './routes/compliance.js';
import interviewRoutes, { publicInterviewRouter } from './routes/interview.js';
import offerRoutes, { publicOfferRouter } from './routes/offer.js';
import openingRoutes, { publicApplyRouter } from './routes/openings.js';
import brandingRoutes from './routes/branding.js';
import candidateRoutes from './routes/candidate.js';
import privacyRoutes, { recruiterPrivacyRouter } from './routes/privacy.js';
import supportRoutes from './routes/support.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  if (isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

// Only the website named in FRONTEND_URL may call this API from a browser.
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    if (!isProd && /^http:\/\/localhost:\d+$/.test(origin)) return callback(null, true);
    return callback(new Error(`Origin ${origin} is not allowed by CORS`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
}));

// Webcam pictures and resume text need more room than everything else.
app.use('/api/assess', express.json({ limit: '2mb' }));
app.use('/api/recruiter/openings', express.json({ limit: '2mb' }));
app.use(express.json({ limit: '256kb' }));

app.get('/api/health', async (req, res) => {
  const databaseOk = await store.ping();
  res.status(databaseOk ? 200 : 503).json({
    status: databaseOk ? 'ok' : 'degraded',
    checks: { database: databaseOk ? 'ok' : 'unreachable' },
    uptime: Math.round(process.uptime()),
  });
});

app.use(checkSession);
// People's data requests have a legal deadline, so they are answered without a running licence too.
app.use('/api/recruiter/privacy', recruiterPrivacyRouter);
app.use('/api/recruiter', requireLicenceToWrite);

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/recruiter/assessments', recruiterRoutes);
app.use('/api/recruiter/assessments', reportRoutes);
app.use('/api/recruiter/assessments', complianceRoutes);
app.use('/api/recruiter/interviews', interviewRoutes);
app.use('/api/recruiter/offers', offerRoutes);
app.use('/api/recruiter/openings', openingRoutes);
app.use('/api/recruiter/branding', brandingRoutes);
// Reached by candidates, without an account.
app.use('/api/assess', candidateRoutes);
app.use('/api/apply', publicApplyRouter);
app.use('/api/interview', publicInterviewRouter);
app.use('/api/offers', publicOfferRouter);
app.use('/api/privacy', privacyRoutes);
app.use('/api/support', supportRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ error: `No such endpoint: ${req.method} ${req.originalUrl}` });
});

// Routes throw; this is the only place that writes an error answer.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof LockBusyError) {
    res.setHeader('Retry-After', '1');
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err instanceof HttpError) {
    const { code, ...rest } = err.details || {};
    return res.status(err.status).json({
      error: err.message,
      ...(code ? { code } : {}),
      ...(Object.keys(rest).length ? { details: rest } : {}),
    });
  }
  if (err?.message?.includes('not allowed by CORS')) return res.status(403).json({ error: 'This origin is not permitted.' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
  if (err instanceof SyntaxError && 'body' in err) return res.status(400).json({ error: 'Request body is not valid JSON.' });

  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  return res.status(500).json({ error: isProd ? 'Something went wrong on our end.' : (err.message || 'Internal server error') });
});

export default app;
