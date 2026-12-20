// Fixed verification codes, for store reviewers only.
//
// Google Play and the App Store both review a build by using it. The candidate
// flow in this product is gated on a one-time code emailed to the candidate -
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
// pattern match, no domain wildcard and no "starts with test" rule - each of
// those would eventually match a real candidate, and this one cannot.
//
// The code still goes through the same hash, the same TTL, the same attempt
// counter and the same invite check as every other code. The only thing that
// changes is which six digits were generated.

import { env } from '../../config/env.js';

const allowed = new Set(env.testEmails.map(normalise));

/**
 * Strips a +suffix, so one listed address covers a tester per tag.
 *
 * "playstore.candidate+reviewer2@ai4recruit.com" is the same mailbox as
 * "playstore.candidate@ai4recruit.com" at every provider that supports plus
 * addressing. A second tester can therefore take a distinct identity - and so a
 * distinct session - without anyone editing the server's environment first.
 *
 * Still exact matching, not a wildcard: the local part before the "+" and the
 * whole domain must match an address that was explicitly listed.
 */
function normalise(email) {
  const value = String(email || '').trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at < 1) return value;

  const local = value.slice(0, at);
  const domain = value.slice(at);
  const plus = local.indexOf('+');
  return plus === -1 ? value : `${local.slice(0, plus)}${domain}`;
}

/** Is this one of the addresses the store reviewer signs in as? */
export function isTestAccount(email) {
  if (!env.testModeEnabled) return false;
  return allowed.has(normalise(email));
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
