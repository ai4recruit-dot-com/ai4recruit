// A small durable job queue, on the Redis we already have.
//
// Why not BullMQ
// --------------
// BullMQ is the obvious answer and it does not work here. It needs a real
// Redis connection — blocking commands like BRPOPLPUSH, pub/sub, Lua — and
// this deployment talks to Upstash over its REST API, which has none of that.
// Moving to Upstash's TCP endpoint or a different Redis is possible, but it is
// a bill and an operational change to run two hundred emails in the
// background. RabbitMQ is a whole server for the same errand.
//
// So: LPUSH a job id, poll for it, keep the job document beside it. Everything
// here is a plain GET/SET/LPUSH/RPOP, which is exactly what the REST API does
// support.
//
// What this buys, and what it does not
// ------------------------------------
// It buys the thing that matters: a send that survives a restart. Five hundred
// invitations took four minutes inside an HTTP request nobody's browser would
// hold open, and a deploy halfway through left nobody able to say who had been
// emailed and who had not. A job is written before any of it starts, updated
// as it goes, and picked up again if the process dies.
//
// It does not buy multi-worker fan-out, priorities, or delayed retries with
// backoff. When those are needed, the queue is the thing to replace — and by
// then the TCP endpoint will be worth paying for.

import crypto from 'crypto';
import { redis } from '../data/store.js';
import { reportBackgroundError, reportDatabaseBack } from '../data/outage.js';
import { currentDeployment, runForDeployment } from '../data/tenant.js';
import { getDeployment } from '../domain/deployments/deployments.js';

/**
 * The default queue.
 *
 * Nameable because two processes sharing one list steal from each other, and
 * the way that shows up is nasty: run the tests while `npm run dev` is up and
 * the dev server's worker swallows a test's job — or, far worse, a test
 * swallows a real recruiter's five hundred invitations. Separate names, no
 * overlap.
 */
export const DEFAULT_QUEUE = 'jobs:pending';
const JOB_TTL_SECONDS = 7 * 24 * 60 * 60;   // a week is long enough to look back

/** How often a worker looks for work when the queue was empty. */
const IDLE_POLL_MS = 3000;

const key = (id) => `job:${id}`;

/**
 * Progress lives in its own key, not on the job document.
 *
 * It was on the document, and the two writes raced: a handler reporting "3 of
 * 3" and the runner writing "status: done" are both read-modify-write on the
 * same value, so whichever landed second overwrote the other. The job finished
 * showing zero progress, which is the one moment the number is worth having.
 *
 * Separate keys mean neither write can clobber the other, and no lock is
 * needed for a counter nobody makes decisions from.
 */
const progressKey = (id) => `job:${id}:progress`;

/**
 * Puts a job on the queue and returns it.
 *
 * The document is written before the id is pushed, so a worker can never pick
 * up an id whose job is not there yet.
 */
export async function enqueue(type, payload, { ownerEmail = null, label = '', queue = DEFAULT_QUEUE } = {}) {
  const job = {
    id: crypto.randomUUID(),
    type,
    payload,
    ownerEmail,
    label,
    // The client domain it was asked for on, so the worker reads that
    // client's data and its links point there. Null on our own site.
    deploymentId: currentDeployment()?.id || null,
    status: 'queued',
    progress: { done: 0, total: 0, sent: 0, failed: 0 },
    result: null,
    error: null,
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
  };

  await redis.set(key(job.id), job, { ex: JOB_TTL_SECONDS });
  await redis.lpush(queue, job.id);
  return job;
}

export async function getJob(id) {
  if (!id) return null;
  const [job, progress] = await Promise.all([
    redis.get(key(id)),
    redis.get(progressKey(id)),
  ]);
  if (!job) return null;
  return { ...job, progress: progress || job.progress };
}

/** Records how far a job has got. A blind write: nothing reads it to decide. */
async function setProgress(id, progress) {
  try {
    await redis.set(progressKey(id), progress, { ex: JOB_TTL_SECONDS });
  } catch (err) {
    console.error(`[jobs] could not record progress for ${id}:`, err.message);
  }
}

