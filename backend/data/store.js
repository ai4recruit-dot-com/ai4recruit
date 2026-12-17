import { Redis } from '@upstash/redis';
import { env } from '../config/env.js';
import { createPostgresRequester } from './postgres/client.js';
import { storeImage, readImage, deleteImage, deleteFolder, isMediaUrl } from '../services/media.js';

/**
 * The data store. With DATABASE_URL set, every command runs in PostgreSQL
 * (data/postgres/): the same client, the same calls, a different database
 * underneath. Without it, the older Upstash REST database is used.
 */
function createClient() {
  if (env.databaseUrl) {
    const requester = createPostgresRequester({
      url: env.databaseUrl,
      setupUrl: env.directUrl || env.databaseUrl,
      schema: env.databaseSchema,
      max: env.databasePoolMax,
    });
    // Concurrent calls are batched into one round trip, as the Upstash client does.
    return new Redis(requester).autoPipeline();
  }
  return new Redis({
    url: env.redisUrl,
    token: env.redisToken,
    // Two quick retries rather than the default five with long backoff, so a
    // Redis outage surfaces as a fast error instead of a hanging request.
    retry: { retries: 2, backoff: (attempt) => attempt * 150 },
  });
}

export const redis = createClient();
/** Which database is behind `redis`, for the health check and logs. */
export const databaseKind = env.databaseUrl ? 'postgres' : 'upstash';

/** Rejects if a Redis call outlives `ms`, so no request can hang on the store. */
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

const INDEX_KEY = 'assessments_index';
const USERS_INDEX = 'users_index';
const ADMINS_INDEX = 'admins_index';
// Every invoice on the platform, so the admin payment ledger is one index read
// rather than a scan of every customer document.
const INVOICES_INDEX = 'invoices_index';
// Queries left with the support widget, including from people who cannot sign in.
const SUPPORT_INDEX = 'support_index';
const PRIVACY_INDEX = 'privacy_requests_index';

const norm = (email) => String(email || '').trim().toLowerCase();

/**
 * Reads many keys in bounded batches. `Promise.all` over an unbounded key list
 * opens one HTTP request per key simultaneously, which starts failing on a
 * customer base of any size; 25 at a time keeps the tail latency flat.
 */
async function readMany(keys, batchSize = 25) {
  const out = [];

  // MGET where it is available: one round trip instead of `batchSize` of them.
  // At ten thousand users the sweep was four hundred sequential HTTP calls to
  // Upstash — about twenty seconds, every hour, to read a list. This is the
  // same read in a fortieth of the calls.
  if (typeof redis.mget === 'function') {
    const MGET_BATCH = 200;
    for (let i = 0; i < keys.length; i += MGET_BATCH) {
      const batch = keys.slice(i, i + MGET_BATCH);
      try {
        // eslint-disable-next-line no-await-in-loop
        out.push(...await redis.mget(...batch));
        continue;
      } catch (err) {
        // A batch too large for one request, or a client that does not
        // actually support it. Fall through to the per-key path for this
        // batch rather than failing the whole read.
        console.warn('[store] mget failed, falling back to individual gets:', err.message);
        // eslint-disable-next-line no-await-in-loop
        out.push(...await Promise.all(batch.map(k => redis.get(k))));
      }
    }
    return out;
  }

  for (let i = 0; i < keys.length; i += batchSize) {
    const batch = keys.slice(i, i + batchSize);
    out.push(...await Promise.all(batch.map(k => redis.get(k))));
  }
  return out;
}

// ── Locking ───────────────────────────────────────────────────────────────
// Upstash's REST API has no WATCH/MULTI, so read-modify-write on a document
// (adding a session, pushing a topic result) needs an explicit lock. Without
// this, two candidates submitting at the same moment overwrite each other.

/** Thrown when a document stayed locked for longer than we are willing to wait. */
export class LockBusyError extends Error {
  constructor(key) {
    super('That record is being updated by another request. Try again in a moment.');
    this.name = 'LockBusyError';
    this.status = 503;
    this.code = 'RECORD_BUSY';
    this.key = key;
  }
}

/**
 * Waits for the lock, backing off as contention rises.
 *
 * The retry gap used to be a flat 40-100ms, which is fine for two callers and
 * poor for twenty: every waiter retries at the same rate and they keep
 * colliding. Exponential backoff with jitter spreads them out, so a burst
 * settles into a queue instead of a scramble.
 */
// PostgreSQL is a further round trip away than Upstash's edge was, so a
// waiter in a queue of ten needs longer before it gives up.
const LOCK_WAIT_MS = env.databaseUrl ? 15000 : 8000;

async function acquireLock(key, ttlMs = 5000, waitMs = LOCK_WAIT_MS) {
  const lockKey = `lock:${key}`;
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + waitMs;
  let gap = 25;

  while (Date.now() < deadline) {
    const ok = await redis.set(lockKey, token, { nx: true, px: ttlMs });
    if (ok) return token;
    // Jitter matters as much as the backoff: without it, waiters that started
    // together stay together and collide on every retry.
    await new Promise(r => setTimeout(r, gap + Math.random() * gap));
    gap = Math.min(gap * 2, 400);
  }
  return null;
}

async function releaseLock(key, token) {
  const lockKey = `lock:${key}`;
  // PostgreSQL checks the token and deletes in one round trip.
  if (databaseKind === 'postgres') {
    await redis.exec(['DELIFEQ', lockKey, token]);
    return;
  }
  const current = await redis.get(lockKey);
  if (current === token) await redis.del(lockKey);
}

/**
 * Runs `fn` while holding the lock for `key`.
 *
 * This used to run anyway when the lock could not be taken - "a delayed write
 * is better than a lost submission, and the window is small". Both halves of
 * that were wrong. Running without the lock is exactly how a submission gets
 * lost: two callers read the same document, both edit their own copy, and
 * whichever writes second erases the other's work. And the window stops being
 * small the moment a real drive starts, because that is precisely when many
 * candidates submit to one assessment at the same time.
 *
 * So a caller that cannot get the lock is now told to retry, which the client
 * can do safely, rather than silently destroying somebody's answers.
 */
async function withLock(key, fn) {
  const token = await acquireLock(key);
  if (!token) throw new LockBusyError(key);

  try {
    return await fn();
  } finally {
    await releaseLock(key, token);
  }
}

// ── Assessment storage ────────────────────────────────────────────────────
//
// An assessment is kept in parts, so that thousands of candidates do not
// share one record:
//
//   assessment:<id>            settings and questions (small)
//   assessment:<id>:sessions   hash: session id -> one candidate's attempt
//   assessment:<id>:attempts   hash: email -> session id (one attempt each)
//   assessment:<id>:invites    hash: email -> invitation
//   assessment:<id>:status     hash: session id -> status (for counts)
//
// A candidate's save rewrites only their own attempt, with a compare-and-set,
// so candidates no longer queue behind one lock. Before, every save locked and
// rewrote the whole assessment with everybody in it, and the record grew with
// each candidate.
//
// Records written the old way (the arrays inside) are read as they are, and
// split into parts the first time anything in them changes.

const STORAGE_VERSION = 2;
const assessmentKey = (id) => `assessment:${id}`;
const sessionsKey = (id) => `assessment:${id}:sessions`;
const attemptsKey = (id) => `assessment:${id}:attempts`;
const invitesKey = (id) => `assessment:${id}:invites`;
const statusKey = (id) => `assessment:${id}:status`;

const isSplit = (doc) => doc?.storage === STORAGE_VERSION;
/** Arrays still inside the record: the old layout, or a write from an older server. */
const hasInlineParts = (doc) => Array.isArray(doc?.sessions) || Array.isArray(doc?.invites);

// Settings and questions of recently read assessments, for a few seconds.
// Every candidate request reads them, and they change rarely; a change made
// through this process clears its entry at once, one made by another server
// shows within DOC_CACHE_MS. Only split records are kept (they are small).
const DOC_CACHE_MS = 3000;
const docCache = new Map();
function cachedDoc(id) {
  const hit = docCache.get(id);
  if (!hit) return null;
  if (Date.now() - hit.at > DOC_CACHE_MS) { docCache.delete(id); return null; }
  return structuredClone(hit.doc);
}
function rememberDoc(doc) {
  if (docCache.size > 500) docCache.clear();
  docCache.set(doc.id, { doc: structuredClone(doc), at: Date.now() });
}
const forgetDoc = (id) => docCache.delete(id);

