// One at a time, per account.
//
// The quota counter is already atomic, so a free account cannot end up with
// four assessments however many requests arrive together. But "the count is
// right" is not the same as "the flow is sane", and two things were still
// wrong:
//
//   · Generating an assessment makes several AI calls and takes tens of
//     seconds. A recruiter who opens a second tab - or double-clicks, or
//     retries because the first one looked stuck - pays for that generation
//     twice and gets two assessments they only asked for once. On an unlimited
//     plan no quota check catches this at all, because there is no quota.
//
//   · On the free plan the second request is refused, which is correct, but
//     the refusal arrives while the first is still running. If the first then
//     FAILS, its slot is refunded - so the recruiter was told "no allowance
//     left" a moment before the allowance came back. The state was accurate at
//     every instant and confusing across them.
//
// So: while a creation is in flight for an account, another cannot start. The
// second request is told to wait rather than being quietly queued, because a
// queued 30-second request looks identical to a hung one.
//
// Deliberately per-account rather than global - two different customers
// creating assessments at the same time is normal traffic, not contention.

import { store } from '../data/store.js';

/**
 * @param scope  a short name for what is being guarded, so two different
 *               one-at-a-time operations cannot block each other
 * @param ttlSeconds  how long the lock may survive a crashed request
 */
export function singleFlight(scope, { ttlSeconds = 180, message } = {}) {
  return (req, res, next) => {
    (async () => {
      const email = req.user?.email;
      // No identified account means nothing to serialise on; the route's own
      // auth guard will answer it.
      if (!email) return next();

      const name = `${scope}:${String(email).trim().toLowerCase()}`;
      const token = await store.acquireNamedLock(name, ttlSeconds);

      if (!token) {
        return res.status(409).json({
          error: message
            || 'Another request is still being processed on this account. '
               + 'Wait for it to finish, then try again.',
          code: 'ALREADY_IN_PROGRESS',
        });
      }

      // Released when the response finishes, whatever the outcome - success,
      // validation failure, or an error thrown deeper in. 'close' as well as
      // 'finish', so a client that disconnects mid-generation does not leave
      // the account locked until the TTL expires.
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        store.releaseNamedLock(name, token)
          .catch(err => console.error(`[flight] could not release ${name}:`, err.message));
      };

      res.on('finish', release);
      res.on('close', release);

      next();
    })().catch(next);
  };
}
