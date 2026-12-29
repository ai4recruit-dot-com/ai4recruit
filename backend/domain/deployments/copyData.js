// Brings a client's earlier work to their own address.
//
// A company often uses our site first and gets its own domain later. What its
// account made on our site is in the main database (v1); its domain reads the
// client database (v2). This copies the account's assessments with candidates
// and results, jobs with applicants, interviews and offers from v1 to v2.
// Nothing in v1 is changed: links already sent to candidates keep opening there.
//
// It can run any number of times, and brings what is new or changed in v1 since.
// The client's own work always wins. For every value copied, a fingerprint is
// kept (hiring-copy:<account email>, in v2), which tells three cases apart:
//
//   never copied                          -> add it
//   v2 still holds exactly what we copied -> v1's newer version replaces it
//   changed or deleted on their address   -> leave it alone

import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { redis, store, norm, scanKeys } from '../../data/store.js';
import { runInClientDatabase, runInMainDatabase } from '../../data/tenant.js';
import { HttpError } from '../../shared/validate.js';
import { forgetHiring } from '../clientAdmin/hiring.js';
import { listDeployments, recordDataCopy } from './deployments.js';

const marksKey = (email) => `hiring-copy:${norm(email)}`;

// The parts of a record are hashes next to it: assessment:<id>:sessions, ...
const KINDS = [
  { name: 'assessments', prefix: 'assessment', parts: ['sessions', 'attempts', 'invites', 'status'], index: 'assessments_index' },
  { name: 'jobs', set: 'openings', prefix: 'opening', parts: ['applicants', 'profiles', 'resumes', 'marks', 'seen'] },
  { name: 'interviews', prefix: 'interview', parts: [] },
  { name: 'offers', prefix: 'offer', parts: [] },
];

// The letter keeps a digest made only of digits from being read back as a number.
const digest = (text) => `h${crypto.createHash('sha1').update(text).digest('hex').slice(0, 20)}`;
/** Names a value without holding it: a field can be a candidate's email. */
const tagOf = (key, field = '') => digest(`${key}\n${field}`);
export const fingerprint = (value) => digest(typeof value === 'string' ? value : JSON.stringify(value));
const missing = (value) => value === null || value === undefined;

/** What to do with one value: 'add', 'update', 'mark' (already the same) or null (leave it). */
export function decide(source, copy, mark) {
  if (missing(source)) return null;
  if (missing(copy)) return mark ? null : 'add';
  const held = fingerprint(copy);
  if (held === fingerprint(source)) return mark === held ? null : 'mark';
  return mark === held ? 'update' : null;
}

