// Keeps a deactivated account out.
//
// Deactivation has to hold in two places, and they are not the same place:
//
//   · the door - POST /api/auth/login, so a suspended customer cannot start a
//     new session. Handled in routes/auth.js.
//   · the rooms - every authenticated endpoint, so a session minted *before*
//     the suspension stops working too. A recruiter token lives for seven days,
//     so blocking only the login would leave a suspended account fully usable
//     for the rest of the week.
//
// This file covers the second case. It is mounted as a prefix guard in app.js
// rather than added to each router, so no existing route had to change and a
// route added later is covered by default.

import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { store } from '../data/store.js';
import { accountState, ACCOUNT_INACTIVE } from '../domain/billing/billingCycle.js';

function readToken(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

/**
 * Accounts whose grace window has just run out are switched off here as well
 * as by the hourly sweep, so the ledger catches up on first contact instead of
 * waiting for the next run. Tracked in-process so a burst of requests from one
 * suspended account writes once rather than once per request.
 */
const persisting = new Set();

function persistSuspension(email, reason) {
  if (persisting.has(email)) return;
  persisting.add(email);
  store.setAccountStatus(email, {
    status: ACCOUNT_INACTIVE,
    reason,
    by: 'system',
    note: 'Grace period elapsed without a renewal payment.',
  })
    .catch(err => console.error(`[account] could not suspend ${email}:`, err.message))
    .finally(() => persisting.delete(email));
}

/** The 403 body. One shape, so the client has one thing to recognise. */
function inactiveResponse(res, state) {
  return res.status(403).json({
    error: state.message,
    code: 'ACCOUNT_INACTIVE',
    accountStatus: state.status,
    reason: state.reason,
    deactivatedAt: state.deactivatedAt,
    // Reactivation is deliberately not self-service - say so, rather than
    // sending someone to a payment page that will not let them back in.
    reactivation: 'admin-only',
    supportEmail: env.supportEmail,
  });
}

/**
 * Prefix guard. Verifies the bearer token itself rather than relying on an
 * earlier middleware, because it runs before the routers that authenticate.
 *
 * Anything it cannot positively identify as a signed-in recruiter is passed
 * straight through: a missing, malformed or non-recruiter token is not this
 * middleware's problem, and the route's own guard will answer it properly.
 */
export async function guardInactiveAccounts(req, res, next) {
  try {
    const token = readToken(req);
    if (!token) return next();

    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret);
    } catch {
      return next();   // invalid or expired - requireAuth will say so
    }
    if (payload?.role !== 'recruiter' || !payload.email) return next();

    const user = await store.getUser(payload.email);
    if (!user) return next();   // requireAuth's own "account no longer exists"

    const state = accountState(user);
    if (state.active) return next();

    if (state.derived) persistSuspension(user.email, state.reason);
    return inactiveResponse(res, state);
  } catch (err) {
    // A store outage must not lock every customer out. The route behind this
    // will fail loudly on its own if Redis is genuinely down.
    console.error('[account] status check failed:', err.message);
    next();
  }
}

/**
 * The same check for a router that has already authenticated - reads
 * `req.user` instead of the header. Nothing uses it yet; it is here so a route
 * that needs the guarantee locally does not have to re-derive it.
 */
export async function requireActiveAccount(req, res, next) {
  try {
    const user = req.account || await store.getUser(req.user.email);
    if (!user) return next();
    req.account = user;

    const state = accountState(user);
    if (state.active) return next();

    if (state.derived) persistSuspension(user.email, state.reason);
    return inactiveResponse(res, state);
  } catch (err) {
    console.error('[account] status check failed:', err.message);
    next();
  }
}

// ── Read-only mode ───────────────────────────────────────────────────────
// The blanket guard above is the hard lockout: a suspended session is refused
// everywhere. That turned out to be too much. It also blocked the two things a
// suspended customer legitimately needs - seeing the work they have already
// done, and paying the invoice that gets them reopened - so the only route out
// of a lapsed plan ran through support.
//
// What actually has to stop is *creating*: a new assessment, a new candidate
// invitation, a new interview link, a topic added to an existing assessment, a
// fresh AI-disclosure run. Every one of those is a POST, PATCH, PUT or DELETE,
// and every read is a GET or a HEAD - so gating on the method covers all of
// them, including a route added after this was written, without touching a
// single existing handler.
//
// Payments are not gated here at all: /api/billing is mounted outside this
// guard, because a payment is only possible with a valid session token and
// refusing it would leave the customer with no way back in.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Prefix guard for read-only mode. A safe method passes straight through; a
 * mutating one is handed to the full check above and answered with the same
 * 403 body, so the client has exactly one shape to recognise either way.
 */
export function guardInactiveWrites(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  return guardInactiveAccounts(req, res, next);
}
