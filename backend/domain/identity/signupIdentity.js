// Working out whether a signup is a new customer or the same person again.
//
// A five-day trial is worth five days. Five accounts is worth twenty-five, and
// making five accounts costs nothing at all: a different address, a different
// browser profile, done. So the trial has to be attached to something more
// durable than the email on the form.
//
// Three things are recorded per signup, and a trial is refused if any of them
// has already had one:
//
//   the email root   the address with the tricks removed — Gmail ignores dots
//                    and everything after a plus, so a.s.h.a+1@gmail.com and
//                    asha@gmail.com are one inbox and one person
//   the network      the caller's address, and separately its /24, because a
//                    dynamic IP moves within its block
//   the device       a fingerprint the browser sends: screen, timezone,
//                    language, platform. It survives a new email, a new
//                    browser profile and a VPN, which is exactly the case the
//                    other two signals miss
//
// What this is honest about
// -------------------------
// None of this is unbeatable, and it is important nobody believes otherwise. A
// determined person with a fresh browser profile on a different machine and a
// real second inbox gets a second trial, and no system short of identity
// documents stops that. VPNs specifically: a VPN changes the network signals
// and nothing else, so the device fingerprint is what catches that case — and
// a different device behind a VPN defeats both. Detecting VPN exit nodes
// properly needs a commercial IP-reputation feed, which this deployment does
// not have.
//
// What it does do is turn "change the email and go again" — thirty seconds —
// into "new machine, new browser, new real inbox", which is most of the value.
//
// A refusal never blocks the signup
// ---------------------------------
// The account is always created; only the trial is withheld. Offices, homes,
// universities and every mobile carrier put hundreds of unrelated people
// behind one address, so refusing the signup itself would lock out real
// customers to stop a cheat who has other options anyway. Losing a trial is
// recoverable — support can grant one. Being unable to sign up is not.

import crypto from 'crypto';
import { env } from '../../config/env.js';

/**
 * Providers that ignore dots in the local part. Everywhere else, dots are
 * significant and stripping them would merge two genuinely different people.
 */
const DOT_INSENSITIVE = new Set([
  'gmail.com', 'googlemail.com',
]);

/** Domains that are the same inbox under another name. */
const DOMAIN_ALIASES = {
  'googlemail.com': 'gmail.com',
  'hotmail.co.uk': 'hotmail.com',
  'live.co.uk': 'live.com',
};

/**
 * Throwaway inbox providers.
 *
 * Not a complete list — no such list exists, and new ones appear weekly. It
 * covers the ones a person reaches for first, which is the point: the aim is
 * to make the easy path stop working, not to win an arms race.
 */
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.info', 'guerrillamail.biz',
  '10minutemail.com', '10minutemail.net', 'tempmail.com', 'temp-mail.org',
  'throwawaymail.com', 'yopmail.com', 'yopmail.net', 'getnada.com', 'nada.email',
  'dispostable.com', 'trashmail.com', 'trashmail.de', 'fakeinbox.com',
  'sharklasers.com', 'grr.la', 'spam4.me', 'maildrop.cc', 'mintemail.com',
  'mohmal.com', 'emailondeck.com', 'tempinbox.com', 'mailnesia.com',
  'inboxkitten.com', 'mailsac.com', 'burnermail.io', 'anonaddy.me',
  'moakt.com', 'tmpmail.org', 'tmpmail.net', 'luxusmail.org', 'vomoto.com',
  'byom.de', 'discard.email', 'spambog.com', 'mytemp.email', 'harakirimail.com',
]);

const hmac = (value) =>
  crypto.createHmac('sha256', env.jwtSecret).update(String(value)).digest('hex').slice(0, 32);

/**
 * The inbox an address actually reaches, as a comparison key.
 *
 * Plus-tags are stripped everywhere: every major provider treats them as the
 * same mailbox, and they are the single most common way to make one inbox look
 * like ten. Dots are stripped only where the provider ignores them.
 */
export function emailRoot(email) {
  const raw = String(email || '').trim().toLowerCase();
  const at = raw.lastIndexOf('@');
  if (at <= 0) return raw;

  let local = raw.slice(0, at);
  let domain = raw.slice(at + 1);

  domain = DOMAIN_ALIASES[domain] || domain;

  const plus = local.indexOf('+');
  if (plus >= 0) local = local.slice(0, plus);

  if (DOT_INSENSITIVE.has(domain)) local = local.replace(/\./g, '');

  return local ? `${local}@${domain}` : raw;
}