async function inBatches(items, size, fn) {
  for (let i = 0; i < items.length; i += size) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

/** Copies one account's hiring data. Returns how many of each it holds, and what was written. */
async function copyHiringData(ownerEmail) {
  const email = norm(ownerEmail);
  const marks = (await runInClientDatabase(() => redis.hgetall(marksKey(email)))) || {};
  const result = { assessments: 0, jobs: 0, interviews: 0, offers: 0, added: 0, updated: 0 };

  /** Settles one value and notes its fingerprint in `noted`. */
  async function put(noted, key, field, source, copy, write) {
    const tag = tagOf(key, field);
    const action = decide(source, copy, marks[tag]);
    if (!action) return;
    if (action !== 'mark') await runInClientDatabase(() => write(action));
    noted[tag] = fingerprint(source);
    if (action === 'add') result.added += 1;
    if (action === 'update') result.updated += 1;
  }
  const putString = (noted, key, source, copy, opts) => put(noted, key, '', source, copy,
    // nx: what the client saves in the meantime is not written over.
    (action) => redis.set(key, source, { ...opts, ...(action === 'add' ? { nx: true } : {}) }));

  async function copyRecord(kind, id) {
    const key = `${kind.prefix}:${id}`;
    const [doc, copy] = await Promise.all([
      runInMainDatabase(() => redis.get(key)), runInClientDatabase(() => redis.get(key)),
    ]);
    if (!doc) return null;
    // Deleted on their address: its parts must not come back either.
    if (!copy && marks[tagOf(key)]) return null;

    const noted = {};
    for (const part of kind.parts) {
      const partKey = `${key}:${part}`;
      // eslint-disable-next-line no-await-in-loop
      const [from, to] = await Promise.all([
        runInMainDatabase(() => redis.hgetall(partKey)), runInClientDatabase(() => redis.hgetall(partKey)),
      ]);
      // eslint-disable-next-line no-await-in-loop
      await inBatches(Object.entries(from || {}), 50, ([field, value]) => put(noted, partKey, field, value, to?.[field],
        (action) => (action === 'add' ? redis.hsetnx(partKey, field, value) : redis.hset(partKey, { [field]: value }))));
    }
    if (doc.roomId) {
      const roomKey = `room:${doc.roomId}`;
      await putString(noted, roomKey, id, await runInClientDatabase(() => redis.get(roomKey)));
    }
    // The record after its parts, and the lists after the record: until it is
    // whole it is not shown.
    await putString(noted, key, doc, copy);
    await runInClientDatabase(async () => {
      await redis.sadd(`${kind.set || kind.name}:${email}`, id);
      if (kind.index) await redis.sadd(kind.index, id);
      if (Object.keys(noted).length) await redis.hset(marksKey(email), noted);
    });
    result[kind.name] += 1;
    return id;
  }

  const copied = new Set();
  for (const kind of KINDS) {
    // eslint-disable-next-line no-await-in-loop
    const ids = await runInMainDatabase(() => redis.smembers(`${kind.set || kind.name}:${email}`));
    // eslint-disable-next-line no-await-in-loop
    await inBatches((ids || []).map(String), 4, async (id) => {
      if (await copyRecord(kind, id) && kind.prefix === 'assessment') copied.add(id);
    });
  }

  // Photos a candidate added to an answer, each under its own key with an expiry.
  const photos = copied.size
    ? (await runInMainDatabase(() => scanKeys('answer-image:*'))).filter(key => copied.has(key.split(':')[1])) : [];
  await inBatches(photos, 20, async (key) => {
    const noted = {};
    const [photo, seconds, copy] = await Promise.all([
      runInMainDatabase(() => redis.get(key)), runInMainDatabase(() => redis.ttl(key)), runInClientDatabase(() => redis.get(key)),
    ]);
    await putString(noted, key, photo, copy, seconds > 0 ? { ex: seconds } : {});
    if (Object.keys(noted).length) await runInClientDatabase(() => redis.hset(marksKey(email), noted));
  });

  forgetHiring(email);
  return result;
}

/** Copies for one client domain, and notes on it when that was and what it brought. */
export async function copyForDeployment(deployment, { by = null } = {}) {
  if (!env.clientDatabaseUrl) throw new HttpError(409, 'The client database is not connected.', { code: 'NO_CLIENT_DATABASE' });
  const email = norm(deployment.ownerEmail);
  if (!email) throw new HttpError(409, 'Pick the customer account of this client domain first.', { code: 'NO_ACCOUNT' });
  const lockName = `hiring-copy:${email}`;
  const lock = await store.acquireNamedLock(lockName, 15 * 60);
  if (!lock) throw new HttpError(409, 'This client\'s data is being copied right now. Try again in a minute.', { code: 'COPY_RUNNING' });
  try {
    const result = await copyHiringData(email);
    console.log(`[deployments] copied to ${deployment.publicUrl}: ${result.added} added, ${result.updated} updated`);
    return await recordDataCopy(deployment.id, { at: new Date().toISOString(), by, email, ...result });
  } finally {
    await store.releaseNamedLock(lockName, lock).catch(() => {});
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A live client domain whose data has never been copied for this account, or not for a day. */
export function copyIsDue(d, now = Date.now()) {
  if (d?.status !== 'live' || !d.ownerEmail) return false;
  const last = d.dataCopy;
  return last?.email !== norm(d.ownerEmail) || now - Date.parse(last.at) > DAY_MS;
}

/** In the background, when a client domain goes live or gets its account. */
export function copyIfDue(deployment) {
  if (!env.clientDatabaseUrl || !copyIsDue(deployment)) return;
  copyForDeployment(deployment).catch(err => console.error(`[deployments] data of ${deployment.publicUrl} not copied:`, err.message));
}

/** Every client domain that is due, one after another. Links sent from our site before keep adding results there. */
export async function copyAllDue() {
  if (!env.clientDatabaseUrl) return;
  for (const d of (await listDeployments()).filter(x => copyIsDue(x))) {
    // eslint-disable-next-line no-await-in-loop
    await copyForDeployment(d).catch(err => console.error(`[deployments] data of ${d.publicUrl} not copied:`, err.message));
  }
}

let timer = null;

/** Shortly after a start, then every hour; each client is copied at most once a day. */
export function startDataCopyScheduler() {
  if (timer || !env.clientDatabaseUrl) return;
  const tick = () => copyAllDue().catch(err => console.error('[deployments] data copy failed:', err.message));
  setTimeout(tick, 15_000).unref();
  timer = setInterval(tick, 60 * 60 * 1000);
  timer.unref();
}
