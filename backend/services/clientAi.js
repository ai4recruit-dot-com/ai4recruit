// A client's own AI key, for the AI work done on their own address.
//
// The client's admin adds the key in their panel (AI usage). From then on every
// AI call made for that client domain - writing questions, reading resumes,
// marking answers - runs on their account with the provider, and is counted
// here instead of in aiUsage.js, which is about our own keys. Until a key is
// added, their site keeps using ours, and none of that is shown to them.
//
//   client-ai:<deployment id>:key     provider, model, the key (encrypted)
//   client-ai:<deployment id>:usage   hash, one counter per month and kind
//
// Both are in the client database. The key itself is never sent back to a
// browser, not even to the admin who added it: only its last four characters.

import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { redis } from '../data/store.js';
import { runForDeployment } from '../data/tenant.js';
import { defaultPrice } from './aiUsage.js';

const keyName = (id) => `client-ai:${id}:key`;
const usageName = (id) => `client-ai:${id}:usage`;
const MICROS = 1_000_000;

/* ── The key ──────────────────────────────────────────────────────────── */

// AES-256-GCM under a key derived from JWT_SECRET, tied to the one client, so a
// copy of the database alone gives nobody a working key.
const cipherKey = () => Buffer.from(crypto.hkdfSync('sha256', env.jwtSecret, '', 'client-ai-key', 32));

export function sealKey(plain, deploymentId) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', cipherKey(), iv).setAAD(Buffer.from(deploymentId));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(b => b.toString('base64url')).join('.');
}

/** Null when it cannot be read: another client's, altered, or JWT_SECRET has changed. */
export function openKey(sealed, deploymentId) {
  try {
    const [iv, tag, data] = String(sealed).split('.').map(p => Buffer.from(p, 'base64url'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', cipherKey(), iv).setAAD(Buffer.from(deploymentId)).setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** { deploymentId, provider, model, endpoint, apiKey }, or null when the client has added none. */
export async function readClientKey(deployment) {
  if (!deployment?.id || !env.clientDatabaseUrl) return null;
  const stored = await runForDeployment(deployment, () => redis.get(keyName(deployment.id)));
  if (!stored) return null;
  const apiKey = openKey(stored.sealed, deployment.id);
  if (!apiKey) {
    console.warn(`[ai] the AI key of client domain ${deployment.id} cannot be read; it has to be entered again`);
    return null;
  }
  return { deploymentId: deployment.id, ...publicKey(stored), apiKey };
}

const publicKey = ({ provider, model, endpoint, last4, addedAt, addedBy }) => (
  { provider, model, endpoint: endpoint || null, last4, addedAt, addedBy });

/** What the client's admin sees of their key. */
export async function describeClientKey(deployment) {
  const key = await readClientKey(deployment);
  return key && publicKey(key);
}

export async function saveClientKey(deployment, { provider, model, endpoint, apiKey }, { by }) {
  const record = {
    provider, model, endpoint: endpoint || null,
    sealed: sealKey(apiKey, deployment.id),
    last4: apiKey.slice(-4),
    addedAt: new Date().toISOString(),
    addedBy: by || null,
  };
  await runForDeployment(deployment, () => redis.set(keyName(deployment.id), record));
}

export const removeClientKey = (deployment) => runForDeployment(deployment, () => redis.del(keyName(deployment.id)));

/** When the client domain itself is deleted. */
export async function removeClientAi(deployment) {
  if (!env.clientDatabaseUrl) return;
  await runForDeployment(deployment, () => redis.del(keyName(deployment.id), usageName(deployment.id)));
}

/* ── What the key has used ────────────────────────────────────────────── */

const month = (d = new Date()) => d.toISOString().slice(0, 7);

/** Adds to this month's counters. Never throws: the AI's answer is already in hand. */
async function add(deployment, counts, note) {
  const key = usageName(deployment.id);
  const m = month();
  try {
    await runForDeployment(deployment, () => Promise.all([
      ...Object.entries(counts).filter(([, n]) => n > 0).map(([kind, n]) => redis.hincrby(key, `${m}:${kind}`, n)),
      redis.hset(key, note),
    ]));
  } catch (err) {
    console.error(`[ai] usage of client domain ${deployment.id} was not recorded:`, err.message);
  }
}

export function recordClientUsage(deployment, model, usage = {}) {
  const input = Math.max(0, Math.round(usage.inputTokens || 0));
  const output = Math.max(0, Math.round(usage.outputTokens || 0));
  const price = defaultPrice(model);
  return add(deployment, {
    calls: 1,
    input,
    output,
    // tokens × dollars per million tokens = micro-dollars
    cost: price ? Math.round(input * price.inputPerM + output * price.outputPerM) : 0,
    unpriced: price ? 0 : 1,
  }, { lastOkAt: new Date().toISOString() });
}

export function recordClientFailure(deployment, err) {
  return add(deployment, { failures: 1 }, {
    lastErrorAt: new Date().toISOString(),
    lastError: String(err?.message || err).slice(0, 300),
  });
}

/** The hash as the panel reads it: this month, all time, and month by month, newest first. */
export function shapeUsage(hash, now = new Date()) {
  const blank = () => ({ calls: 0, failures: 0, input: 0, output: 0, cost: 0, unpriced: 0 });
  const byMonth = new Map([[month(now), blank()]]);
  const total = blank();
  for (const [field, value] of Object.entries(hash || {})) {
    const [, m, kind] = /^(\d{4}-\d{2}):(\w+)$/.exec(field) || [];
    if (!m || !(kind in total)) continue;
    if (!byMonth.has(m)) byMonth.set(m, blank());
    byMonth.get(m)[kind] += Number(value) || 0;
    total[kind] += Number(value) || 0;
  }
  const view = ({ cost, ...counts }) => ({ ...counts, costUsd: cost / MICROS });
  const months = [...byMonth].sort(([a], [b]) => b.localeCompare(a)).map(([m, counts]) => ({ month: m, ...view(counts) }));
  return {
    thisMonth: months.find(m => m.month === month(now)),
    total: view(total),
    months,
    lastOkAt: hash?.lastOkAt || null,
    lastErrorAt: hash?.lastErrorAt || null,
    lastError: hash?.lastError || null,
  };
}

export async function clientUsage(deployment) {
  if (!env.clientDatabaseUrl) return shapeUsage(null);
  return shapeUsage(await runForDeployment(deployment, () => redis.hgetall(usageName(deployment.id))));
}
