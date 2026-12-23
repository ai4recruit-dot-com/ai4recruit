/*
 * Security regression suite.
 *
 *   node backend/tests/security.test.mjs
 *   npm run test:security          (from the repo root)
 *
 * Covers the findings from the QA report that were actually code defects:
 *
 *   TC-043  offer links had no identity check - anyone with the id could sign
 *   TC-044  offer emails interpolated candidate text without escaping
 *   TC-046  declining an already-declined offer succeeded twice
 *   race    free-plan assessment quota could be beaten by concurrent requests
 *   limits  auth, signup and password reset were rate-limited by IP alone
 *
 * Everything runs against an in-memory store, so no real customer data is read
 * or written and the suite is safe to run anywhere.
 */
import 'dotenv/config';

// Unset BEFORE anything imports the mailer: with a key present this suite
// would post real messages to a real provider while exercising the offer
// flow. Without one, sendEmail short-circuits to { sent: false } and the test
// asserts on the OTP store instead - which is a stronger check anyway, because
// a code that was never issued cannot have been delivered anywhere.
delete process.env.RESEND_API_KEY;

/* ── Tiny harness ────────────────────────────────────────────────────── */
const results = [];
let currentGroup = '';

const group = (name) => { currentGroup = name; };
const check = (label, pass, detail = '') =>
  results.push({ group: currentGroup, label, pass: !!pass, detail });

async function expectStatus(label, run, expected) {
  const { status, body } = await run();
  check(label, status === expected, `HTTP ${status}${body?.error ? ` - ${body.error}` : ''}`);
  return { status, body };
}

/* ── In-memory store ─────────────────────────────────────────────────── */
const { store } = await import('../data/store.js');

const users = new Map();
const offers = new Map();
const otps = new Map();
const verified = new Set();
const counters = new Map();

store.getUser = async (e) => users.get(String(e || '').toLowerCase()) || null;
store.getOffer = async (id) => offers.get(id) || null;
store.saveOffer = async (o) => { offers.set(o.id, o); return o; };
store.updateOffer = async (id, fn) => {
  const o = offers.get(id); if (!o) return null; fn(o); return o;
};
store.saveOtp = async (email, scope, codeHash, ttl) => {
  otps.set(`${scope}:${String(email).toLowerCase()}`, { codeHash, attempts: 0, ttl });
};
store.getOtp = async (email, scope) => otps.get(`${scope}:${String(email).toLowerCase()}`) || null;
store.bumpOtpAttempts = async (email, scope) => {
  const r = otps.get(`${scope}:${String(email).toLowerCase()}`);
  if (r) r.attempts = (r.attempts || 0) + 1;
};
store.clearOtp = async (email, scope) => { otps.delete(`${scope}:${String(email).toLowerCase()}`); };
store.markVerified = async (email, scope) => { verified.add(`${scope}:${String(email).toLowerCase()}`); };
store.isVerified = async (email, scope) => verified.has(`${scope}:${String(email).toLowerCase()}`);

// The Upstash client's methods are non-writable own properties, so it cannot
// be stubbed - and it should not be. The two things below depend on Redis
// primitives rather than on JavaScript:
//
//   · reserveQuota's atomicity comes from a SET NX lock
//   · the rate limiter's counting comes from INCR + EXPIRE
//
// Faking either would test the fake. So those two groups run against the real
// store, using throwaway keys that are deleted afterwards, and everything else
// uses the in-memory maps above.
const { redis } = await import('../data/store.js');

// A name no real customer could have, and a unique suffix so two runs of this
// suite cannot collide with each other.
const RUN = `${Date.now().toString(36)}`;
const TEST_EMAIL = `__security_test_${RUN}__@ai4recruit.invalid`;
const cleanup = [];

/** The rate-limit keys an offer's OTP endpoints create, for cleanup. */
const offerLimiterKeys = (id) => [
  `ratelimit:offer-otp-req:${id}:unknown`,
  `ratelimit:offer-otp-verify:${id}:unknown`,
];

/* ── Route helpers ───────────────────────────────────────────────────── */
function findHandler(router, method, path) {
  const layer = router.stack.find(l => l.route?.path === path && l.route.methods[method]);
  if (!layer) throw new Error(`no ${method.toUpperCase()} ${path}`);
  return layer.route.stack;         // the whole chain, middleware included
}

