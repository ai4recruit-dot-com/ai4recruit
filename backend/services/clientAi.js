// A client's own AI keys, for the AI work done on their own address.
//
// The super admin enters them while setting the client up (Client domains), and
// the client's admin can add or change one in their panel (AI usage). From then
// on every AI call made for that client domain - writing questions, reading
// resumes, marking answers - runs on those accounts, and is counted by a meter
// of its own (aiUsage.js) instead of ours. Until there is a key, their site
// keeps using ours, and none of that is shown to them.
//
//   client-ai:<deployment id>:keys        hash, provider -> model and key (encrypted)
//   client-ai:<deployment id>:settings    default provider, balances, prices
//   client-ai:<deployment id>:usage:...   what each provider has used
//   client-ai:<deployment id>:status:...  the last call that worked, or failed
//
// All are in the client database. A key itself is never sent back to a browser,
// not even to the admin who added it: only its last four characters.

import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { redis, scanKeys } from '../data/store.js';
import { runForDeployment } from '../data/tenant.js';
import { aiMeter } from './aiUsage.js';

const prefix = (id) => `client-ai:${id}`;
const keysName = (id) => `${prefix(id)}:keys`;

/** What this client's keys have used, and their settings. */
export const clientUsage = (deployment) => aiMeter(prefix(deployment.id), (fn) => runForDeployment(deployment, fn));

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

/** { provider: { provider, model, endpoint, last4, addedAt, addedBy, apiKey } }, empty when the client has none. */
export async function readClientKeys(deployment) {
  if (!deployment?.id || !env.clientDatabaseUrl) return {};
  const stored = (await runForDeployment(deployment, () => redis.hgetall(keysName(deployment.id)))) || {};
  const keys = {};
  for (const [provider, { sealed, ...rest }] of Object.entries(stored)) {
    const apiKey = openKey(sealed, deployment.id);
    if (apiKey) keys[provider] = { ...rest, provider, apiKey };
    else console.warn(`[ai] the ${provider} key of client domain ${deployment.id} cannot be read; it has to be entered again`);
  }
  return keys;
}

/** What an admin panel may show of a key. */
export const describeKey = ({ model, endpoint, last4, addedAt, addedBy }) => (
  { model, endpoint: endpoint || null, last4, addedAt, addedBy: addedBy || null });

export async function saveClientKey(deployment, { provider, model, endpoint, apiKey }, { by }) {
  const record = {
    model, endpoint: endpoint || null,
    sealed: sealKey(apiKey, deployment.id),
    last4: apiKey.slice(-4),
    addedAt: new Date().toISOString(),
    addedBy: by || null,
  };
  await runForDeployment(deployment, () => redis.hset(keysName(deployment.id), { [provider]: record }));
}

/** What it has used so far stays. */
export const removeClientKey = (deployment, provider) => (
  runForDeployment(deployment, () => redis.hdel(keysName(deployment.id), provider)));

/** When the client domain itself is deleted. */
export async function removeClientAi(deployment) {
  if (!env.clientDatabaseUrl) return;
  await runForDeployment(deployment, async () => {
    const keys = await scanKeys(`${prefix(deployment.id)}:*`);
    if (keys.length) await redis.del(...keys);
  });
}
