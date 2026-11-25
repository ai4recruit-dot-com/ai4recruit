// Proving that whoever is signing an offer is the candidate it was sent to.
//
// The public offer routes authorise on knowledge of the offer id alone. For
// *reading* that is a deliberate design - the candidate has no account, so the
// emailed link is the credential, the same bargain every e-signature product
// makes. For *signing* it is not good enough: a signature is a legal act, the
// record stamps a name, a timestamp and an IP, and anyone who forwarded,
// screenshotted or guessed the link could produce one indistinguishable from
// the real thing.
//
// So signing and declining now need the same proof the assessment flow already
// asks for: a one-time code delivered to the invited address. The code goes to
// the address stored on the offer, never to one supplied in the request - a
// client-chosen recipient would turn this into an open relay and prove nothing.
//
// Nothing about viewing or downloading changes.

import crypto from 'crypto';
import { store } from '../../data/store.js';
import { env } from '../../config/env.js';

export const OTP_TTL_SECONDS = 600;          // 10 minutes
export const VERIFIED_TTL_SECONDS = 1800;    // 30 minutes to finish signing
export const MAX_OTP_ATTEMPTS = 5;

/**
 * The key space these codes live in.
 *
 * Prefixed so an offer code can never be mistaken for an assessment code:
 * store.saveOtp builds `otp:<scope>:<email>`, and without the prefix an offer
 * id and an assessment id would share one namespace.
 */
export const offerScope = (offerId) => `offer:${offerId}`;

/**
 * Only the hash is stored, so a leaked database row cannot be replayed as a
 * working code. Bound to the offer AND the email, so a code issued for one
 * offer cannot be presented against another.
 */
export function hashOtp(offerId, email, code) {
  return crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`${offerId}:${String(email).trim().toLowerCase()}:${code}`)
    .digest('hex');
}

/** Six digits from a real CSPRNG. Math.random must never mint a credential. */
export function generateOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Has this offer's invited candidate proved their identity recently? */
export async function isOfferVerified(offer) {
  if (!offer?.candidateEmail) return false;
  return store.isVerified(offer.candidateEmail, offerScope(offer.id));
}

/**
 * Constant-time comparison, so a wrong code cannot be narrowed down by timing.
 * Both sides are hex digests of equal length, which keeps this simple.
 */
export function hashesMatch(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * The address a code may be sent to, given what the caller claims.
 *
 * Returns the offer's own address when the claim matches it, and null
 * otherwise - the caller then answers identically either way, so this cannot
 * be used to discover which address an offer belongs to.
 */
export function deliverableAddress(offer, claimedEmail) {
  const invited = String(offer?.candidateEmail || '').trim().toLowerCase();
  const claimed = String(claimedEmail || '').trim().toLowerCase();
  if (!invited || !claimed) return null;
  return invited === claimed ? invited : null;
}
