// Read-only mode for accounts without a running licence.
//
// An account whose licence has expired or been paused, or whose trial has
// ended, keeps signing in and keeps reading everything it created. What stops
// is creating: a new assessment, an invitation, an interview link, an edit.
// Every one of those is a POST, PATCH, PUT or DELETE and every read is a GET or
// HEAD, so gating on the method covers all of them - including a route added
// after this was written - without touching a single existing handler.
//
// Mounted as a prefix guard in app.js over /api/recruiter.

import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { store } from '../data/store.js';
import { accountState } from '../domain/billing/billingCycle.js';
import { publicLicence } from '../domain/licence/licence.js';

function readToken(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

/** The 403 body. One shape, so the client has one thing to recognise. */
function readOnlyResponse(res, state) {
  return res.status(403).json({
    error: state.message || 'This account is read-only.',
    code: 'LICENCE_INACTIVE',
    readOnly: true,
    reason: state.reason,
    licence: publicLicence(state.licence),
    supportEmail: env.supportEmail,
  });
}

/**
 * Refuses a request from a signed-in recruiter whose account is read-only.
 * Anything it cannot identify as a recruiter is passed through: the route's
 * own guard answers a missing or bad token properly.
 */
export async function guardInactiveAccounts(req, res, next) {
  try {
    const token = readToken(req);
    if (!token) return next();

    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret);
    } catch {
      return next();
    }
    if (payload?.role !== 'recruiter' || !payload.email) return next();

    const user = await store.getUser(payload.email);
    if (!user) return next();

    const state = accountState(user);
    if (state.active) return next();
    return readOnlyResponse(res, state);
  } catch (err) {
    // A store outage must not lock every customer out.
    console.error('[account] licence check failed:', err.message);
    next();
  }
}

/** The same check for a router that has already authenticated. */
export async function requireActiveAccount(req, res, next) {
  try {
    const user = req.account || await store.getUser(req.user.email);
    if (!user) return next();
    req.account = user;
    const state = accountState(user);
    if (state.active) return next();
    return readOnlyResponse(res, state);
  } catch (err) {
    console.error('[account] licence check failed:', err.message);
    next();
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Prefix guard: reads always pass, writes need a running licence or trial. */
export function guardInactiveWrites(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  return guardInactiveAccounts(req, res, next);
}