// Assessments this process has seen split. A split record never goes back,
// so the check is skipped for them afterwards.
const knownSplit = new Set();

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function sortSessions(list) {
  return list.sort((a, b) => byText(String(a.startedAt || ''), String(b.startedAt || '')) || byText(String(a.id), String(b.id)));
}
function sortInvites(list) {
  return list.sort((a, b) => byText(String(a.invitedAt || ''), String(b.invitedAt || ''))
    || byText(norm(a.candidateEmail), norm(b.candidateEmail)));
}

async function readSessions(id) {
  return sortSessions(Object.values((await redis.hgetall(sessionsKey(id))) || {}));
}
async function readInvites(id) {
  return sortInvites(Object.values((await redis.hgetall(invitesKey(id))) || {}));
}

/** Adds `extra` items whose key is not already in `list` (a write from an older server). */
function withInline(list, extra, keyOf) {
  if (!Array.isArray(extra) || !extra.length) return list;
  const have = new Set(list.map(keyOf));
  return [...list, ...extra.filter(x => x && !have.has(keyOf(x)))];
}

async function inChunks(items, size, fn) {
  for (let i = 0; i < items.length; i += size) {
    // eslint-disable-next-line no-await-in-loop
    await fn(items.slice(i, i + size));
  }
}

/**
 * Writes attempts and invitations into their hashes. With `onlyNew`, what is
 * already there wins (a record that is already split); otherwise the hashes
 * are filled in one go (a record that never was).
 */
async function writeParts(id, sessions = [], invites = [], { onlyNew = false } = {}) {
  const valid = sessions.filter(s => s?.id);
  const firstByEmail = new Map();
  for (const s of valid) {
    const email = norm(s.candidateEmail);
    if (email && !firstByEmail.has(email)) firstByEmail.set(email, s.id);
  }
  const inviteList = invites.filter(i => i?.candidateEmail);

  if (onlyNew) {
    await inChunks(valid, 100, batch => Promise.all(batch.flatMap(s => [
      redis.hsetnx(sessionsKey(id), s.id, s),
      redis.hsetnx(statusKey(id), s.id, s.status || 'in-progress'),
    ])));
    await inChunks([...firstByEmail], 100, batch => Promise.all(
      batch.map(([email, sid]) => redis.hsetnx(attemptsKey(id), email, sid)),
    ));
    await inChunks(inviteList, 100, batch => Promise.all(
      batch.map(inv => redis.hsetnx(invitesKey(id), norm(inv.candidateEmail), inv)),
    ));
    return;
  }

  await inChunks(valid, 50, batch => redis.hset(sessionsKey(id), Object.fromEntries(batch.map(s => [s.id, s]))));
  await inChunks(valid, 500, batch => redis.hset(statusKey(id), Object.fromEntries(batch.map(s => [s.id, s.status || 'in-progress']))));
  await inChunks([...firstByEmail], 500, batch => redis.hset(attemptsKey(id), Object.fromEntries(batch)));
  // A re-invite updated the row in place, so the last row for an email is the live one.
  const lastInvite = new Map(inviteList.map(inv => [norm(inv.candidateEmail), inv]));
  await inChunks([...lastInvite], 200, batch => redis.hset(invitesKey(id), Object.fromEntries(batch)));
}

/**
 * Moves the arrays out of a record into their hashes. Call with the
 * assessment lock held. What is already in a hash always wins: a split that
 * outlives its lock and runs twice must not put an older copy of an attempt
 * over a save made in between.
 */
async function splitRecord(doc) {
  const { sessions, invites, ...rest } = doc;
  await writeParts(doc.id, sessions || [], invites || [], { onlyNew: true });
  rest.storage = STORAGE_VERSION;
  await redis.set(assessmentKey(doc.id), rest);
  forgetDoc(doc.id);
  knownSplit.add(doc.id);
  return rest;
}

/** Makes sure the assessment is stored in parts. False if it does not exist. */
async function ensureSplit(id) {
  if (knownSplit.has(id)) return true;
  const doc = await redis.get(assessmentKey(id));
  if (!doc) return false;
  if (isSplit(doc) && !hasInlineParts(doc)) {
    knownSplit.add(id);
    return true;
  }
  await withLock(assessmentKey(id), async () => {
    const fresh = await redis.get(assessmentKey(id));
    if (fresh && (!isSplit(fresh) || hasInlineParts(fresh))) await splitRecord(fresh);
  });
  knownSplit.add(id);
  return true;
}

const HCAS_LUA = "if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then "
  + "redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) return 1 else return 0 end";

/** Writes one attempt only if it is still exactly `was` (both JSON text). True when written. */
async function compareAndSetSession(id, sessionId, was, next) {
  const written = databaseKind === 'postgres'
    ? await redis.exec(['HCAS', sessionsKey(id), sessionId, was, next])
    : await redis.eval(HCAS_LUA, [sessionsKey(id)], [sessionId, was, next]);
  return Number(written) === 1;
}

/**
 * One try at changing a stored attempt: read it, apply `change`, and write it
 * back only if nobody else wrote it in between.
 */
async function tryChangeSession(id, sessionId, change) {
  const session = await redis.hget(sessionsKey(id), sessionId);
  if (!session) return { done: true, session: null };
  const was = JSON.stringify(session);
  const statusBefore = session.status;
  change(session);
  const next = JSON.stringify(session);
  if (next === was) return { done: true, session };
  if (!(await compareAndSetSession(id, sessionId, was, next))) return { done: false };
  if (session.status !== statusBefore) {
    await redis.hset(statusKey(id), { [sessionId]: session.status || 'in-progress' });
  }
  return { done: true, session };
}

/**
 * Changes one stored attempt and returns it as written (null if there is
 * none). `change` edits it in place and may run more than once.
 *
 * Most saves meet no other save and go straight through. One that collides
 * takes this attempt's own lock, so writers to the same attempt line up
 * instead of retrying against each other; candidates never wait on each other.
 */
async function changeSession(id, sessionId, change) {
  const first = await tryChangeSession(id, sessionId, change);
  if (first.done) return first.session;
  return withLock(`${sessionsKey(id)}:${sessionId}`, async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop
      const next = await tryChangeSession(id, sessionId, change);
      if (next.done) return next.session;
      // eslint-disable-next-line no-await-in-loop
      await new Promise(r => setTimeout(r, 5 + Math.random() * 10 * (attempt + 1)));
    }
    throw new LockBusyError(`${sessionsKey(id)}:${sessionId}`);
  });
}

