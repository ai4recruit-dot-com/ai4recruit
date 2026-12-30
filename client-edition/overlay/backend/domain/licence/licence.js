// The licence of this installation.
//
// LICENCE_KEY is the number of the licence. LICENCE_TOKEN holds the company name,
// the licence dates and which key it belongs to, signed by the supplier. It is
// checked here with the supplier's public key, so the dates cannot be edited, and
// a key works only together with its own token. Without a running licence the site is read-only: people
// can sign in, open and download everything, but nothing new can be created.
//
// To renew: replace both values with the new ones and restart the server.

import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { vendor } from '../../config/vendor.js';

const PUBLIC_KEY = '__LICENCE_PUBLIC_KEY__';
const DAY_MS = 24 * 60 * 60 * 1000;

/** The contents of a licence, or null when the token is not genuine or belongs to another key. */
export function readLicence(key, token, publicKey = PUBLIC_KEY) {
  try {
    const [body, signature, extra] = String(token || '').trim().split('.');
    if (!body || !signature || extra !== undefined) return null;
    const verifier = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (!crypto.verify(null, Buffer.from(body), verifier, Buffer.from(signature, 'base64url'))) return null;
    const licence = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const number = String(key || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (crypto.createHash('sha256').update(number).digest('hex') !== licence.keyHash) return null;
    if (!Number.isFinite(Date.parse(licence.startsAt)) || !Number.isFinite(Date.parse(licence.endsAt))) return null;
    return licence;
  } catch {
    return null;
  }
}

const installed = readLicence(env.licenceKey, env.licenceToken);
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

const MESSAGES = {
  missing: () => 'LICENCE_KEY or LICENCE_TOKEN is not set, so this site is read-only.',
  invalid: () => 'The licence key and token are not valid together, so this site is read-only. Copy both again.',
  'not-started': (l) => `The licence starts on ${day(l.startsAt)}. Until then this site is read-only.`,
  expired: (l) => `The licence ended on ${day(l.endsAt)}, so this site is read-only until a new licence key is installed.`,
};

/** Whether new things may be created now, and what to tell people if not. */
export function licenceState(licence = installed, now = Date.now()) {
  let reason = null;
  if (!licence) reason = env.licenceKey && env.licenceToken ? 'invalid' : 'missing';
  else if (now < Date.parse(licence.startsAt)) reason = 'not-started';
  else if (now >= Date.parse(licence.endsAt)) reason = 'expired';
  return {
    active: !reason,
    reason,
    message: reason ? MESSAGES[reason](licence) : null,
    company: licence?.company || null,
    startsAt: licence?.startsAt || null,
    endsAt: licence?.endsAt || null,
    daysRemaining: licence ? Math.ceil((Date.parse(licence.endsAt) - now) / DAY_MS) : null,
    renewal: vendor,
  };
}
