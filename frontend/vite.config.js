import { defineConfig, createLogger } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Where the dev server forwards /api.
 *
 * Read from backend/.env rather than hard-coded, so changing PORT there does
 * not silently break the proxy - that failure looks exactly like "the backend
 * is down" and costs an afternoon. VITE_DEV_API_TARGET overrides it outright.
 */
function apiTarget() {
  if (process.env.VITE_DEV_API_TARGET) return process.env.VITE_DEV_API_TARGET;

  try {
    const envFile = fs.readFileSync(path.resolve(here, '../backend/.env'), 'utf8');
    const port = envFile.match(/^PORT\s*=\s*(\d+)/m)?.[1];
    if (port) return `http://localhost:${port}`;
  } catch {
    // No backend/.env yet - the documented default below is right.
  }
  return 'http://localhost:5000';
}

const target = apiTarget();

/**
 * Turns a dead backend into one readable line instead of a stack trace.
 *
 * Two things produce these, and they mean different things:
 *
 *   ECONNREFUSED - nothing is listening. The backend is not running.
 *   ECONNRESET   - it was listening and went away mid-request. Almost always
 *                  nodemon restarting after a file save, which is harmless and
 *                  clears itself in a second.
 *
 * Vite's default handler prints a Node stack trace for both. The trace says
 * nothing useful and buries the one fact that matters, and it leaves the
 * request hanging, so the browser reports a generic network error rather than
 * something the app can explain. This answers with JSON the client already
 * knows how to display.
 */
function quietProxyErrors(proxy) {
  let lastWarned = 0;

  proxy.on('error', (err, req, res) => {
    const restarting = err.code === 'ECONNRESET';

    // At most one line every few seconds: a single page load fires several
    // requests at once, and they would all report the same outage.
    const now = Date.now();
    if (now - lastWarned > 3000) {
      lastWarned = now;
      console.log(
        restarting
          ? '\n  [api] backend restarted mid-request - this clears itself\n'
          : `\n  [api] cannot reach the backend at ${target}\n`
            + '        start it with:  npm run dev:backend   (or npm run dev from the repo root)\n'
      );
    }

    // The proxy error can arrive after the response has already begun.
    if (res.headersSent || res.writableEnded) return;

    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      error: restarting
        ? 'The server restarted. Try that again in a moment.'
        : 'Cannot reach the server. Is the backend running?',
      code: 'BACKEND_UNREACHABLE',
    }));
  });
}

/**
 * Vite logs its own proxy error on top of the handler above, as a Node stack
 * trace:
 *
 *   [vite] http proxy error: /api/auth/me
 *   AggregateError [ECONNREFUSED]:
 *       at internalConnectMultiple (node:net:1135:18)
 *       ...
 *
 * Registering an 'error' listener does not replace that, so both appear and the
 * useful line is buried under the useless one. This drops just those messages -
 * every other error Vite reports is passed through untouched, because silencing
 * a logger wholesale is how a real failure goes unnoticed.
 */
function loggerWithoutProxyNoise() {
  const logger = createLogger();
  const isProxyNoise = (msg) =>
    typeof msg === 'string'
    && (msg.includes('http proxy error')
      || msg.includes('AggregateError')
      || msg.includes('ECONNREFUSED')
      || msg.includes('ECONNRESET'));

  return {
    ...logger,
    error(msg, options) {
      if (isProxyNoise(msg)) return;
      logger.error(msg, options);
    },
    warn(msg, options) {
      if (isProxyNoise(msg)) return;
      logger.warn(msg, options);
    },
  };
}

/**
 * Where built assets are loaded from.
 *
 * The app is served at the root of www.ai4recruit.com, so '/' is right there.
 * On a client domain (www.example.com/campus-recruit, proxied to us) a root path
 * would hit the client's own site, so production builds set
 * VITE_ASSET_BASE=https://www.ai4recruit.com/ and every script, stylesheet
 * and chunk is fetched from our origin directly. The router's basename is not
 * taken from this: it comes from the client domain at runtime (lib/deployment.js).
 */
function assetBase() {
  const value = String(process.env.VITE_ASSET_BASE || '').trim();
  // Vercel's production build is the one client domains load, so it defaults
  // to our own origin; previews and local builds keep '/'.
  if (!value && process.env.VERCEL_ENV === 'production') return 'https://www.ai4recruit.com/';
  if (!value) return '/';
  return value.endsWith('/') ? value : `${value}/`;
}

export default defineConfig({
  base: assetBase(),
  customLogger: loggerWithoutProxyNoise(),
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target,
        changeOrigin: true,
        configure: quietProxyErrors,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
