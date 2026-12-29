import './config/quietConsole.js';
import 'dotenv/config';
import { createServer } from 'http';
import { Server as SocketIO } from 'socket.io';
import { env, allowedOrigins, assertEnv, envWarnings, isProd } from './config/env.js';
import app from './app.js';
import { registerInterviewSockets } from './sockets/interview.js';
import { activeProvider, allProviders } from './services/llm.js';
import { stopCopilot } from './services/providers/copilot.js';
import { startDunningScheduler, stopDunningScheduler } from './jobs/dunning.js';
import { startWorker, stopWorker } from './jobs/queue.js';
import { startRetentionScheduler } from './jobs/retention.js';
// Registers the handlers on import. Nothing else uses it, which is why the
// import looks unused - it is the side effect that matters.
import './jobs/sendMail.js';
import { reportOnBoot } from './config/configDoctor.js';
import { verifyBrandLogo } from './config/brandAsset.js';
import { isLiveDeploymentOrigin, startDeploymentCache } from './domain/deployments/deployments.js';
import { startDataCopyScheduler } from './domain/deployments/copyData.js';

try {
  assertEnv();
} catch (err) {
  console.error(`\n[boot] ${err.message}\n`);
  process.exit(1);
}

for (const warning of envWarnings()) console.warn(`[boot] ${warning}`);

const httpServer = createServer(app);

const io = new SocketIO(httpServer, {
  cors: {
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      const cleaned = origin.replace(/\/$/, '');
      if (allowedOrigins.includes(cleaned)) return callback(null, true);
      if (!isProd && /^http:\/\/localhost:\d+$/.test(cleaned)) return callback(null, true);
      // Live client domains from the admin panel, same as the HTTP CORS check in app.js.
      isLiveDeploymentOrigin(cleaned)
        .catch(() => false)
        .then(ok => (ok ? callback(null, true) : callback(new Error('Origin not allowed'))));
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
  // Allow polling as a fallback; websocket-only breaks behind some proxies.
  transports: ['websocket', 'polling'],
});

registerInterviewSockets(io);

httpServer.listen(env.port, () => {
  console.log(`[boot] AI4RECRUIT API listening on port ${env.port} (${env.nodeEnv})`);
  const configured = allProviders().filter(p => p.configured);
  console.log(`[boot] AI providers: ${
    configured.length
      ? configured.map(p => `${p.label} (${p.model || 'no model set'})${p.id === activeProvider() ? ' [default]' : ''}`).join(', ')
      : 'none configured'
  }`);
  console.log(`[boot] Allowed origins: ${allowedOrigins.join(', ')}`);

  // Expires lapsed subscriptions and sends the renewal / grace / suspension
  // mail that goes with each step. Started after listen so a slow first pass
  // over the customer index cannot delay the health check.
  startDunningScheduler();
  startWorker();
  startRetentionScheduler();
  // Live client domains, held in memory for CORS and emailed links.
  startDeploymentCache();
  // What a client's account made on our site, brought to its own address.
  startDataCopyScheduler();

  // Settings whose failure is otherwise silent - a logo URL that serves HTML,
  // emailed links pointing at a site that is not this one, an unverified
  // sending domain. Printed last so it is the block still on screen.
  reportOnBoot();

  // One network check, after the port is open so it cannot delay startup: does
  // EMAIL_LOGO_URL actually return an image? If not, fall back to this
  // server's own copy rather than putting a broken image in every email.
  verifyBrandLogo().catch(err => console.error('[brand] logo check failed:', err.message));
});

// ── Graceful shutdown ────────────────────────────────────────────────────
// Railway and most container hosts send SIGTERM. Without this, in-flight
// requests are killed mid-write.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} received, closing server`);
  stopDunningScheduler();
  stopWorker();
  // The Copilot runtime is a child process; stop it rather than orphan it.
  stopCopilot().catch(() => {});
  io.close();
  httpServer.close(() => {
    console.log('[shutdown] closed cleanly');
    process.exit(0);
  });
  setTimeout(() => {
    console.warn('[shutdown] forced exit after 10s');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
  shutdown('uncaughtException');
});
