// Shared plumbing for the test-case register.
//
// Two things the register needs and neither built-in gives it:
//
//   · an in-memory store, so a test can create users, offers and sessions
//     without touching a real customer's data
//   · a way to call an express route directly, middleware chain included, so
//     what is tested is what the API actually runs rather than a copy of its
//     logic
//
// The Upstash client cannot be stubbed - its methods are non-writable own
// properties - so anything that depends on a Redis primitive (the quota lock,
// the rate-limit counters) runs against the real store with throwaway keys.
// Everything else is stubbed at the `store` object.

import { HttpError } from '../../shared/validate.js';
import { signRecruiterToken, signCandidateToken } from '../../middleware/auth.js';

/** A unique suffix per run, so two runs cannot collide on a shared key. */
export const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/**
 * Replaces the store's methods with in-memory maps.
 *
 * Returns the maps so a test can seed and inspect them, plus `restore()` for
 * the few cases that need the real thing back.
 */
export function memoryStore(store) {
  const original = {};
  const db = {
    users: new Map(),
    assessments: new Map(),
    offers: new Map(),
    interviews: new Map(),
    otps: new Map(),
    verified: new Set(),
    resets: new Map(),
    resetPointers: new Map(),
    invoices: new Map(),
  };

  const key = (e) => String(e || '').trim().toLowerCase();

  const stubs = {
    // ── Users ──
    getUser: async (e) => db.users.get(key(e)) || null,
    userExists: async (e) => db.users.has(key(e)),
    saveUser: async (u) => { db.users.set(key(u.email), u); return u; },
    updateUser: async (e, fn) => {
      const u = db.users.get(key(e));
      if (!u) return null;
      fn(u);
      return u;
    },
    getAllUsers: async () => [...db.users.values()],

    // ── Assessments & sessions ──
    getAssessment: async (id) => db.assessments.get(id) || null,
    getAssessmentDoc: async (id) => db.assessments.get(id) || null,
    saveAssessment: async (a) => { db.assessments.set(a.id, a); return a; },
    deleteAssessment: async (id) => db.assessments.delete(id),
    updateAssessment: async (id, fn) => {
      const a = db.assessments.get(id);
      if (!a) return null;
      const r = fn(a);
      return r === undefined ? a : r;
    },
    getAssessmentsByRecruiter: async (e) =>
      [...db.assessments.values()].filter(a => key(a.recruiterId) === key(e)).map(a => ({
        ...a,
        sessionCount: (a.sessions || []).length,
        completedCount: (a.sessions || []).filter(s => s.status === 'completed').length,
      })),
    findSessionByEmail: async (aid, e) =>
      (db.assessments.get(aid)?.sessions || []).find(s => key(s.candidateEmail) === key(e)) || null,
    getInvite: async (aid, e) =>
      (db.assessments.get(aid)?.invites || []).find(i => key(i.candidateEmail) === key(e)) || null,
    countInvites: async (aid) => (db.assessments.get(aid)?.invites || []).length,
    getSession: async (aid, sid) =>
      (db.assessments.get(aid)?.sessions || []).find(s => s.id === sid) || null,
    addSession: async (aid, s) => {
      const a = db.assessments.get(aid);
      if (!a) return null;
      a.sessions = [...(a.sessions || []), s];
      return s;
    },
    addSessionUnique: async (aid, s) => {
      const a = db.assessments.get(aid);
      if (!a) return null;
      const clash = (a.sessions || []).find(x => key(x.candidateEmail) === key(s.candidateEmail));
      if (clash) return { conflict: { completed: clash.status === 'completed' } };
      a.sessions = [...(a.sessions || []), s];
      return { session: s };
    },
    updateSession: async (aid, sid, fn) => {
      const s = (db.assessments.get(aid)?.sessions || []).find(x => x.id === sid);
      if (!s) return null;
      fn(s);
      return s;
    },
    addInvite: async (aid, invite) => {
      const a = db.assessments.get(aid);
      if (!a) return null;
      const invites = a.invites || [];
      const at = invites.findIndex(i => key(i.candidateEmail) === key(invite.candidateEmail));
      if (at !== -1) invites[at] = { ...invites[at], ...invite };
      else invites.push(invite);
      a.invites = invites;
      return invite;
    },
    setSessionDecisions: async (aid, ids, decision) => {
      const a = db.assessments.get(aid);
      if (!a) return null;
      const wanted = new Set(ids);
      const at = new Date().toISOString();
      const changed = [];
      for (const s of a.sessions || []) {
        if (!wanted.has(s.id) || s.status !== 'completed') continue;
        s.decision = decision || null;
        s.decidedAt = decision ? at : null;
        changed.push({ id: s.id, decision: s.decision });
      }
      return changed;
    },
    addInvites: async (aid, list) => {
      if (!db.assessments.get(aid)) return null;
      for (const invite of list) await stubs.addInvite(aid, invite);
      return list.length;
    },

    // ── One-time codes ──
    saveOtp: async (e, scope, codeHash, ttl) => {
      db.otps.set(`${scope}:${key(e)}`, { codeHash, attempts: 0, ttl, createdAt: Date.now() });
    },
    getOtp: async (e, scope) => db.otps.get(`${scope}:${key(e)}`) || null,
    bumpOtpAttempts: async (e, scope) => {
      const r = db.otps.get(`${scope}:${key(e)}`);
      if (r) r.attempts = (r.attempts || 0) + 1;
      return r;
    },
    clearOtp: async (e, scope) => db.otps.delete(`${scope}:${key(e)}`),
    markVerified: async (e, scope) => db.verified.add(`${scope}:${key(e)}`),
    isVerified: async (e, scope) => db.verified.has(`${scope}:${key(e)}`),

    // ── Password resets ──
    // Mirrors the real store: issuing a link retires the account's previous
    // one, so only the newest reset token is ever live.
    savePasswordReset: async (hash, email, ttl) => {
      const owner = key(email);
      const previous = db.resetPointers.get(owner);
      if (previous && previous !== hash) db.resets.delete(previous);
      db.resets.set(hash, { email: owner, ttl, at: Date.now() });
      db.resetPointers.set(owner, hash);
      return { superseded: !!previous && previous !== hash };
    },
    getPasswordReset: async (hash) => db.resets.get(hash) || null,
    clearPasswordReset: async (hash) => {
      const record = db.resets.get(hash);
      db.resets.delete(hash);
      if (record && db.resetPointers.get(record.email) === hash) {
        db.resetPointers.delete(record.email);
      }
    },

    // ── Offers ──
    getOffer: async (id) => db.offers.get(id) || null,
    saveOffer: async (o) => { db.offers.set(o.id, o); return o; },
    getOffers: async (e) => [...db.offers.values()].filter(o => key(o.recruiterId) === key(e)),
    updateOffer: async (id, fn) => {
      const o = db.offers.get(id);
      if (!o) return null;
      fn(o);
      return o;
    },

    // ── Interviews ──
    saveInterview: async (i) => { db.interviews.set(i.id, i); return i; },
    getInterview: async (id) => db.interviews.get(id) || null,
    getInterviews: async (e) => [...db.interviews.values()].filter(i => key(i.recruiterId) === key(e)),
    updateInterview: async (id, fn) => {
      const i = db.interviews.get(id);
      if (!i) return null;
      fn(i);
      return i;
    },

    // ── Billing ──
    saveInvoice: async (e, inv) => { db.invoices.set(inv.id, { ...inv, recruiterEmail: key(e) }); return inv; },
    getInvoice: async (id) => db.invoices.get(id) || null,
    getInvoicesFor: async (e) => [...db.invoices.values()].filter(i => i.recruiterEmail === key(e)),
    getAllInvoices: async () => [...db.invoices.values()],
    updateInvoice: async (e, id, fn) => {
      const i = db.invoices.get(id);
      if (!i) return null;
      fn(i);
      return i;
    },
    startBillingPeriod: async (e, patch) => {
      const u = db.users.get(key(e));
      if (!u) return null;
      Object.assign(u, { planExpiresAt: patch.expiresAt, planActivatedAt: new Date().toISOString() });
      return u;
    },
    applyPlanChange: async (e, { plan }) => {
      const u = db.users.get(key(e));
      if (!u) return null;
      u.plan = plan;
      u.pendingPlanChange = null;
      return u;
    },
    setAccountStatus: async () => {},
    markDunningSent: async () => {},
    claimPaymentOnce: async () => true,
    saveOrder: async () => {},
    getOrder: async () => null,
    spendQuota: async (e) => db.users.get(key(e)) || null,
    refundQuota: async () => {},
  };

  for (const [name, fn] of Object.entries(stubs)) {
    original[name] = store[name];
    store[name] = fn;
  }

  return {
    db,
    /** Puts back the real implementations - needed for the Redis-backed ones. */
    restore(...names) {
      const list = names.length ? names : Object.keys(original);
      for (const n of list) {
        if (original[n] === undefined) delete store[n];
        else store[n] = original[n];
      }
    },
  };
}