/** Is this a throwaway inbox provider? */
export function isDisposableEmail(email) {
  const domain = String(email || '').trim().toLowerCase().split('@').pop();
  if (!domain) return false;
  if (DISPOSABLE_DOMAINS.has(domain)) return true;
  // Some providers hand out endless subdomains of one throwaway root.
  return [...DISPOSABLE_DOMAINS].some(d => domain.endsWith(`.${d}`));
}

/** The caller's address, taking the first hop of a proxy chain. */
export function clientAddress(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length) return forwarded.split(',')[0].trim();
  return req?.socket?.remoteAddress || req?.ip || '';
}

/**
 * The /24 (or IPv6 /64) the address sits in.
 *
 * A home connection is handed a new address every few days, always from the
 * same block. Matching on the exact address alone would miss "wait for the
 * router to reboot, sign up again"; matching on the block catches it.
 */
function networkBlock(address) {
  const addr = String(address || '');
  if (!addr) return '';
  if (addr.includes(':')) return addr.split(':').slice(0, 4).join(':');   // IPv6 /64
  const parts = addr.split('.');
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : addr;
}

/**
 * Normalises the fingerprint the browser sent.
 *
 * It is not trusted — anyone can post whatever they like here, and someone who
 * clears it gets treated as a device with no fingerprint rather than as a new
 * one. It is a signal among three, not a gate on its own.
 */
function deviceKey(fingerprint) {
  const fp = String(fingerprint || '').trim();
  // Too short to be one of ours, or absent entirely.
  return fp.length >= 16 && fp.length <= 256 ? fp : '';
}

/**
 * Everything a trial decision is made from, hashed.
 *
 * The raw address never reaches storage. An IP is personal data and, on this
 * product, also a rough location — there is no reason to keep one when all we
 * ever do is compare it to another.
 */
export function signupSignals(req, { email, deviceFingerprint } = {}) {
  const address = clientAddress(req);
  const device = deviceKey(deviceFingerprint);
  const root = emailRoot(email);

  return {
    // Kept in the clear: it is derived from an address the account already
    // stores, so hashing it would protect nothing and make support impossible.
    emailRoot: root,
    ip: address ? hmac(`ip:${address}`) : null,
    subnet: address ? hmac(`net:${networkBlock(address)}`) : null,
    device: device ? hmac(`dev:${device}`) : null,
    userAgent: req?.headers?.['user-agent']
      ? hmac(`ua:${String(req.headers['user-agent']).slice(0, 400)}`)
      : null,
  };
}

/**
 * The signals a trial is claimed against, in the order they are checked.
 *
 * The user agent is deliberately absent. Millions of people share a browser
 * version, so it identifies nothing on its own — it is recorded for support to
 * look at, never matched on.
 */
export function claimKeys(signals) {
  return [
    signals.emailRoot ? { kind: 'email', value: signals.emailRoot } : null,
    signals.device ? { kind: 'device', value: signals.device } : null,
    signals.ip ? { kind: 'ip', value: signals.ip } : null,
    signals.subnet ? { kind: 'subnet', value: signals.subnet } : null,
  ].filter(Boolean);
}

/** What to tell someone whose trial was refused, by which signal matched. */
export const REFUSAL_MESSAGE = {
  email: 'A free trial has already been used with this email address. '
    + 'Your account is ready to use — contact us for a licence to start creating assessments.',
  device: 'A free trial has already been used from this device. '
    + 'Your account is ready to use — contact us for a licence to start creating assessments.',
  ip: 'A free trial has already been used from this network. '
    + 'Your account is ready to use — contact us for a licence, or if you are on a shared office connection.',
  subnet: 'A free trial has already been used from this network. '
    + 'Your account is ready to use — contact us for a licence, or if you are on a shared office connection.',
};

/**
 * How many trials one network may start before the block is treated as shared.
 *
 * Exactly one would be wrong. A twenty-person startup behind one office router
 * is twenty legitimate people, and the second of them is not a cheat. Allowing
 * a handful per block and then stopping catches the person cycling their home
 * connection while leaving a real office mostly alone — and the ones it does
 * catch keep their account and can ask support.
 */
export const NETWORK_TRIAL_ALLOWANCE = { ip: 2, subnet: 4 };