/** Runs a middleware chain the way express would, and captures the response. */
async function callChain(stack, req) {
  let status = 200;
  let body = null;
  let ended = false;

  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { status = c; return this; },
    json(o) { body = o; ended = true; return this; },
    send(o) { body = o; ended = true; return this; },
    on() {}, get headersSent() { return ended; },
  };

  for (const layer of stack) {
    if (ended) break;
    await new Promise((resolve, reject) => {
      let called = false;
      const next = (err) => { called = true; err ? reject(err) : resolve(); };
      Promise.resolve(layer.handle(req, res, next))
        .then(() => { if (!called && ended) resolve(); else if (!called) resolve(); })
        .catch(reject);
    });
  }
  return { status, body };
}

const makeReq = (over = {}) => ({
  body: {}, params: {}, query: {}, headers: {}, socket: { remoteAddress: '10.0.0.1' },
  ...over,
});

// Unique per run, so the suite never inherits its own rate-limit counters.
// The offer OTP bucket is keyed by offer id, so a fixed id meant the second run
// of this file was throttled by the first.
const OFFER_ID = `offer-${RUN}`;
const SECOND_OFFER_ID = `offer2-${RUN}`;

/* ══════════════════════════════════════════════════════════════════════
   TC-043 - an offer can only be signed by the invited candidate
   ══════════════════════════════════════════════════════════════════════ */
group('TC-043 offer identity');

const { publicOfferRouter } = await import('../routes/offer.js');
const signChain = findHandler(publicOfferRouter, 'post', '/:id/sign');
const declineChain = findHandler(publicOfferRouter, 'post', '/:id/decline');
const otpReqChain = findHandler(publicOfferRouter, 'post', '/:id/otp/request');
const otpVerifyChain = findHandler(publicOfferRouter, 'post', '/:id/otp/verify');

const OFFER = {
  id: OFFER_ID,
  recruiterId: 'recruiter@example.com',
  recruiterName: 'Jai',
  companyName: 'Acme',
  candidateName: 'Asha',
  candidateEmail: 'asha@example.com',
  position: 'Frontend Engineer',
  status: 'sent',
  createdAt: new Date().toISOString(),
  signature: null,
};
offers.set(OFFER.id, { ...OFFER });

// A stranger with the link, no verification.
await expectStatus(
  'a stranger holding the link cannot sign',
  () => callChain(signChain, makeReq({
    params: { id: OFFER_ID },
    body: { signatureType: 'type', signatureValue: 'Asha', fullName: 'Asha' },
  })),
  403,
);

await expectStatus(
  'a stranger holding the link cannot decline',
  () => callChain(declineChain, makeReq({ params: { id: OFFER_ID } })),
  403,
);

check('the offer is untouched after both attempts',
  offers.get(OFFER_ID).status === 'sent', offers.get(OFFER_ID).status);

// A code cannot be redirected to an attacker's inbox.
//
// Checked at the store rather than the mailer: a code that was never minted
// cannot have been delivered, and the store is observable while an ES module's
// exports are read-only.
const { hashOtp, offerScope } = await import('../domain/identity/offerIdentity.js');

const attackerAsk = await callChain(otpReqChain, makeReq({
  params: { id: OFFER_ID },
  body: { candidateEmail: 'attacker@evil.com' },
}));
check('no code is minted for an address that is not on the offer',
  !otps.has(`${offerScope(OFFER_ID)}:attacker@evil.com`));
check('and the response does not reveal that the address was wrong',
  attackerAsk.status === 200 && attackerAsk.body?.sent === true,
  `HTTP ${attackerAsk.status}`);

await callChain(otpReqChain, makeReq({
  params: { id: OFFER_ID },
  body: { candidateEmail: 'asha@example.com' },
}));
check('a code IS minted for the invited address',
  otps.has(`${offerScope(OFFER_ID)}:asha@example.com`));

// The wrong code is refused, and burns an attempt.
await expectStatus(
  'a wrong code is refused',
  () => callChain(otpVerifyChain, makeReq({
    params: { id: OFFER_ID },
    body: { candidateEmail: 'asha@example.com', code: '000000' },
  })),
  401,
);

// The right code verifies, and only then can she sign.
// The issued code is genuinely random and only its hash is stored, which is
// the point - so the test cannot read it back. It substitutes the hash of a
// code it does know, which exercises the same comparison path.
const stored = otps.get(`${offerScope(OFFER_ID)}:asha@example.com`);
const goodCode = '424242';
stored.codeHash = hashOtp(OFFER_ID, 'asha@example.com', goodCode);
stored.attempts = 0;

await expectStatus(
  'the correct code verifies',
  () => callChain(otpVerifyChain, makeReq({
    params: { id: OFFER_ID },
    body: { candidateEmail: 'asha@example.com', code: goodCode },
  })),
  200,
);