/** Finds a route's full middleware chain on a router. */
export function chainOf(router, method, path) {
  const layer = router.stack.find(l => l.route?.path === path && l.route.methods[method]);
  if (!layer) throw new Error(`no ${method.toUpperCase()} ${path} on this router`);
  return layer.route.stack;
}

/**
 * Runs a middleware chain the way express would.
 *
 * Stops as soon as something answers, so a guard that refuses is observed
 * refusing rather than being run past.
 */
export async function callChain(stack, req) {
  let status = 200;
  let body = null;
  let ended = false;
  const headers = {};

  const res = {
    headers,
    setHeader(k, v) { headers[k] = v; },
    getHeader(k) { return headers[k]; },
    status(c) { status = c; return this; },
    json(o) { body = o; ended = true; return this; },
    send(o) { body = o; ended = true; return this; },
    end() { ended = true; return this; },
    on() {},
    get headersSent() { return ended; },
  };

  for (const layer of stack) {
    if (ended) break;
    // eslint-disable-next-line no-await-in-loop
    const passed = await new Promise((resolve, reject) => {
      let settled = false;
      const next = (err) => {
        settled = true;
        if (!err) return resolve(true);
        // Routes refuse by throwing; asyncRoute forwards to next(err) and the
        // central handler in app.js turns it into a response. Reproduce that
        // here, or a guard that correctly refuses looks like a crashed test.
        if (err instanceof HttpError) {
          const { code, ...rest } = err.details || {};
          status = err.status;
          body = {
            error: err.message,
            ...(code ? { code } : {}),
            ...(Object.keys(rest).length ? { details: rest } : {}),
          };
        } else {
          status = 500;
          body = { error: err.message || 'Internal server error' };
        }
        ended = true;
        return resolve(false);
      };
      Promise.resolve(layer.handle(req, res, next))
        .then(() => { if (!settled) resolve(ended ? false : true); })
        .catch(reject);
    });
    if (!passed && ended) break;
  }

  return { status, body, headers };
}

