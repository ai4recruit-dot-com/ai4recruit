import 'dotenv/config';
import { createServer } from 'node:http';
import { Server as SocketIO } from 'socket.io';
import { env, allowedOrigins, assertEnv, envWarnings, isProd } from './config/env.js';

try {
  assertEnv();
} catch (err) {
  console.error(`\n[start] ${err.message}\n`);
  process.exit(1);
}

const { default: app } = await import('./app.js');
const { registerInterviewSockets } = await import('./sockets/interview.js');
const { allProviders } = await import('./services/llm.js');
const { startWorker, stopWorker } = await import('./jobs/queue.js');
const { startRetentionScheduler } = await import('./jobs/retention.js');
const { licenceState } = await import('./domain/licence/licence.js');
await import('./jobs/sendMail.js'); // registers the email jobs

for (const warning of envWarnings()) console.warn(`[start] ${warning}`);

const httpServer = createServer(app);

const io = new SocketIO(httpServer, {
  cors: {
    origin(origin, callback) {
      const local = !isProd && /^http:\/\/localhost:\d+$/.test(origin || '');
      if (!origin || allowedOrigins.includes(origin) || local) return callback(null, true);
      return callback(new Error('Origin not allowed'));
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
});
registerInterviewSockets(io);

httpServer.listen(env.port, () => {
  const licence = licenceState();
  const ai = allProviders().filter(p => p.configured).map(p => p.label);
  console.log(`[start] ${env.brandName} API is running on port ${env.port} (${env.nodeEnv})`);
  console.log(`[start] Licence: ${licence.active ? `active until ${licence.endsAt.slice(0, 10)}` : licence.message}`);
  console.log(`[start] AI providers: ${ai.join(', ') || 'none'}`);
  console.log(`[start] Website: ${allowedOrigins.join(', ')}`);
  startWorker();
  startRetentionScheduler();
});

// Hosts send SIGTERM before a restart. Requests in progress are finished first.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[stop] ${signal} received`);
  stopWorker();
  io.close();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
  shutdown('uncaughtException');
});
