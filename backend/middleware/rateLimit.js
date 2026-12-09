import { redis } from '../data/store.js';
import { isTestAccount } from '../domain/identity/testMode.js';

/**
 * Fixed-window rate limiter backed by Redis so limits hold across restarts and
 * multiple server instances. Applied to auth and candidate verification, which
 * were previously unlimited - a 6-digit code with unlimited guesses is a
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

      // maxFn lets one preset raise its ceiling for a specific request without
      // loosening it for everyone. Deliberately a bigger allowance rather than
      // an exemption: a bypass would be an unmetered endpoint.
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

/**
 * Runs several limiters in order, so a request has to pass all of them.
 *
 * One key is never enough. A limiter keyed only by IP is beaten by changing
 * IP - a botnet, a proxy pool, a phone toggling airplane mode - and a limiter
 * keyed only by email is beaten by changing email. Each closes the other's
 * hole, so the pair is what actually holds.
 */
export function compose(...limiters) {
  return (req, res, next) => {
    let i = 0;
    const step = (err) => {
      if (err) return next(err);
      const limiter = limiters[i];
      i += 1;
      if (!limiter) return next();
      // A limiter that has already answered (429) never calls next, so the
      // chain stops there on its own.
      return limiter(req, res, step);
    };
    step();
  };
}

/** Normalised email from the body, for keying a limiter by who is targeted. */
const bodyEmail = (req) => String(req.body?.email || '').trim().toLowerCase() || null;

// ── Presets used across the API ──────────────────────────────────────────

/**
 * Sign-in.
 *
 * Two buckets, because the two attacks are different shapes:
 *
 *   by IP     one machine trying many accounts - credential stuffing
 *   by email  many machines trying one account - a targeted brute force,
 *             which the IP bucket alone does nothing about
 *
 * The per-IP figure is unchanged, so nothing that passed before fails now.
 */
export const authLimiter = compose(
  rateLimit({ name: 'auth', max: 10, windowSeconds: 15 * 60 }),
  rateLimit({
    name: 'auth-email',
    max: 10,
    windowSeconds: 15 * 60,
    // No email in the body means nothing to key on; the IP bucket above still
    // applies, so the request is not unlimited.
    keyFn: (req) => bodyEmail(req) || `ip:${clientIp(req)}`,
  }),
);

/**
 * Sign-up.
 *
 * Three buckets. The first two are the same reasoning as sign-in; the third is
 * the one that matters for the database.
 *
 * Every signup writes a row, and rows are the thing an attacker is trying to
 * manufacture. Per-IP alone does not stop that - a thousand addresses at five
 * an hour is five thousand accounts an hour, which fills the store and buries
 * real customers in noise. A ceiling across ALL signups bounds the damage
 * regardless of how the requests are spread.
 *
 * It is set high enough that it cannot plausibly be reached by real traffic on
 * a product of this size, so a legitimate customer never meets it; if it is
 * ever hit, that is itself the signal worth having.
 */
export const signupLimiter = compose(
  rateLimit({ name: 'signup', max: 5, windowSeconds: 60 * 60 }),
  rateLimit({
    name: 'signup-email',
    max: 3,
    windowSeconds: 60 * 60,
    keyFn: (req) => bodyEmail(req) || `ip:${clientIp(req)}`,
  }),
  rateLimit({
    name: 'signup-global',
    max: 200,
    windowSeconds: 60 * 60,
    keyFn: () => 'all',
  }),
);
// Testing the candidate flow means running it over and over, and five OTP
// requests per quarter hour is nowhere near enough for that. Worse, the bucket
// is keyed by IP: a review farm shares outbound addresses, so several reviewers
// drain one bucket between them and a working app looks broken.
//
// The named review addresses therefore get a bucket of their own, keyed by
// email, plus a much larger ceiling. Keyed separately in both directions - a
// tester never eats the allowance a real candidate behind the same NAT needs,
// and the shared counter never throttles a tester. Everyone else is unchanged.
const REVIEW_ALLOWANCE = 200;

const reviewerCeiling = (base) => (req) =>
  (isTestAccount(req.body?.candidateEmail) ? REVIEW_ALLOWANCE : base);

const reviewerBucket = (req) => {
  const email = req.body?.candidateEmail;
  return isTestAccount(email)
    ? `review:${String(email).trim().toLowerCase()}`
    : clientIp(req);
};

export const otpRequestLimiter = rateLimit({
  name: 'otp-req', max: 5, windowSeconds: 15 * 60,
  keyFn: reviewerBucket, maxFn: reviewerCeiling(5),
});
export const otpVerifyLimiter = rateLimit({
  name: 'otp-verify', max: 10, windowSeconds: 15 * 60,
  keyFn: reviewerBucket, maxFn: reviewerCeiling(10),
});
export const runCodeLimiter = rateLimit({ name: 'run-code', max: 60, windowSeconds: 10 * 60 });
export const generateLimiter = rateLimit({
  name: 'generate',
  max: 20,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || clientIp(req),
});

/**
 * Reading a job description into a draft form.
 *
 * One model call each, charged to us and to nobody else - an account looping
 * over the same JD is free AI usage on our bill. Looser than generation
 * because re-reading a JD after editing it is a normal thing to do, and the
 * call is small and quick.
 */
export const jdDraftLimiter = rateLimit({
  name: 'jd-draft',
  max: 40,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || clientIp(req),
});

/**
 * Swapping single questions in the review step. Each one is a small model
 * call; generous enough to fix every question on a long paper, tight enough
 * that a loop cannot run up the AI bill. Whole-paper generation and
 * regeneration use generateLimiter above.
 */
export const questionRegenLimiter = rateLimit({
  name: 'question-regen',
  max: 80,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || clientIp(req),
});

/**
 * Photos a candidate attaches to case-study answers. Per session, because
 * that is the thing being protected from a loop: a real answer needs a few
 * photos, not hundreds.
 */
export const answerImageLimiter = rateLimit({
  name: 'answer-image',
  max: 30,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.params?.sessionId || clientIp(req),
});

/** Re-marking written answers with the AI - one model call per press. */
export const regradeLimiter = rateLimit({
  name: 'regrade',
  max: 60,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || clientIp(req),
});