export const store = {
  // ── Assessments ────────────────────────────────────────────────────────
  // Stored in parts; see "Assessment storage" above.

  /**
   * The assessment with `sessions` and `invites` attached as arrays, as
   * before. Leave either out ({ sessions: false }) when it is not needed: a
   * candidate's own request has no reason to read ten thousand attempts.
   */
  async getAssessment(id, { sessions = true, invites = true } = {}) {
    if (!id) return null;
    const settingsOnly = !sessions && !invites;
    if (settingsOnly) {
      const hit = cachedDoc(id);
      if (hit) return hit;
    }
    const doc = await redis.get(assessmentKey(id));
    if (!doc || !isSplit(doc)) return doc;
    if (settingsOnly && !hasInlineParts(doc)) rememberDoc(doc);
    const inline = { sessions: doc.sessions, invites: doc.invites };
    delete doc.sessions;
    delete doc.invites;
    const [s, i] = await Promise.all([
      sessions ? readSessions(id) : null,
      invites ? readInvites(id) : null,
    ]);
    if (s) doc.sessions = withInline(s, inline.sessions, x => x.id);
    if (i) doc.invites = withInline(i, inline.invites, x => norm(x.candidateEmail));
    return doc;
  },

  /** Settings and questions only. A record not yet split still carries its arrays. */
  async getAssessmentDoc(id) {
    return this.getAssessment(id, { sessions: false, invites: false });
  },

  /**
   * Writes the assessment. Attempts and invitations on the object are only
   * ever added here, never overwritten: they change through updateSession and
   * updateAssessment, which do not lose a candidate's concurrent save.
   */
  async saveAssessment(assessment) {
    const { sessions, invites, ...doc } = assessment;
    await writeParts(assessment.id, sessions || [], invites || [], { onlyNew: true });
    doc.storage = STORAGE_VERSION;
    await redis.set(assessmentKey(assessment.id), doc);
    forgetDoc(assessment.id);
    knownSplit.add(assessment.id);
    await redis.sadd(INDEX_KEY, assessment.id);
    if (assessment.recruiterId) {
      await redis.sadd(`assessments:${norm(assessment.recruiterId)}`, assessment.id);
    }
    return assessment;
  },

  /**
   * Only this recruiter's assessments, each with `sessionCount` and
   * `completedCount`. The attempts themselves are attached only when asked
   * for ({ sessions: true }); a dashboard does not need them.
   */
  async getAssessmentsByRecruiter(recruiterId, { sessions = false } = {}) {
    const owner = norm(recruiterId);
    const ids = await redis.smembers(`assessments:${owner}`);
    if (!ids.length) return [];

    // The records and their status counts are read at the same time.
    const [found, statusList] = await Promise.all([
      readMany(ids.map(id => assessmentKey(id))),
      Promise.all(ids.map(id => redis.hgetall(statusKey(id)))),
    ]);
    const statusOf = new Map(ids.map((id, i) => [id, statusList[i]]));
    const docs = found.filter(Boolean);
    await Promise.all(docs.map(async (doc) => {
      if (!isSplit(doc)) {
        doc.sessionCount = (doc.sessions || []).length;
        doc.completedCount = (doc.sessions || []).filter(s => s.status === 'completed').length;
        return;
      }
      const inline = doc.sessions;
      delete doc.sessions;
      delete doc.invites;
      const statuses = { ...(statusOf.get(doc.id) || {}) };
      for (const s of Array.isArray(inline) ? inline : []) {
        if (s?.id && !(s.id in statuses)) statuses[s.id] = s.status;
      }
      const values = Object.values(statuses);
      doc.sessionCount = values.length;
      doc.completedCount = values.filter(st => st === 'completed').length;
      if (sessions) doc.sessions = withInline(await readSessions(doc.id), inline, x => x.id);
    }));
    return docs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  },

  async deleteAssessment(id) {
    const assessment = await redis.get(assessmentKey(id));
    await redis.del(assessmentKey(id), sessionsKey(id), attemptsKey(id), invitesKey(id), statusKey(id));
    knownSplit.delete(id);
    forgetDoc(id);
    await redis.srem(INDEX_KEY, id);
    if (assessment?.recruiterId) {
      await redis.srem(`assessments:${norm(assessment.recruiterId)}`, id);
    }
    // Everything kept under the assessment's id goes with it: case-study
    // photos and verification codes in the database, and its snapshots and
    // photos on Cloudinary (in the background).
    for (const pattern of [`answer-image:${id}:*`, `otp:${id}:*`, `verified:${id}:*`]) {
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(cursor, { match: pattern, count: 1000 });
        if (keys.length) await redis.del(...keys);
        cursor = String(next);
      } while (cursor !== '0');
    }
    deleteFolder(`assessments/${id}`).catch(() => {});
  },

  /**
   * Mutate an assessment under lock. `updater` receives the live document,
   * with `sessions` and `invites` attached unless left out ({ sessions:
   * false }, { invites: false }).
   *
   * Only what the updater changed is written back. Attempts and invitations
   * can be changed or added, not removed. An attempt is written only if the
   * candidate has not saved in the meantime; if they have, the whole update
   * runs again on the fresh copy.
   */
  async updateAssessment(id, updater, { sessions = true, invites = true } = {}) {
    for (let round = 0; round < 4; round += 1) {
      // eslint-disable-next-line no-await-in-loop
      const outcome = await withLock(assessmentKey(id), async () => {
        let doc = await redis.get(assessmentKey(id));
        if (!doc) return { done: true, value: null };
        if (!isSplit(doc) || hasInlineParts(doc)) doc = await splitRecord(doc);
        const docBefore = JSON.stringify(doc);

        const [sessionMap, inviteMap] = await Promise.all([
          sessions ? redis.hgetall(sessionsKey(id)) : null,
          invites ? redis.hgetall(invitesKey(id)) : null,
        ]);
        const sessionsBefore = new Map();
        const statusBefore = new Map();
        if (sessions) {
          doc.sessions = sortSessions(Object.values(sessionMap || {}));
          for (const s of doc.sessions) {
            sessionsBefore.set(s.id, JSON.stringify(s));
            statusBefore.set(s.id, s.status);
          }
        }
        const invitesBefore = new Map();
        if (invites) {
          doc.invites = sortInvites(Object.values(inviteMap || {}));
          for (const inv of doc.invites) invitesBefore.set(norm(inv.candidateEmail), JSON.stringify(inv));
        }

        const result = await updater(doc);

        if (sessions && Array.isArray(doc.sessions)) {
          let stale = false;
          await inChunks(doc.sessions.filter(s => s?.id), 100, batch => Promise.all(batch.map(async (s) => {
            const now = JSON.stringify(s);
            const was = sessionsBefore.get(s.id);
            if (was === now) return;
            if (was === undefined) {
              await redis.hset(sessionsKey(id), { [s.id]: s });
              if (s.candidateEmail) await redis.hsetnx(attemptsKey(id), norm(s.candidateEmail), s.id);
            } else if (!(await compareAndSetSession(id, s.id, was, now))) {
              stale = true;
              return;
            }
            if (was === undefined || s.status !== statusBefore.get(s.id)) {
              await redis.hset(statusKey(id), { [s.id]: s.status || 'in-progress' });
            }
          })));
          // A candidate saved while this ran: start again from what they saved.
          if (stale) return { done: false };
        }

        if (invites && Array.isArray(doc.invites)) {
          const changed = [];
          for (const inv of doc.invites) {
            if (!inv?.candidateEmail) continue;
            const key = norm(inv.candidateEmail);
            if (invitesBefore.get(key) !== JSON.stringify(inv)) changed.push([key, inv]);
          }
          await inChunks(changed, 200, batch => redis.hset(invitesKey(id), Object.fromEntries(batch)));
        }

        const { sessions: _s, invites: _i, ...rest } = doc;
        rest.storage = STORAGE_VERSION;
        if (JSON.stringify(rest) !== docBefore) {
          await redis.set(assessmentKey(id), rest);
          forgetDoc(id);
        }
        return { done: true, value: result === undefined ? doc : result };
      });
      if (outcome.done) return outcome.value;
    }
    throw new LockBusyError(assessmentKey(id));
  },

  // ── Attempts (one candidate's session each) ────────────────────────────
  async addSession(assessmentId, session) {
    if (!(await ensureSplit(assessmentId))) return null;
    await Promise.all([
      redis.hset(sessionsKey(assessmentId), { [session.id]: session }),
      redis.hset(statusKey(assessmentId), { [session.id]: session.status || 'in-progress' }),
      session.candidateEmail ? redis.hset(attemptsKey(assessmentId), { [norm(session.candidateEmail)]: session.id }) : null,
    ]);
    return session;
  },

  /**
   * Adds a session only if no session for this email exists yet. The email is
   * claimed atomically (HSETNX), so two starts at the same instant cannot both
   * get an attempt, and nobody else's start waits on the claim. Returns
   * { session } on success, or { conflict } describing the existing attempt.
   */
  async addSessionUnique(assessmentId, session) {
    if (!(await ensureSplit(assessmentId))) return null;
    const email = norm(session.candidateEmail);
    const claimed = await redis.hsetnx(attemptsKey(assessmentId), email, session.id);
    if (!claimed) {
      const existingId = await redis.hget(attemptsKey(assessmentId), email);
      const existing = existingId ? await redis.hget(sessionsKey(assessmentId), String(existingId)) : null;
      return { conflict: { completed: existing?.status === 'completed' } };
    }
    try {
      await Promise.all([
        redis.hset(sessionsKey(assessmentId), { [session.id]: session }),
        redis.hset(statusKey(assessmentId), { [session.id]: session.status || 'in-progress' }),
      ]);
    } catch (err) {
      // Without the attempt, the claim would turn the candidate away for
      // good as "already started". Give the email back so they can retry.
      const claim = await redis.hget(attemptsKey(assessmentId), email).catch(() => null);
      if (String(claim) === session.id) await redis.hdel(attemptsKey(assessmentId), email).catch(() => {});
      throw err;
    }
    return { session };
  },

  /**
   * Changes one attempt. `updater` edits the session in place, and may run
   * more than once if another save lands in between. Returns the session as
   * saved, or null if there is none.
   */
  async updateSession(assessmentId, sessionId, updater) {
    if (!(await ensureSplit(assessmentId))) return null;
    return changeSession(assessmentId, sessionId, updater);
  },

  /**
   * Marks many attempts at once - shortlisted, rejected, or cleared. Only
   * finished attempts can be marked. Returns [{ id, decision }] for the
   * attempts that changed, or null if the assessment is gone.
   */
  async setSessionDecisions(assessmentId, sessionIds, decision) {
    if (!(await ensureSplit(assessmentId))) return null;
    const at = new Date().toISOString();
    const changed = [];
    await inChunks([...new Set(sessionIds)], 500, batch => Promise.all(batch.map(async (sid) => {
      let marked = false;
      await changeSession(assessmentId, sid, (s) => {
        marked = s.status === 'completed';
        if (!marked) return;
        s.decision = decision || null;
        s.decidedAt = decision ? at : null;
      });
      if (marked) changed.push({ id: sid, decision: decision || null });
    })));
    const order = new Map(sessionIds.map((sid, i) => [sid, i]));
    return changed.sort((a, b) => order.get(a.id) - order.get(b.id));
  },

  async getSession(assessmentId, sessionId) {
    if (!assessmentId || !sessionId) return null;
    const session = await redis.hget(sessionsKey(assessmentId), sessionId);
    if (session) return session;
    // Not split yet, or written by an older server: the attempt may still be
    // inside the assessment record.
    const doc = await redis.get(assessmentKey(assessmentId));
    return (doc?.sessions || []).find(s => s.id === sessionId) || null;
  },

  /** This email's attempt at the assessment, or null if they have not started. */
  async findSessionByEmail(assessmentId, email) {
    const target = norm(email);
    const sid = await redis.hget(attemptsKey(assessmentId), target);
    if (sid) {
      const session = await redis.hget(sessionsKey(assessmentId), String(sid));
      if (session) return session;
    }
    const doc = await redis.get(assessmentKey(assessmentId));
    return (doc?.sessions || []).find(s => norm(s.candidateEmail) === target) || null;
  },

  /** This email's invitation to the assessment, or null if it was not invited. */
  async getInvite(assessmentId, email) {
    const target = norm(email);
    const invite = await redis.hget(invitesKey(assessmentId), target);
    if (invite) return invite;
    const doc = await redis.get(assessmentKey(assessmentId));
    return (doc?.invites || []).find(i => norm(i.candidateEmail) === target) || null;
  },

  /**
   * How many people are invited, started and finished, without reading them.
   * Takes the record from getAssessment / getAssessmentDoc.
   */
  async countsFor(doc) {
    if (!doc) return { inviteCount: 0, sessionCount: 0, completedCount: 0 };
    if (!isSplit(doc) || (Array.isArray(doc.sessions) && Array.isArray(doc.invites))) {
      return {
        inviteCount: (doc.invites || []).length,
        sessionCount: (doc.sessions || []).length,
        completedCount: (doc.sessions || []).filter(x => x.status === 'completed').length,
      };
    }
    const [statuses, inviteCount] = await Promise.all([
      redis.hgetall(statusKey(doc.id)),
      redis.hlen(invitesKey(doc.id)),
    ]);
    const values = Object.values(statuses || {});
    return {
      inviteCount: Number(inviteCount) || 0,
      sessionCount: values.length,
      completedCount: values.filter(st => st === 'completed').length,
    };
  },

  /** Splits every assessment still stored the old way. Returns how many were split. */
  async splitAllAssessments() {
    const ids = await redis.smembers(INDEX_KEY);
    let split = 0;
    for (const id of ids) {
      // eslint-disable-next-line no-await-in-loop
      const doc = await redis.get(assessmentKey(id));
      if (doc && (!isSplit(doc) || hasInlineParts(doc))) {
        // eslint-disable-next-line no-await-in-loop
        await ensureSplit(id);
        split += 1;
      }
    }
    return split;
  },

  // ── Users ──────────────────────────────────────────────────────────────
  async getUser(email) {
    if (!email) return null;
    return redis.get(`user:${norm(email)}`);
  },

  async saveUser(user) {
    // The email is normalized on write as well as read. Previously this wrote
    // `user:${user.email}` verbatim while getUser() lowercased the key, so any
    // mixed-case email produced a record that could never be read back.
    const email = norm(user.email);
    const record = { ...user, email };
    await redis.set(`user:${email}`, record);
    await redis.sadd(USERS_INDEX, email);
    return record;
  },

  async updateUser(email, updater) {
    return withLock(`user:${norm(email)}`, async () => {
      const user = await redis.get(`user:${norm(email)}`);
      if (!user) return null;
      updater(user);
      await redis.set(`user:${norm(email)}`, user);
      return user;
    });
  },

  async userExists(email) {
    return redis.sismember(USERS_INDEX, norm(email));
  },

  /**
   * Spends one unit of a plan quota, under the user lock, and returns the
   * updated user. Counting has to happen in the same critical section as the
   * check, or two simultaneous creates both pass a "2 remaining" test and land
   * a fourth assessment on a three-assessment plan.
   *
   * `kind` is 'assessment' or 'candidate'. Free-plan assessment creations spend
   * the lifetime allowance; paid ones only bump the reporting total.
   */
  /**
   * A named lock the caller holds and releases itself.
   *
   * withLock() above wraps one function call, which is right for a read-modify-
   * write against Redis. It is wrong for guarding a whole HTTP request that
   * spends thirty seconds calling an AI provider: the lock has to outlive a
   * single function and be released when the response finishes.
   *
   * `ttlSeconds` is the safety net. A process that dies mid-request must not
   * leave a recruiter permanently unable to create anything, so the lock
   * expires on its own even if release() is never reached.
   *
   * Returns a token on success and null when someone else already holds it -
   * so the caller can tell "I have it" from "wait your turn".
   */
  async acquireNamedLock(name, ttlSeconds = 120) {
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const ok = await redis.set(`flight:${name}`, token, { nx: true, ex: ttlSeconds });
    return ok ? token : null;
  },

  /**
   * Releases it, but only if the caller still owns it.
   *
   * The token check matters: without it a request that overran its TTL would
   * delete the lock a *different* request had since taken, and two creations
   * would run at once anyway - the exact thing the lock exists to prevent.
   */
  async releaseNamedLock(name, token) {
    if (!token) return false;
    const key = `flight:${name}`;
    const current = await redis.get(key);
    if (current !== token) return false;
    await redis.del(key);
    return true;
  },

  /**
   * Checks the allowance and spends it in ONE atomic step.
   *
   * The middleware used to do this in two:
   *
   *     const allowance = assessmentAllowance(user);   // read
   *     if (!allowance.allowed) return 403;
   *     await store.spendQuota(email, 'assessment');   // write
   *
   * spendQuota is individually atomic, but the gap between the read and the
   * write is not. Two requests arriving together on a free account with 2 of 3
   * used both read "2", both conclude one is left, and both spend - so three
   * becomes four. Fire ten at once and you get ten. That is a paid limit
   * defeated by holding down a button, and no amount of rate limiting closes
   * it, because the requests are individually legitimate.
   *
   * Deciding inside the lock removes the gap entirely: the second request
   * reads the value the first one already wrote.
   *
   * `limitFor` is passed in rather than imported so this file keeps knowing
   * nothing about plans - the caller owns the rule, the store owns the atomicity.
   *
   * `count` reserves several units in one decision, for a spreadsheet upload
   * that invites thirty people at once. All or nothing: reserving whatever
   * happens to be left would send some of the rows and silently drop the rest,
   * and the recruiter has no way to tell which from a success response. Better
   * to refuse with the exact number available and let them decide.
   *
   * Returns { ok, used, limit, remaining }. ok:false means nothing was spent.
   */
  async reserveQuota(email, kind, limitFor, period, count = 1) {
    const units = Math.max(1, Math.floor(Number(count) || 1));

    return withLock(`user:${norm(email)}`, async () => {
      const key = `user:${norm(email)}`;
      const user = await redis.get(key);
      if (!user) return { ok: false, missing: true };

      const usage = user.usage && typeof user.usage === 'object' ? { ...user.usage } : {};
      const limit = limitFor(user);

      // Unlimited plans have nothing to reserve, but still count for reporting.
      const unlimited = limit === null || limit === undefined || limit === Infinity;

      let used;
      if (kind === 'assessment') {
        used = Number(usage.freeAssessmentsUsed) || 0;
      } else {
        const current = period || null;
        used = usage.candidatePeriod === current ? (Number(usage.candidatesInPeriod) || 0) : 0;
      }

      if (!unlimited && used + units > limit) {
        return { ok: false, used, limit, remaining: Math.max(0, limit - used), requested: units };
      }

      if (kind === 'assessment') {
        usage.assessmentsCreated = (Number(usage.assessmentsCreated) || 0) + units;
        if ((user.plan || 'free') === 'free') {
          usage.freeAssessmentsUsed = used + units;
        }
      } else {
        usage.candidatePeriod = period || null;
        usage.candidatesInPeriod = used + units;
      }

      user.usage = usage;
      await redis.set(key, user);

      return {
        ok: true,
        user,
        used: used + units,
        reserved: units,
        limit: unlimited ? null : limit,
        remaining: unlimited ? null : Math.max(0, limit - used - units),
      };
    });
  },

  async spendQuota(email, kind, period) {
    return withLock(`user:${norm(email)}`, async () => {
      const key = `user:${norm(email)}`;
      const user = await redis.get(key);
      if (!user) return null;

      const usage = user.usage && typeof user.usage === 'object' ? { ...user.usage } : {};

      if (kind === 'assessment') {
        usage.assessmentsCreated = (Number(usage.assessmentsCreated) || 0) + 1;
        if ((user.plan || 'free') === 'free') {
          usage.freeAssessmentsUsed = (Number(usage.freeAssessmentsUsed) || 0) + 1;
        }
      } else if (kind === 'candidate') {
        // A counter from an earlier month is reset rather than carried forward.
        if (usage.candidatePeriod !== period) {
          usage.candidatePeriod = period;
          usage.candidatesInPeriod = 0;
        }
        usage.candidatesInPeriod = (Number(usage.candidatesInPeriod) || 0) + 1;
      }

      user.usage = usage;
      await redis.set(key, user);
      return user;
    });
  },

  /**
   * Claims a free trial against every signal a signup carries.
   *
   * A trial is granted only if none of the signals has already had one - the
   * same inbox, the same device, the same network. Each signal keeps a counter
   * rather than a flag, because a network is shared by real people and a block
   * that has seen two signups is not the same as one that has seen twenty.
   *
   * Written under a lock per signal, and the counters are incremented before
   * the decision is returned, so two signups arriving together cannot both
   * read "nobody has claimed this" and both be granted. That is the same race
   * the assessment quota had, and it would be worth more here: the prize is an
   * unlimited supply of trials rather than one extra assessment.
   *
   * The records expire after a year. A signal held forever would eventually
   * refuse a genuinely new customer who happens to have been handed an address
   * somebody else used in 2026.
   *
   * Returns { granted, refusedOn, counts }.
   */
  async claimTrial(keys, { allowance = {}, ttlSeconds = 365 * 24 * 60 * 60 } = {}) {
    const counts = {};
    let refusedOn = null;

    // Checked in the order given - email first, then device, then network -
    // so the reason reported back is the most specific one that applies.
    for (const { kind, value } of keys) {
      const redisKey = `trial:${kind}:${value}`;
      // eslint-disable-next-line no-await-in-loop
      const seen = await withLock(redisKey, async () => {
        const current = Number(await redis.get(redisKey)) || 0;
        await redis.set(redisKey, current + 1, { ex: ttlSeconds });
        return current;
      });

      counts[kind] = seen + 1;

      // How many prior claims this kind tolerates before it refuses. An inbox
      // or a device is one person, so one is the limit; a network is not.
      const permitted = allowance[kind] ?? 1;
      if (!refusedOn && seen >= permitted) refusedOn = kind;
    }

    return { granted: !refusedOn, refusedOn, counts };
  },

  /**
   * Hands a trial claim back, for a signup that then failed.
   *
   * Without this, a signup that errors after the claim burns the customer's
   * only trial on an account that was never created.
   */
  async releaseTrialClaim(keys) {
    for (const { kind, value } of keys) {
      const redisKey = `trial:${kind}:${value}`;
      // eslint-disable-next-line no-await-in-loop
      await withLock(redisKey, async () => {
        const current = Number(await redis.get(redisKey)) || 0;
        if (current <= 1) await redis.del(redisKey);
        else await redis.set(redisKey, current - 1, { keepTtl: true });
      });
    }
  },

  /** Releases a quota unit when the work it was reserved for then failed. */
  async refundQuota(email, kind, period, count = 1) {
    const units = Math.max(1, Math.floor(Number(count) || 1));

    return withLock(`user:${norm(email)}`, async () => {
      const key = `user:${norm(email)}`;
      const user = await redis.get(key);
      if (!user?.usage) return null;

      const usage = { ...user.usage };
      if (kind === 'assessment') {
        usage.assessmentsCreated = Math.max(0, (Number(usage.assessmentsCreated) || 0) - units);
        if ((user.plan || 'free') === 'free') {
          usage.freeAssessmentsUsed = Math.max(0, (Number(usage.freeAssessmentsUsed) || 0) - units);
        }
      } else if (kind === 'candidate' && usage.candidatePeriod === period) {
        usage.candidatesInPeriod = Math.max(0, (Number(usage.candidatesInPeriod) || 0) - units);
      }

      user.usage = usage;
      await redis.set(key, user);
      return user;
    });
  },

  /** Records a plan change plus its payment reference, for the billing audit trail. */
  async applyPlanChange(email, { plan, provider, reference, amount, currency }) {
    return withLock(`user:${norm(email)}`, async () => {
      const key = `user:${norm(email)}`;
      const user = await redis.get(key);
      if (!user) return null;

      const previous = user.plan || 'free';
      user.plan = plan;
      user.planActivatedAt = new Date().toISOString();
      user.planProvider = provider || user.planProvider || null;

      const entry = {
        at: new Date().toISOString(),
        from: previous,
        to: plan,
        provider: provider || null,
        reference: reference || null,
        amount: amount ?? null,
        currency: currency || null,
      };
      // Keep the last 50 changes; the history is for support, not analytics.
      user.planHistory = [...(user.planHistory || []), entry].slice(-50);

      // A scheduled downgrade is answered by any plan change that actually
      // happens, whichever way it went:
      //
      //   · the sweep applying it - it has landed, so it is no longer pending
      //   · a payment moving them back up - they changed their mind, and a
      //     downgrade firing weeks later on an account that has since renewed
      //     would silently undo something they paid for
      //
      // Clearing it here rather than at each call site means neither path can
      // forget.
      user.pendingPlanChange = null;

      await redis.set(key, user);
      return user;
    });
  },

  /**
   * Marks a Razorpay payment id as consumed. Returns false if it was already
   * claimed, so a replayed verify call - or a webhook arriving after the
   * client-side verify already ran - cannot upgrade an account twice.
   */
  async claimPaymentOnce(paymentId, ttlSeconds = 60 * 60 * 24 * 30) {
    const ok = await redis.set(`payment:${paymentId}`, Date.now(), { nx: true, ex: ttlSeconds });
    return !!ok;
  },

  /**
   * Stores a pending Razorpay order so verification can check the plan and
   * amount against what was actually ordered, rather than trusting the client
   * to say which plan it paid for.
   */
  async saveOrder(order, ttlSeconds = 60 * 60 * 24) {
    await redis.set(`order:${order.id}`, order, { ex: ttlSeconds });
    return order;
  },

  async getOrder(orderId) {
    if (!orderId) return null;
    return redis.get(`order:${orderId}`);
  },

  // ── Admins (operators, not customers) ──────────────────────────────────
  // Kept under a separate key prefix and index from `user:` so an admin can
  // never be resolved by the recruiter lookups, and a recruiter can never be
  // resolved by the admin ones, even if the same address is used for both.

  async getAdmin(email) {
    if (!email) return null;
    return redis.get(`admin:${norm(email)}`);
  },

  async saveAdmin(admin) {
    const email = norm(admin.email);
    const record = { ...admin, email };
    await redis.set(`admin:${email}`, record);
    await redis.sadd(ADMINS_INDEX, email);
    return record;
  },

  async adminExists(email) {
    return redis.sismember(ADMINS_INDEX, norm(email));
  },

  async updateAdmin(email, updater) {
    return withLock(`admin:${norm(email)}`, async () => {
      const key = `admin:${norm(email)}`;
      const admin = await redis.get(key);
      if (!admin) return null;
      updater(admin);
      await redis.set(key, admin);
      return admin;
    });
  },

  async listAdmins() {
    const emails = await redis.smembers(ADMINS_INDEX);
    if (!emails.length) return [];
    const docs = await readMany(emails.map(e => `admin:${e}`));
    return docs.filter(Boolean).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  },

  async countAdmins() {
    return redis.scard(ADMINS_INDEX);
  },

  // ── Customers (every recruiter account) ────────────────────────────────

  /**
   * Every customer document.
   *
   * Upstash speaks REST, so there is no server-side sort or filter to push
   * this down to: searching and ordering by anything other than the key means
   * reading the records. Reads are chunked rather than fired as one
   * Promise.all over the whole index, so a large customer base does not open
   * thousands of sockets at once.
   */
  async getAllUsers() {
    const emails = await redis.smembers(USERS_INDEX);
    if (!emails.length) return [];
    const docs = await readMany(emails.map(e => `user:${e}`));
    return docs.filter(Boolean);
  },

  async countUsers() {
    return redis.scard(USERS_INDEX);
  },

  async getUserByStripeId(stripeCustomerId) {
    if (!stripeCustomerId) return null;
    const emails = await redis.smembers(USERS_INDEX);
    if (!emails.length) return null;
    const users = await Promise.all(emails.map(e => redis.get(`user:${e}`)));
    return users.filter(Boolean).find(u => u.stripeCustomerId === stripeCustomerId) || null;
  },

  /** Resolves a Razorpay subscription/customer id back to its account. */
  async getUserByRazorpayId(razorpayId) {
    if (!razorpayId) return null;
    const emails = await redis.smembers(USERS_INDEX);
    if (!emails.length) return null;
    const users = await Promise.all(emails.map(e => redis.get(`user:${e}`)));
    return users.filter(Boolean).find(
      u => u.razorpayCustomerId === razorpayId || u.razorpaySubscriptionId === razorpayId
    ) || null;
  },

  // ── Interviews ─────────────────────────────────────────────────────────
  async saveInterview(interview) {
    await redis.set(`interview:${interview.id}`, interview);
    await redis.sadd(`interviews:${norm(interview.recruiterId)}`, interview.id);
    if (interview.roomId) {
      // Lets the socket layer resolve a room back to its interview record.
      await redis.set(`room:${interview.roomId}`, interview.id);
    }
    return interview;
  },

  async getInterview(id) {
    if (!id) return null;
    return redis.get(`interview:${id}`);
  },

  async getInterviewByRoom(roomId) {
    if (!roomId) return null;
    const id = await redis.get(`room:${roomId}`);
    return id ? this.getInterview(id) : null;
  },

  async getInterviews(recruiterId) {
    const ids = await redis.smembers(`interviews:${norm(recruiterId)}`);
    if (!ids.length) return [];
    const docs = (await Promise.all(ids.map(id => redis.get(`interview:${id}`)))).filter(Boolean);
    return docs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  },

  // ── Invited candidates (pre-session) ───────────────────────────────────
  async addInvite(assessmentId, invite) {
    const saved = await this.addInvites(assessmentId, [invite]);
    return saved ? invite : null;
  },

  /**
   * Records many invitations in a few writes. Re-inviting an email refreshes
   * its row rather than adding a second one. Returns the number written, or
   * null if the assessment is gone.
   */
  async addInvites(assessmentId, invites) {
    if (!(await ensureSplit(assessmentId))) return null;
    const latest = new Map();
    for (const inv of invites) {
      if (inv?.candidateEmail) latest.set(norm(inv.candidateEmail), inv);
    }
    await inChunks([...latest], 200, async (batch) => {
      const existing = await redis.hmget(invitesKey(assessmentId), ...batch.map(([email]) => email));
      const rows = batch.map(([email, inv], i) => {
        const before = Array.isArray(existing) ? existing[i] : existing?.[email];
        return [email, before && typeof before === 'object' ? { ...before, ...inv } : inv];
      });
      await redis.hset(invitesKey(assessmentId), Object.fromEntries(rows));
    });
    return latest.size;
  },

  /** How many people are invited, without reading the invitations. */
  async countInvites(assessmentId) {
    if (!knownSplit.has(assessmentId)) {
      const doc = await redis.get(assessmentKey(assessmentId));
      if (doc && !isSplit(doc)) return (doc.invites || []).length;
    }
    return redis.hlen(invitesKey(assessmentId));
  },

  // ── One-time codes for candidate email verification ────────────────────
  async saveOtp(email, assessmentId, codeHash, ttlSeconds = 600) {
    const key = `otp:${assessmentId}:${norm(email)}`;
    await redis.set(key, { codeHash, attempts: 0, createdAt: Date.now() }, { ex: ttlSeconds });
  },

  async getOtp(email, assessmentId) {
    return redis.get(`otp:${assessmentId}:${norm(email)}`);
  },

  /** Records a failed attempt so codes can be locked after N tries. */
  async bumpOtpAttempts(email, assessmentId) {
    const key = `otp:${assessmentId}:${norm(email)}`;
    const record = await redis.get(key);
    if (!record) return null;
    record.attempts = (record.attempts || 0) + 1;
    const ttl = await redis.ttl(key);
    await redis.set(key, record, { ex: ttl > 0 ? ttl : 600 });
    return record;
  },

  async clearOtp(email, assessmentId) {
    await redis.del(`otp:${assessmentId}:${norm(email)}`);
  },

  /** Marks an email as verified for this assessment so a session can start. */
  async markVerified(email, assessmentId, ttlSeconds = 3600) {
    await redis.set(`verified:${assessmentId}:${norm(email)}`, Date.now(), { ex: ttlSeconds });
  },

  async isVerified(email, assessmentId) {
    const v = await redis.get(`verified:${assessmentId}:${norm(email)}`);
    return !!v;
  },

  // ── Password reset tokens ──────────────────────────────────────────────
  // Stored as a hash keyed by the token, with a short TTL, so a database read
  // never exposes a usable reset link and stale tokens clean themselves up.
  /**
   * Issues a reset token, and retires whatever the account had before.
   *
   * Tokens used to be stored by hash alone, with nothing tying one to its
   * account. So every request minted another independently valid token and
   * left the previous ones alive for their full ten minutes. Ask for three
   * links and all three work.
   *
   * That is backwards from what a person asking for a second link means. They
   * ask because the first did not arrive, went to the wrong place, or they
   * think someone else has seen it - and in every one of those cases the old
   * link is the one that should stop working. Leaving it live keeps an
   * attacker's copy valid precisely when the user is trying to shut them out.
   *
   * So: a pointer per account holds the current hash, the previous one is
   * deleted on issue, and the whole thing happens under the account's lock so
   * two simultaneous requests cannot each think they are the current one.
   */
  async savePasswordReset(tokenHash, email, ttlSeconds = 600) {
    const owner = norm(email);

    return withLock(`pwreset:${owner}`, async () => {
      const pointerKey = `pwreset:current:${owner}`;

      // Retire the outstanding token, if there is one.
      const previous = await redis.get(pointerKey);
      if (previous && previous !== tokenHash) {
        await redis.del(`pwreset:${previous}`);
      }

      await redis.set(`pwreset:${tokenHash}`, { email: owner, createdAt: Date.now() }, { ex: ttlSeconds });
      // The pointer expires with the token it points at, so a stale pointer
      // cannot outlive the thing it names.
      await redis.set(pointerKey, tokenHash, { ex: ttlSeconds });

      return { superseded: !!previous && previous !== tokenHash };
    });
  },

  async getPasswordReset(tokenHash) {
    return redis.get(`pwreset:${tokenHash}`);
  },

  /**
   * Consumes a token.
   *
   * The pointer goes too, so a used token leaves nothing behind that a later
   * request could mistake for an outstanding one.
   */
  async clearPasswordReset(tokenHash) {
    const record = await redis.get(`pwreset:${tokenHash}`);
    await redis.del(`pwreset:${tokenHash}`);
    if (record?.email) {
      const pointerKey = `pwreset:current:${record.email}`;
      const current = await redis.get(pointerKey);
      // Only if it still points at this token: a newer request may already
      // have replaced it, and that one must survive.
      if (current === tokenHash) await redis.del(pointerKey);
    }
  },

  // ── Offers ─────────────────────────────────────────────────────────────
  async saveOffer(offer) {
    await redis.set(`offer:${offer.id}`, offer);
    await redis.sadd(`offers:${norm(offer.recruiterId)}`, offer.id);
    return offer;
  },

  async getOffer(id) {
    if (!id) return null;
    return redis.get(`offer:${id}`);
  },

  async updateOffer(id, updater) {
    return withLock(`offer:${id}`, async () => {
      const offer = await redis.get(`offer:${id}`);
      if (!offer) return null;
      updater(offer);
      await redis.set(`offer:${id}`, offer);
      return offer;
    });
  },

  async getOffers(recruiterId) {
    const ids = await redis.smembers(`offers:${norm(recruiterId)}`);
    if (!ids.length) return [];
    const docs = (await Promise.all(ids.map(id => redis.get(`offer:${id}`)))).filter(Boolean);
    return docs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  },

  // ── Company logos ──────────────────────────────────────────────────────
  // Under their own key, not on the user record: the user record is read on
  // nearly every request, and a logo is up to 300 KB that only offer letters
  // need. The user keeps a small `branding` marker instead - see
  // routes/branding.js.

  // The image itself is on Cloudinary (`url`); callers still get `data` as
  // base64, read back from there, so nothing that draws a logo changed.
  async getLogo(email) {
    if (!email) return null;
    const logo = await redis.get(`logo:${norm(email)}`);
    if (logo && !logo.data && logo.url) {
      const dataUrl = await readImage(logo.url);
      if (!dataUrl) return null;
      return { ...logo, data: dataUrl.slice(dataUrl.indexOf(',') + 1) };
    }
    return logo;
  },

  async saveLogo(email, logo) {
    const previous = await redis.get(`logo:${norm(email)}`);
    const url = logo?.data ? await storeImage(`data:${logo.mime};base64,${logo.data}`, 'logos') : null;
    const record = url && isMediaUrl(url) ? { ...logo, data: undefined, url } : logo;
    await redis.set(`logo:${norm(email)}`, record);
    if (previous?.url && previous.url !== record.url) deleteImage(previous.url).catch(() => {});
    return logo;
  },

  async deleteLogo(email) {
    const previous = await redis.get(`logo:${norm(email)}`);
    await redis.del(`logo:${norm(email)}`);
    if (previous?.url) deleteImage(previous.url).catch(() => {});
  },

  // ── Photos attached to case-study answers ──────────────────────────────
  // Under their own keys for the same reason as logos: sessions live inside
  // the assessment document, which is read on every candidate request, and a
  // few photos of a hand-drawn plan would make every one of those reads
  // megabytes. The answer keeps only the ids.

  // The photo itself is on Cloudinary (`url`); readers still get `dataUrl`.
  async saveAnswerImage(assessmentId, imageId, record, ttlSeconds = 400 * 24 * 60 * 60) {
    const url = record?.dataUrl ? await storeImage(record.dataUrl, `assessments/${assessmentId}/answers`) : null;
    const stored = url && isMediaUrl(url) ? { ...record, dataUrl: undefined, url } : record;
    await redis.set(`answer-image:${assessmentId}:${imageId}`, stored, { ex: ttlSeconds });
    return record;
  },

  async getAnswerImage(assessmentId, imageId) {
    if (!assessmentId || !imageId) return null;
    const record = await redis.get(`answer-image:${assessmentId}:${imageId}`);
    if (record && !record.dataUrl && record.url) {
      return { ...record, dataUrl: await readImage(record.url) };
    }
    return record;
  },

  // ── Invoices and the payment ledger ────────────────────────────────────
  //
  // An invoice is written in two places on purpose: onto the user document, so
  // the account's own billing page is a single read, and under `invoice:<id>`
  // with an id in a global index, so the admin panel can list every payment on
  // the platform without loading every customer record first.

  async saveInvoice(email, invoice) {
    const owner = norm(email);
    const record = { ...invoice, recruiterEmail: owner };

    await redis.set(`invoice:${invoice.id}`, record);
    await redis.sadd(INVOICES_INDEX, invoice.id);
    await redis.sadd(`invoices:${owner}`, invoice.id);

    // The last 100 invoices also ride along on the user document. Older ones
    // stay readable through the index; the copy is a convenience, not the
    // system of record.
    await withLock(`user:${owner}`, async () => {
      const key = `user:${owner}`;
      const user = await redis.get(key);
      if (!user) return;
      user.invoices = [...(user.invoices || []), {
        id: invoice.id,
        issuedAt: invoice.issuedAt,
        plan: invoice.line?.plan || null,
        amount: invoice.amount,
        currency: invoice.currency,
        status: invoice.status,
        paymentId: invoice.payment?.paymentId || null,
      }].slice(-100);
      user.lastInvoiceId = invoice.id;
      await redis.set(key, user);
    });

    return record;
  },

  async getInvoice(id) {
    if (!id) return null;
    return redis.get(`invoice:${id}`);
  },

  /**
   * Applies `updater` to a stored invoice and writes it back.
   *
   * Used to stamp the outcome of the invoice email onto the record, so a
   * rejected send is visible to an operator instead of living only in a log
   * line. Returns null when the invoice does not exist or does not belong to
   * `email` - an id alone must not be enough to write to someone else's row.
   */
  async updateInvoice(email, id, updater) {
    if (!id) return null;
    const owner = norm(email);

    return withLock(`invoice:${id}`, async () => {
      const key = `invoice:${id}`;
      const invoice = await redis.get(key);
      if (!invoice) return null;
      if (invoice.recruiterEmail && norm(invoice.recruiterEmail) !== owner) return null;

      updater(invoice);
      await redis.set(key, invoice);

      // Keep the convenience copy on the user document in step, for the
      // fields it actually holds.
      await withLock(`user:${owner}`, async () => {
        const userKey = `user:${owner}`;
        const user = await redis.get(userKey);
        if (!user?.invoices?.length) return;
        const row = user.invoices.find(i => i.id === id);
        if (!row) return;
        row.status = invoice.status;
        await redis.set(userKey, user);
      });

      return invoice;
    });
  },

  async getInvoicesFor(email) {
    const ids = await redis.smembers(`invoices:${norm(email)}`);
    if (!ids.length) return [];
    const docs = await readMany(ids.map(id => `invoice:${id}`));
    return docs.filter(Boolean).sort((a, b) => new Date(b.issuedAt) - new Date(a.issuedAt));
  },

  /** Every invoice on the platform, newest first. Read by the admin panel. */
  async getAllInvoices() {
    const ids = await redis.smembers(INVOICES_INDEX);
    if (!ids.length) return [];
    const docs = await readMany(ids.map(id => `invoice:${id}`));
    return docs.filter(Boolean).sort((a, b) => new Date(b.issuedAt) - new Date(a.issuedAt));
  },

  async countInvoices() {
    return redis.scard(INVOICES_INDEX);
  },

  // ── Billing cycle ──────────────────────────────────────────────────────

  /**
   * Records that a paid period has been bought and when it runs out.
   *
   * Separate from applyPlanChange rather than folded into it: that function is
   * also used for downgrades, cancellations and webhook-driven moves to free,
   * none of which should set a renewal date. Keeping the two apart means the
   * expiry clock is only ever started by an actual payment.
   */
  async startBillingPeriod(email, { plan, expiresAt, invoiceId, paymentId, amount, currency, provider }) {
    return withLock(`user:${norm(email)}`, async () => {
      const key = `user:${norm(email)}`;
      const user = await redis.get(key);
      if (!user) return null;

      const now = new Date().toISOString();
      user.planStartedAt = now;
      user.planExpiresAt = expiresAt;
      user.lastPaymentAt = now;
      user.lastPaymentId = paymentId || null;
      user.lastPaymentAmount = amount ?? null;
      user.lastPaymentCurrency = currency || null;
      user.lastPaymentProvider = provider || null;
      if (invoiceId) user.lastInvoiceId = invoiceId;
      if (plan) user.planPaidFor = plan;

      // A new period clears the reminder bookkeeping, so next cycle's warnings
      // are sent again rather than being suppressed by last cycle's flags.
      user.dunning = null;

      await redis.set(key, user);
      return user;
    });
  },

  /** Remembers which renewal reminders have gone out this cycle. */
  async markDunningSent(email, kind) {
    return withLock(`user:${norm(email)}`, async () => {
      const key = `user:${norm(email)}`;
      const user = await redis.get(key);
      if (!user) return null;
      const dunning = user.dunning && typeof user.dunning === 'object' ? { ...user.dunning } : {};
      dunning[kind] = new Date().toISOString();
      user.dunning = dunning;
      await redis.set(key, user);
      return user;
    });
  },

  // ── Account activation ─────────────────────────────────────────────────

  /**
   * Switches an account on or off, keeping an audit trail of who did it.
   *
   * Deactivation is the only thing standing between an unpaid account and the
   * product, and reactivation is an operator-only action, so both need to be
   * answerable later: the history records the actor, the reason and the note
   * every time.
   */
  async setAccountStatus(email, { status, reason = null, by = 'admin', note = null }) {
    return withLock(`user:${norm(email)}`, async () => {
      const key = `user:${norm(email)}`;
      const user = await redis.get(key);
      if (!user) return null;

      const previous = user.accountStatus === 'inactive' ? 'inactive' : 'active';
      const at = new Date().toISOString();

      user.accountStatus = status;
      user.statusReason = status === 'inactive' ? reason : null;
      user.statusChangedAt = at;
      user.statusChangedBy = by;
      user.statusNote = status === 'inactive' ? note : null;
      if (status === 'active') user.reactivatedAt = at;

      user.statusHistory = [...(user.statusHistory || []), {
        at, from: previous, to: status, reason, by, note,
      }].slice(-50);

      await redis.set(key, user);
      return user;
    });
  },

  // ── Support queries (the help widget) ──────────────────────────────────
  //
  // Anyone can leave one - the whole point is to help someone who cannot sign
  // in - so these are keyed by their own id rather than by an account.

  async saveSupportQuery(query, ttlSeconds) {
    await redis.set(`support:${query.id}`, query, ttlSeconds ? { ex: ttlSeconds } : undefined);
    await redis.sadd(SUPPORT_INDEX, query.id);
    return query;
  },

  async getSupportQuery(id) {
    if (!id) return null;
    return redis.get(`support:${id}`);
  },

  async listSupportQueries() {
    const ids = await redis.smembers(SUPPORT_INDEX);
    if (!ids.length) return [];
    const docs = await readMany(ids.map(id => `support:${id}`));
    // Expired documents leave their id behind in the index; drop those rather
    // than returning holes the panel has to filter again.
    const live = docs.filter(Boolean);
    return live.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  },

  async updateSupportQuery(id, updater) {
    return withLock(`support:${id}`, async () => {
      const key = `support:${id}`;
      const query = await redis.get(key);
      if (!query) return null;
      updater(query);
      const ttl = await redis.ttl(key);
      await redis.set(key, query, ttl > 0 ? { ex: ttl } : undefined);
      return query;
    });
  },

  async deleteSupportQuery(id) {
    await redis.del(`support:${id}`);
    await redis.srem(SUPPORT_INDEX, id);
  },

  // ── Personal data requests (DPDP Act s.11-14) ──────────────────────────
  //
  // Access, correction, erasure, consent withdrawal, nomination and
  // grievances, as sent through the public request form. Kept without an
  // expiry: the record of how a request was handled is itself the evidence.

  async savePrivacyRequest(request) {
    await redis.set(`privacy-request:${request.id}`, request);
    await redis.sadd(PRIVACY_INDEX, request.id);
    return request;
  },

  async getPrivacyRequest(id) {
    if (!id) return null;
    return redis.get(`privacy-request:${id}`);
  },

  async listPrivacyRequests() {
    const ids = await redis.smembers(PRIVACY_INDEX);
    if (!ids.length) return [];
    const docs = await readMany(ids.map(id => `privacy-request:${id}`));
    return docs.filter(Boolean).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  },

  async updatePrivacyRequest(id, updater) {
    return withLock(`privacy-request:${id}`, async () => {
      const key = `privacy-request:${id}`;
      const request = await redis.get(key);
      if (!request) return null;
      updater(request);
      await redis.set(key, request);
      return request;
    });
  },

  /** Every assessment id on the platform. */
  async listAssessmentIds() {
    return redis.smembers(INDEX_KEY);
  },

  /**
   * Where one email appears across all assessments: its attempts and its
   * invitation, with the assessment's position and owner. Reads two hash
   * fields per assessment, never the attempts of anyone else.
   */
  async findEmailInAssessments(email) {
    const target = norm(email);
    const ids = await redis.smembers(INDEX_KEY);
    const found = [];
    await inChunks(ids, 200, async (batch) => {
      const docs = await readMany(batch.map(id => assessmentKey(id)));
      await Promise.all(batch.map(async (id, i) => {
        const doc = docs[i];
        if (!doc) return;
        let sessions = [];
        let invited = false;
        if (isSplit(doc)) {
          const [sid, invite] = await Promise.all([
            redis.hget(attemptsKey(id), target),
            redis.hget(invitesKey(id), target),
          ]);
          invited = !!invite;
          if (doc.unlimitedAttempts) {
            sessions = Object.values(await redis.hgetall(sessionsKey(id)) || {})
              .filter(s => norm(s?.candidateEmail) === target);
          } else if (sid) {
            const s = await redis.hget(sessionsKey(id), String(sid));
            if (s) sessions = [s];
          }
        }
        // Inline arrays: a record not split yet, or a stray from an older server.
        for (const s of doc.sessions || []) {
          if (norm(s?.candidateEmail) === target && !sessions.some(x => x.id === s.id)) sessions.push(s);
        }
        if ((doc.invites || []).some(x => norm(x?.candidateEmail) === target)) invited = true;
        if (!sessions.length && !invited) return;
        found.push({
          assessmentId: id,
          position: doc.position || '',
          companyName: doc.companyName || '',
          recruiterId: doc.recruiterId || '',
          invited,
          sessions,
        });
      }));
    });
    return found;
  },

  /**
   * Removes one person from an assessment: their attempts and invitation.
   * Returns the attempts removed, so their images can be deleted too.
   */
  async removeEmailFromAssessment(assessmentId, email) {
    const target = norm(email);
    if (!(await ensureSplit(assessmentId))) return [];
    const doc = await redis.get(assessmentKey(assessmentId));
    const all = Object.values(await redis.hgetall(sessionsKey(assessmentId)) || {});
    const removed = all.filter(s => norm(s?.candidateEmail) === target);
    const ids = removed.map(s => s.id);
    await Promise.all([
      ids.length ? redis.hdel(sessionsKey(assessmentId), ...ids) : null,
      ids.length ? redis.hdel(statusKey(assessmentId), ...ids) : null,
      redis.hdel(attemptsKey(assessmentId), target),
      redis.hdel(invitesKey(assessmentId), target),
      redis.del(`otp:${assessmentId}:${target}`, `verified:${assessmentId}:${target}`),
    ]);
    if (doc && hasInlineParts(doc)) {
      // A stray written inline by an older server would bring them back.
      await withLock(assessmentKey(assessmentId), async () => {
        const fresh = await redis.get(assessmentKey(assessmentId));
        if (!fresh) return;
        if (Array.isArray(fresh.sessions)) fresh.sessions = fresh.sessions.filter(s => norm(s?.candidateEmail) !== target);
        if (Array.isArray(fresh.invites)) fresh.invites = fresh.invites.filter(x => norm(x?.candidateEmail) !== target);
        await redis.set(assessmentKey(assessmentId), fresh);
      });
      forgetDoc(assessmentId);
    }
    return removed;
  },

  /** Removes one attempt, e.g. when its retention period has passed. */
  async removeSession(assessmentId, session) {
    if (!(await ensureSplit(assessmentId))) return;
    const email = norm(session.candidateEmail);
    const claim = email ? await redis.hget(attemptsKey(assessmentId), email) : null;
    await Promise.all([
      redis.hdel(sessionsKey(assessmentId), session.id),
      redis.hdel(statusKey(assessmentId), session.id),
      // The email's attempt claim goes only if it points at this attempt.
      String(claim) === session.id ? redis.hdel(attemptsKey(assessmentId), email) : null,
    ]);
  },

  async deleteAnswerImageRecord(assessmentId, imageId) {
    const key = `answer-image:${assessmentId}:${imageId}`;
    const record = await redis.get(key);
    await redis.del(key);
    return record;
  },

  // ── Health ─────────────────────────────────────────────────────────────
  async ping() {
    try {
      await withTimeout(redis.set('healthcheck', Date.now(), { ex: 60 }), 2500, 'Redis ping');
      return true;
    } catch {
      return false;
    }
  },
};

export { withLock, norm };