await expectStatus(
  'the verified candidate can now sign',
  () => callChain(signChain, makeReq({
    params: { id: OFFER_ID },
    body: { signatureType: 'type', signatureValue: 'Asha', fullName: 'Asha' },
  })),
  200,
);
check('the offer is now signed', offers.get(OFFER_ID).status === 'signed');

/* ══════════════════════════════════════════════════════════════════════
   TC-045 / TC-046 - terminal states are terminal
   ══════════════════════════════════════════════════════════════════════ */
group('TC-045/046 terminal states');

await expectStatus('signing an already-signed offer is refused',
  () => callChain(signChain, makeReq({
    params: { id: OFFER_ID },
    body: { signatureType: 'type', signatureValue: 'x', fullName: 'x' },
  })), 409);

offers.set(SECOND_OFFER_ID, { ...OFFER, id: SECOND_OFFER_ID, status: 'declined' });
verified.add(`${offerScope(SECOND_OFFER_ID)}:asha@example.com`);
await expectStatus('declining an already-declined offer is refused (was allowed twice)',
  () => callChain(declineChain, makeReq({ params: { id: SECOND_OFFER_ID } })), 409);

/* ══════════════════════════════════════════════════════════════════════
   TC-044 - candidate text is escaped in emails
   ══════════════════════════════════════════════════════════════════════ */
group('TC-044 email escaping');

const offerSrc = (await import('node:fs')).readFileSync(
  new URL('../routes/offer.js', import.meta.url), 'utf8',
);
const emailBlocks = offerSrc.match(/emailShell\(`[\s\S]*?`\)/g) || [];
check('offer.js has email templates to check', emailBlocks.length >= 3, `${emailBlocks.length} found`);

const unescaped = [];
for (const block of emailBlocks) {
  for (const m of block.matchAll(/\$\{\s*(offer\.[A-Za-z.]+|candidateName|customMessage|fullName)\s*\}/g)) {
    unescaped.push(m[0]);
  }
}
check('no candidate-supplied value is interpolated raw into an email',
  unescaped.length === 0, unescaped.join(', ') || 'all escaped');

const { escapeHtml } = await import('../shared/validate.js');
check('escapeHtml neutralises a script tag',
  !escapeHtml('<script>alert(1)</script>').includes('<script'),
  escapeHtml('<script>alert(1)</script>'));
check('escapeHtml survives an ampersand in a company name',
  escapeHtml('Smith & Sons').includes('&amp;'));

/* ══════════════════════════════════════════════════════════════════════
   Quota race - the reservation is atomic
   ══════════════════════════════════════════════════════════════════════ */
group('Quota race condition');

const { candidateAllowance, assessmentAllowance, currentPeriod } = await import('../domain/billing/plans.js');

// getUser is restored to the real one for this group, because the lock and the
// read have to see the same store or the race is not being tested at all.
const stubbedGetUser = store.getUser;
delete store.getUser;

const FREE_KEY = `user:${TEST_EMAIL}`;
cleanup.push(FREE_KEY, `lock:${FREE_KEY}`);

// The monthly invitation allowance rather than the assessment one. Starter's
// assessments became unlimited when it turned into a five-day trial - the
// limit on it is the clock - so this is the counter that still has a ceiling
// to race for. It is the same reservation code either way, which is the thing
// this test is actually protecting.
const period = currentPeriod();
await redis.set(FREE_KEY, {
  email: TEST_EMAIL,
  plan: 'free',
  // Nine of the ten invitations already sent: exactly one left.
  usage: { candidatePeriod: period, candidatesInPeriod: 9 },
});

// Ten invitations fired together. Before the fix every one of them read "9
// used, one left" and every one of them spent it.
const attempts = await Promise.all(
  Array.from({ length: 10 }, () =>
    store.reserveQuota(TEST_EMAIL, 'candidate', (u) => candidateAllowance(u).limit, period)),
);

const granted = attempts.filter(a => a.ok).length;
check('exactly one of ten concurrent invitations is granted', granted === 1, `${granted} granted`);
check('the other nine are refused with a quota answer',
  attempts.filter(a => !a.ok && a.remaining === 0).length === 9,
  `${attempts.filter(a => !a.ok).length} refused`);

const after = await redis.get(FREE_KEY);
check('the stored counter lands exactly on the limit, never past it',
  after?.usage?.candidatesInPeriod === 10, String(after?.usage?.candidatesInPeriod));

