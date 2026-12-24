// Licences for companies that run their own copy of the app. Each has two parts:
//
//   LICENCE_KEY    32 random-looking characters, the licence's number
//   LICENCE_TOKEN  who it is for and from when to when, and which key it
//                  belongs to, signed with our private key (LICENCE_SIGNING_KEY)
//
// Their copy holds only the public key, so the dates cannot be changed without
// us, and a key works only with its own token. A renewal is a new pair, not new
// code. The same dates always give the same key, so a second download matches
// the first.
//
// Losing LICENCE_SIGNING_KEY means no copy already handed over can be renewed.

import crypto from 'node:crypto';
import { HttpError } from '../../shared/validate.js';
import { licenceState } from '../licence/licence.js';

const signingKeyValue = () => (process.env.LICENCE_SIGNING_KEY || '').trim();
export const signingConfigured = () => !!signingKeyValue();

function privateKey() {
  try {
    return crypto.createPrivateKey({ key: Buffer.from(signingKeyValue(), 'base64'), format: 'der', type: 'pkcs8' });
  } catch {
    throw new HttpError(503, 'LICENCE_SIGNING_KEY is missing or not valid on this server. Add it to the backend environment and restart.', { code: 'NO_SIGNING_KEY' });
  }
}

/** The dates to hand out for this account, or a refusal that says what to do first. */
export function licencePeriod(owner) {
  const state = licenceState(owner);
  if (state.kind !== 'licensed' || !state.active || !state.endsAt) {
    throw new HttpError(409, state.reason === 'suspended'
      ? 'The licence of this account is paused. Resume it first.'
      : 'Set the licence dates of this account first. The code is handed over with a licence that is running.', { code: 'LICENCE_NEEDED' });
  }
  return { startsAt: state.startsAt || new Date().toISOString(), endsAt: state.endsAt };
}

// No I, L, O or U: they are easily misread.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Eight groups of four, 160 bits. Nobody can work it out without our private key. */
function licenceNumber(signer, licence) {
  const secret = signer.export({ format: 'der', type: 'pkcs8' });
  const bytes = crypto.createHmac('sha256', secret).update(JSON.stringify(['licence-key', ...licence])).digest();
  return [...bytes].map(b => ALPHABET[b & 31]).join('').match(/.{4}/g).join('-');
}

/** @returns {{ key: string, token: string }} token = base64url(JSON) + "." + base64url(signature) */
export function issueLicence({ company, startsAt, endsAt }) {
  const signer = privateKey();
  const key = licenceNumber(signer, [company, startsAt, endsAt]);
  const keyHash = crypto.createHash('sha256').update(key.replace(/-/g, '')).digest('hex');
  const body = Buffer.from(JSON.stringify({ company, startsAt, endsAt, keyHash, issuedAt: new Date().toISOString() })).toString('base64url');
  return { key, token: `${body}.${crypto.sign(null, Buffer.from(body), signer).toString('base64url')}` };
}
