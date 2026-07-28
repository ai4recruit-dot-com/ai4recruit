import { redis } from '../store.js';

/**
 * Fixed-window rate limiter backed by Redis so limits hold across restarts and
 * multiple server instances. Applied to auth and candidate verification, which
 * were previously unlimited — a 6-digit code with unlimited guesses is a
 * 10-second brute force.
 *
 * Fails open: if Redis is unreachable the request proceeds rather than taking
 * the whole API down.
 */
export function rateLimit({ name, max, windowSeconds, keyFn }) {
  return async (req, res, next) => {
    try {
      const who = keyFn ? keyFn(req) : clientIp(req);
      const key = `ratelimit:${name}:${who}`;

      const hits = await redis.incr(key);
      if (hits === 1) await redis.expire(key, windowSeconds);

      if (hits > max) {
        const ttl = await redis.ttl(key);
        const retryAfter = ttl > 0 ? ttl : windowSeconds;
        res.setHeader('Retry-After', String(retryAfter));
        return res.status(429).json({
          error: `Too many attempts. Try again in ${formatWait(retryAfter)}.`,
          retryAfter,
        });
      }

      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - hits)));
      next();
    } catch {
      next();
    }
  };
}

export function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function formatWait(seconds) {
  if (seconds < 60) return `${seconds} seconds`;
  const mins = Math.ceil(seconds / 60);
  return `${mins} minute${mins === 1 ? '' : 's'}`;
}

// Presets used across the API.
export const authLimiter = rateLimit({ name: 'auth', max: 10, windowSeconds: 15 * 60 });
export const signupLimiter = rateLimit({ name: 'signup', max: 5, windowSeconds: 60 * 60 });
export const otpRequestLimiter = rateLimit({ name: 'otp-req', max: 5, windowSeconds: 15 * 60 });
export const otpVerifyLimiter = rateLimit({ name: 'otp-verify', max: 10, windowSeconds: 15 * 60 });
export const runCodeLimiter = rateLimit({ name: 'run-code', max: 60, windowSeconds: 10 * 60 });
export const generateLimiter = rateLimit({
  name: 'generate',
  max: 20,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || clientIp(req),
});