/** Merges fields into a job. Best-effort: a status write is not worth failing over. */
async function patch(id, fields) {
  try {
    const job = await redis.get(key(id));
    if (!job) return null;
    const next = { ...job, ...fields };
    await redis.set(key(id), next, { ex: JOB_TTL_SECONDS });
    return next;
  } catch (err) {
    console.error(`[jobs] could not update ${id}:`, err.message);
    return null;
  }
}

/* ── The worker ──────────────────────────────────────────────────────── */

const handlers = new Map();

/** Registers what to do with a job type. */
export function register(type, handler) {
  handlers.set(type, handler);
}

let timer = null;
let running = false;
let draining = false;
let failures = 0;
let pausedUntil = 0;
const MAX_PAUSE_MS = 30_000;

/**
 * Runs one job, if there is one. Returns whether it found work.
 *
 * Exported so the tests can drive the queue a step at a time rather than
 * waiting on a timer.
 */
export async function runNext(queue = DEFAULT_QUEUE) {
  let id;
  try {
    id = await redis.rpop(queue);
    failures = 0;
    reportDatabaseBack();
  } catch (err) {
    // Wait longer after each failure, up to 30 seconds, then look again.
    failures += 1;
    pausedUntil = Date.now() + Math.min(MAX_PAUSE_MS, IDLE_POLL_MS * 2 ** Math.min(failures, 6));
    reportBackgroundError('[jobs] could not read the queue', err);
    return false;
  }
  if (!id) return false;

  const job = await getJob(id);
  if (!job) {
    // The document expired or was removed. Nothing to run, nothing to report.
    console.warn(`[jobs] ${id} has no document; dropped`);
    return true;
  }

  const handler = handlers.get(job.type);
  if (!handler) {
    await patch(id, {
      status: 'failed',
      error: `No handler registered for "${job.type}"`,
      finishedAt: new Date().toISOString(),
    });
    console.error(`[jobs] ${id}: no handler for ${job.type}`);
    return true;
  }

  await patch(id, { status: 'running', startedAt: new Date().toISOString() });
  console.log(`[jobs] ${id} ${job.type} started${job.label ? ` (${job.label})` : ''}`);

  try {
    const deployment = job.deploymentId ? await getDeployment(job.deploymentId) : null;
    if (job.deploymentId && !deployment) throw new Error('The client domain this was sent from has been removed.');
    const result = await runForDeployment(deployment, () => handler(job.payload, {
      // Handlers report as they go, so a five-minute send is watchable rather
      // than a spinner that either finishes or does not.
      progress: (p) => setProgress(id, { ...job.progress, ...p }),
      job,
    }));

    await patch(id, {
      status: 'done',
      result: result ?? null,
      finishedAt: new Date().toISOString(),
    });
    console.log(`[jobs] ${id} ${job.type} done`);
  } catch (err) {
    // A failed job is left as a record rather than retried automatically.
    // Retrying a half-finished send would email the people who already got
    // theirs; whoever asked for it decides, with the per-recipient result in
    // front of them.
    await patch(id, {
      status: 'failed',
      error: err.message,
      finishedAt: new Date().toISOString(),
    });
    console.error(`[jobs] ${id} ${job.type} failed:`, err.message);
  }

  return true;
}

/** Drains the queue, then waits. One job at a time, on purpose — see below. */
async function tick() {
  if (draining || Date.now() < pausedUntil) return;
  draining = true;
  try {
    // Sequential rather than parallel. These jobs are mostly waiting on an
    // email provider that rate-limits us anyway, so running two at once would
    // not be faster — it would just make both of them hit the limit.
    // eslint-disable-next-line no-await-in-loop
    while (running && await runNext()) { /* keep going while there is work */ }
  } catch (err) {
    console.error('[jobs] worker error:', err.message);
  } finally {
    draining = false;
  }
}

export function startWorker() {
  if (timer) return;
  running = true;
  timer = setInterval(tick, IDLE_POLL_MS);
  if (typeof timer.unref === 'function') timer.unref();
  // Pick up anything left behind by the process that died.
  tick().catch(err => console.error('[jobs] first pass failed:', err.message));
  console.log('[jobs] worker started');
}

export function stopWorker() {
  running = false;
  if (timer) clearInterval(timer);
  timer = null;
}
