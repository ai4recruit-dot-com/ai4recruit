import { redis } from '../store.js';
import { isTestAccount } from '../lib/testMode.js';

/**
 * Fixed-window rate limiter backed by Redis so limits hold across restarts and
 * multiple server instances. Applied to auth and candidate verification, which
 * were previously unlimited — a 6-digit code with unlimited guesses is a
 * 10-second brute force.
 *
 * Fails open: if Redis is unreachable the request proceeds rather than taking
 * the whole API down.
 */
export function rateLimit({ name, max, windowSeconds, keyFn, maxFn }) {
  return async (req, res, next) => {
    try {
      const who = keyFn ? keyFn(req) : clientIp(req);
      const key = `ratelimit:${name}:${who}`;

      // maxFn lets one preset raise its own ceiling for a specific request
      // without loosening it for everyone. Deliberately a higher limit rather
      // than an exemption: a bypass would be an unmetered endpoint, and this
      // is still a bounded one.
      const ceiling = maxFn ? maxFn(req) : max;

      const hits = await redis.incr(key);
      if (hits === 1) await redis.expire(key, windowSeconds);

      if (hits > ceiling) {
        const ttl = await redis.ttl(key);
        const retryAfter = ttl > 0 ? ttl : windowSeconds;
        res.setHeader('Retry-After', String(retryAfter));
        return res.status(429).json({
          error: `Too many attempts. Try again in ${formatWait(retryAfter)}.`,
          retryAfter,
        });
      }

      res.setHeader('X-RateLimit-Limit', String(ceiling));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, ceiling - hits)));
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
// A store reviewer walks the candidate flow over and over — they retry, they
// hand the build to a colleague, the listing gets resubmitted — and five
// requests per quarter hour is nowhere near enough for that. Worse, a review
// farm shares outbound IPs, so several reviewers exhaust one bucket between
// them and the app looks broken rather than rate-limited.
//
// So the named review addresses get a much larger allowance, not an exemption:
// the endpoint stays metered, and the whole thing disappears the moment
// TEST_MODE_ENABLED goes back to false.
const REVIEW_ALLOWANCE = 200;

const reviewerCeiling = (base) => (req) =>
  (isTestAccount(req.body?.candidateEmail) ? REVIEW_ALLOWANCE : base);

// A separate key space for the review addresses, so their attempts and a real
// candidate's never share a counter in either direction.
const reviewerBucket = (req) => {
  const email = req.body?.candidateEmail;
  return isTestAccount(email)
    ? `review:${String(email).trim().toLowerCase()}`
    : clientIp(req);
};

export const otpRequestLimiter = rateLimit({
  name: 'otp-req',
  max: 5,
  windowSeconds: 15 * 60,
  keyFn: reviewerBucket,
  maxFn: reviewerCeiling(5),
});
export const otpVerifyLimiter = rateLimit({
  name: 'otp-verify',
  max: 10,
  windowSeconds: 15 * 60,
  keyFn: reviewerBucket,
  maxFn: reviewerCeiling(10),
});
export const runCodeLimiter = rateLimit({ name: 'run-code', max: 60, windowSeconds: 10 * 60 });
export const generateLimiter = rateLimit({
  name: 'generate',
  max: 20,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || clientIp(req),
});