// Rate-limit counters live in real Redis, and every request used to arrive
// from the same hard-coded 10.0.0.1. So the buckets were shared by every case
// and, worse, survived between runs: after a few suite executions the OTP
// verify limiter had legitimately throttled that address and cases started
// failing with 429 for reasons that had nothing to do with what they test.
//
// Each request now carries its own caller identity, unique to the run, so a
// case is limited only by what it does itself. The cases that mean to exercise
// a limiter drive it through an explicit key of their own and are unaffected.
let callerSeq = 0;
const nextCaller = () => `test-${RUN}-${(callerSeq += 1)}`;

export const makeReq = (over = {}) => {
  const caller = over.ip || over.socket?.remoteAddress || nextCaller();
  const req = {
    body: {},
    params: {},
    query: {},
    headers: {},
    ip: caller,
    socket: { remoteAddress: caller },
    ...over,
  };

  // requireAuth trusts the Authorization header, never a pre-set req.user, so
  // a case that says `user: { email }` has to arrive holding a real token -
  // otherwise every guarded route answers 401 and the case under test never
  // runs. Sign one from the given user unless the case supplied its own.
  if (req.user?.email && !req.headers.authorization) {
    req.headers = {
      ...req.headers,
      authorization: `Bearer ${signRecruiterToken({
        email: req.user.email,
        name: req.user.name || 'Test Recruiter',
      })}`,
    };
  }

  // Likewise for candidate sessions.
  if (req.candidate?.sessionId && !req.headers.authorization) {
    req.headers = {
      ...req.headers,
      authorization: `Bearer ${signCandidateToken(req.candidate)}`,
    };
  }

  return req;
};