// An unlimited plan must not be throttled by the same code path.
const PAID_KEY = `user:paid_${TEST_EMAIL}`;
cleanup.push(PAID_KEY, `lock:${PAID_KEY}`);
await redis.set(PAID_KEY, {
  email: `paid_${TEST_EMAIL}`, plan: 'growth', usage: { assessmentsCreated: 0 },
});

const paid = await Promise.all(
  Array.from({ length: 5 }, () =>
    store.reserveQuota(`paid_${TEST_EMAIL}`, 'assessment', (u) => assessmentAllowance(u).limit)),
);
check('an unlimited plan grants every concurrent request',
  paid.every(p => p.ok), `${paid.filter(p => p.ok).length}/5`);

store.getUser = stubbedGetUser;

/* ══════════════════════════════════════════════════════════════════════
   Rate limiting - keyed by more than the IP
   ══════════════════════════════════════════════════════════════════════ */
group('Rate limiting');

const limitSrc = (await import('node:fs')).readFileSync(
  new URL('../middleware/rateLimit.js', import.meta.url), 'utf8',
);
check('sign-in is limited by email as well as IP', limitSrc.includes("name: 'auth-email'"));
check('sign-up is limited by email as well as IP', limitSrc.includes("name: 'signup-email'"));
check('sign-up has a global ceiling so mass creation cannot fill the store',
  limitSrc.includes("name: 'signup-global'"));

const authSrc = (await import('node:fs')).readFileSync(
  new URL('../routes/auth.js', import.meta.url), 'utf8',
);
check('forgot-password is limited by the targeted address', authSrc.includes("name: 'pw-forgot-email'"));
check('reset is limited by the token being guessed', authSrc.includes("name: 'pw-reset-token'"));

// Behavioural: the composed limiter really does stop at the tighter bucket.
// Counting is INCR + EXPIRE in Redis, so this runs against the real thing with
// a name unique to this run - otherwise a second run would inherit the first
// run's counters and every request would already be over the limit.
const { rateLimit, compose } = await import('../middleware/rateLimit.js');
const IP_BUCKET = `t-ip-${RUN}`;
const EMAIL_BUCKET = `t-email-${RUN}`;
cleanup.push(`ratelimit:${IP_BUCKET}:unknown`, `ratelimit:${EMAIL_BUCKET}:a@b.com`);

const chained = compose(
  rateLimit({ name: IP_BUCKET, max: 100, windowSeconds: 60 }),
  rateLimit({ name: EMAIL_BUCKET, max: 2, windowSeconds: 60, keyFn: (r) => r.body.email }),
);

let blocked = 0;
for (let i = 0; i < 5; i += 1) {
  // A limiter that refuses answers the response and never calls next, so the
  // promise has to settle on either path or this hangs forever.
  const outcome = await new Promise((resolve) => {
    const res = {
      headers: {},
      setHeader() {},
      status(c) { this.code = c; return this; },
      json() { resolve(this.code); return this; },
    };
    chained({ body: { email: 'a@b.com' }, headers: {}, socket: {} }, res, () => resolve(200));
  });
  if (outcome === 429) blocked += 1;
}
check('the tighter bucket stops the request even when the looser one allows it',
  blocked === 3, `${blocked} of 5 blocked (expected 3)`);

/* ── Clean up ────────────────────────────────────────────────────────── */
// Every key this suite wrote, removed. A test that leaves rows behind is a
// test nobody runs twice.
cleanup.push(...offerLimiterKeys(OFFER_ID), ...offerLimiterKeys(SECOND_OFFER_ID));

let cleaned = 0;
for (const key of cleanup) {
  try { await redis.del(key); cleaned += 1; } catch { /* already gone */ }
}
check('test keys cleaned up', cleaned === cleanup.length, `${cleaned}/${cleanup.length}`);

/* ── Report ──────────────────────────────────────────────────────────── */
const pass = results.filter(r => r.pass).length;
const lines = [];
let last = '';
for (const r of results) {
  if (r.group !== last) { lines.push(`\n── ${r.group} ──`); last = r.group; }
  lines.push(`${r.pass ? 'PASS' : 'FAIL'}  ${r.label}${r.detail ? `  -> ${r.detail}` : ''}`);
}
lines.push(`\n${pass}/${results.length} passed`);

const out = lines.join('\n');
(await import('node:fs')).writeFileSync(
  new URL('./security-results.txt', import.meta.url), `${out}\n`, 'utf8',
);
console.log(out);
process.exit(pass === results.length ? 0 : 1);
