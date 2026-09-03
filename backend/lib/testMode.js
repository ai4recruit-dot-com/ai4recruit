// Fixed verification codes, for store reviewers only.
//
// Google Play and the App Store both review a build by using it. The candidate
// flow in this product is gated on a one-time code emailed to the candidate —
// and a reviewer has no inbox on our customers' domains, so they cannot get
// past it. A build they cannot get past is a build they reject.
//
// The narrow answer is a fixed code for a named list of addresses. The scope
// is deliberately small enough to reason about in one sentence:
//
//   · TEST_MODE_ENABLED must be exactly the string 'true'
//   · AND the address must appear verbatim in TEST_EMAILS
//
// Anything else keeps the crypto.randomInt code it has always had. There is no
// pattern match, no domain wildcard and no "starts with test" rule — each of
// those would eventually match a real candidate, and this one cannot.
//
// The code still goes through the same hash, the same TTL, the same attempt
// counter and the same invite check as every other code. The only thing that
// changes is which six digits were generated.

import { env } from './env.js';

const allowed = new Set(env.testEmails);

/** Is this one of the addresses the store reviewer signs in as? */
export function isTestAccount(email) {
  if (!env.testModeEnabled) return false;
  return allowed.has(String(email || '').trim().toLowerCase());
}

/**
 * The code to issue for this address, or null to generate a random one.
 *
 * Returning null rather than a boolean keeps the call site a single
 * expression, so the existing line that generates the code stays one line.
 */
export function fixedOtpFor(email) {
  return isTestAccount(email) ? env.testOtp : null;
}

/** Everything the seed script and the review notes need, in one place. */
export function testModeSummary() {
  return {
    enabled: env.testModeEnabled,
    otp: env.testOtp,
    emails: [...allowed],
  };
}
