import crypto from 'crypto';
import { Router } from 'express';
import Stripe from 'stripe';
import Razorpay from 'razorpay';
import { store } from '../store.js';
import { requireAuth } from '../middleware/auth.js';
import { usageSnapshot } from '../middleware/plan.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { asyncRoute, badRequest, requireOneOf, HttpError } from '../lib/validate.js';
import { PLANS, PAID_PLANS, planOf, planChangeCheck, isPlanId } from '../lib/plans.js';
import { env, primaryFrontendUrl } from '../lib/env.js';

const router = Router();

// ── Razorpay (active provider) ───────────────────────────────────────────
// Constructed only when credentials exist, so a deployment without billing
// still boots and returns a clear 503 instead of throwing on the first request.
const razorpay = env.razorpayKeyId && env.razorpayKeySecret
  ? new Razorpay({ key_id: env.razorpayKeyId, key_secret: env.razorpayKeySecret })
  : null;

// ── Stripe (legacy) ──────────────────────────────────────────────────────
// Left in place so any existing Stripe subscription keeps working; new
// upgrades go through Razorpay.
const stripe = new Stripe(env.stripeSecretKey || 'sk_test_placeholder');
const STRIPE_PRICES = { growth: env.stripePriceGrowth, scale: env.stripePriceScale };

const orderLimiter = rateLimit({
  name: 'billing-order', max: 12, windowSeconds: 15 * 60,
  keyFn: (req) => req.user?.email || 'anon',
});
const planChangeLimiter = rateLimit({
  name: 'billing-plan', max: 10, windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || 'anon',
});

/**
 * Razorpay's SDK rejects with `{ statusCode, error: { description } }` rather
 * than an Error, so an unwrapped failure reached the central handler as a bare
 * 500 "Internal server error" — which tells the recruiter nothing and the
 * operator less. Bad credentials in particular are worth naming: the
 * integration is fine, the keys are not.
 */
async function razorpayCall(label, fn) {
  try {
    return await fn();
  } catch (err) {
    const status = err?.statusCode;
    const description = err?.error?.description || err?.message || 'unknown error';
    console.error(`[billing] razorpay ${label} failed (${status || 'no status'}): ${description}`);

    if (status === 401) {
      throw new HttpError(503,
        'The payment gateway rejected our credentials, so checkout is unavailable. ' +
        'Check RAZORPAY_API_KEY and RAZORPAY_API_SECRET on the API — the secret must be the one issued with that key id.',
        { code: 'BILLING_CREDENTIALS_REJECTED' });
    }
    if (status === 400) {
      throw new HttpError(400, `The payment gateway rejected the request: ${description}`, { code: 'BILLING_BAD_REQUEST' });
    }
    throw new HttpError(502, 'The payment gateway is not responding. Try again in a moment.', { code: 'BILLING_UPSTREAM_ERROR' });
  }
}

function razorpayUnavailable(res) {
  return res.status(503).json({
    error: 'Payments are not configured on this deployment. Contact support.',
    code: 'BILLING_UNAVAILABLE',
  });
}

/** Constant-time HMAC-SHA256 comparison, used by both verification paths. */
function signatureMatches(payload, signature, secret) {
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function rupees(paise) {
  return paise === 0 ? 'Free' : `₹${(paise / 100).toLocaleString('en-IN')}`;
}

// ── Public plan catalogue ────────────────────────────────────────────────
// The pricing page reads amounts from here rather than hard-coding them, so a
// price change cannot leave the marketing copy and the actual charge
// disagreeing. The key id is publishable — Checkout needs it in the browser.
router.get('/plans', (req, res) => {
  res.json({
    provider: razorpay ? 'razorpay' : null,
    keyId: env.razorpayKeyId || null,
    currency: PLANS.growth.currency,
    plans: Object.values(PLANS).map(p => ({
      id: p.id,
      name: p.name,
      amount: p.amount,
      amountDisplay: rupees(p.amount),
      currency: p.currency,
      assessmentQuota: p.assessmentQuota === Infinity ? null : p.assessmentQuota,
      candidatesPerMonth: p.candidatesPerMonth === Infinity ? null : p.candidatesPerMonth,
      features: p.features,
    })),
  });
});

// ── Current plan + live usage ────────────────────────────────────────────
router.get('/plan', requireAuth, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  const snapshot = usageSnapshot(user);

  // Which tiers this account may switch to, decided server-side. The pricing
  // page uses it to disable a downgrade that would be refused anyway, instead
  // of offering a button that always errors.
  const allowedChanges = {};
  for (const id of Object.keys(PLANS)) {
    if (id === snapshot.plan) continue;
    allowedChanges[id] = planChangeCheck(user, id);
  }

  res.json({ ...snapshot, planHistory: user.planHistory || [], allowedChanges });
}));

router.get('/usage', requireAuth, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });
  res.json(usageSnapshot(user));
}));

// ── Create a Razorpay order ──────────────────────────────────────────────
router.post('/razorpay/order', requireAuth, orderLimiter, asyncRoute(async (req, res) => {
  if (!razorpay) return razorpayUnavailable(res);

  const plan = requireOneOf(req.body.plan, 'plan', PAID_PLANS);
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  const check = planChangeCheck(user, plan);
  if (!check.allowed) {
    return res.status(409).json({
      error: check.reason,
      code: check.samePlan ? 'ALREADY_ON_PLAN' : 'PLAN_CHANGE_REFUSED',
    });
  }

  const definition = PLANS[plan];
  const receipt = `a4r_${crypto.randomBytes(8).toString('hex')}`;  // Razorpay caps this at 40 chars

  const order = await razorpayCall('orders.create', () => razorpay.orders.create({
    amount: definition.amount,
    currency: definition.currency,
    receipt,
    notes: { recruiterEmail: user.email, plan },
  }));

  // The order id is the only thing the client hands back, so the plan and the
  // amount are recorded here and re-read at verification time. A client
  // claiming "I paid for scale" cannot change what was actually charged.
  await store.saveOrder({
    id: order.id,
    plan,
    amount: definition.amount,
    currency: definition.currency,
    recruiterEmail: user.email,
    receipt,
    status: 'created',
    createdAt: new Date().toISOString(),
  });

  res.status(201).json({
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
    keyId: env.razorpayKeyId,
    plan,
    planName: definition.name,
    // Prefills Checkout so the payer does not retype what we already know.
    customer: { name: user.name, email: user.email },
  });
}));

// ── Verify a completed Razorpay payment ──────────────────────────────────
router.post('/razorpay/verify', requireAuth, orderLimiter, asyncRoute(async (req, res) => {
  if (!razorpay) return razorpayUnavailable(res);

  const {
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
  } = req.body;

  if (!orderId || !paymentId || !signature) {
    throw badRequest('razorpay_order_id, razorpay_payment_id and razorpay_signature are all required.');
  }

  // 1. The signature must be ours. Without this the endpoint would upgrade an
  //    account on nothing more than three strings supplied by the client.
  if (!signatureMatches(`${orderId}|${paymentId}`, signature, env.razorpayKeySecret)) {
    return res.status(400).json({ error: 'Payment signature is not valid.', code: 'BAD_SIGNATURE' });
  }

  // 2. The order must be one we created, for this account.
  const order = await store.getOrder(orderId);
  if (!order) {
    return res.status(404).json({ error: 'That order has expired or does not exist. Start the upgrade again.' });
  }
  if (order.recruiterEmail !== req.user.email) {
    return res.status(403).json({ error: 'That order belongs to a different account.' });
  }

  // 3. Razorpay is the authority on whether money moved, and how much. The
  //    amount is compared against our own order record, so a 1-rupee payment
  //    cannot unlock the top tier.
  const payment = await razorpayCall('payments.fetch', () => razorpay.payments.fetch(paymentId));
  if (payment.order_id !== orderId) {
    return res.status(400).json({ error: 'That payment does not belong to this order.' });
  }
  if (!['captured', 'authorized'].includes(payment.status)) {
    return res.status(402).json({
      error: `Payment is ${payment.status}, not complete.`,
      code: 'PAYMENT_INCOMPLETE',
    });
  }
  if (Number(payment.amount) < Number(order.amount)) {
    return res.status(400).json({ error: 'Payment amount does not match the order.', code: 'AMOUNT_MISMATCH' });
  }

  // 4. One upgrade per payment, even if verify is retried or the webhook lands
  //    at the same moment.
  const claimed = await store.claimPaymentOnce(paymentId);
  if (!claimed) {
    const current = await store.getUser(req.user.email);
    return res.json({ ok: true, alreadyApplied: true, plan: planOf(current).id, ...usageSnapshot(current) });
  }

  const updated = await store.applyPlanChange(req.user.email, {
    plan: order.plan,
    provider: 'razorpay',
    reference: paymentId,
    amount: order.amount,
    currency: order.currency,
  });

  await store.saveOrder({ ...order, status: 'paid', paymentId, paidAt: new Date().toISOString() });

  res.json({ ok: true, plan: order.plan, ...usageSnapshot(updated) });
}));

// ── Razorpay webhook ─────────────────────────────────────────────────────
// A browser that closes before /verify runs would otherwise leave a paid
// account on the free plan. Mounted with a raw body parser in app.js so the
// signature can be checked over the exact bytes Razorpay signed.
router.post('/razorpay/webhook', asyncRoute(async (req, res) => {
  if (!env.razorpayWebhookSecret) {
    return res.status(503).json({ error: 'Webhooks are not configured.' });
  }

  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body);
  if (!signatureMatches(raw, req.headers['x-razorpay-signature'], env.razorpayWebhookSecret)) {
    return res.status(400).json({ error: 'Invalid webhook signature.' });
  }

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return res.status(400).json({ error: 'Webhook body is not valid JSON.' });
  }

  const payment = event?.payload?.payment?.entity;

  if ((event.event === 'payment.captured' || event.event === 'order.paid') && payment) {
    const order = await store.getOrder(payment.order_id);
    const email = order?.recruiterEmail || payment.notes?.recruiterEmail;
    const plan = order?.plan || payment.notes?.plan;
    const expected = Number(order?.amount ?? (isPlanId(plan) ? PLANS[plan].amount : Infinity));

    if (email && isPlanId(plan) && Number(payment.amount) >= expected) {
      // The same single-use claim as the verify path, so whichever arrives
      // first applies the upgrade and the other becomes a no-op.
      if (await store.claimPaymentOnce(payment.id)) {
        await store.applyPlanChange(email, {
          plan,
          provider: 'razorpay',
          reference: payment.id,
          amount: payment.amount,
          currency: payment.currency,
        });
        if (order) {
          await store.saveOrder({ ...order, status: 'paid', paymentId: payment.id, paidAt: new Date().toISOString() });
        }
        console.log(`[billing] ${email} upgraded to ${plan} via webhook (${payment.id})`);
      }
    }
  }

  if (event.event === 'subscription.cancelled' || event.event === 'subscription.halted') {
    const sub = event?.payload?.subscription?.entity;
    const user = await store.getUserByRazorpayId(sub?.id || sub?.customer_id);
    if (user) {
      await store.applyPlanChange(user.email, {
        plan: 'free', provider: 'razorpay', reference: sub?.id || null,
      });
    }
  }

  res.json({ received: true });
}));

// ── Explicit plan change (downgrade / return to free) ────────────────────
// The rule that makes this more than a field write: the free tier's three
// assessments are a lifetime allowance, so an account that has already spent
// all three has nothing to come back to and the move is refused.
router.post('/plan/change', requireAuth, planChangeLimiter, asyncRoute(async (req, res) => {
  const target = requireOneOf(req.body.plan, 'plan', Object.keys(PLANS));

  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  const check = planChangeCheck(user, target);
  if (!check.allowed) {
    return res.status(409).json({
      error: check.reason,
      code: check.samePlan ? 'ALREADY_ON_PLAN' : 'PLAN_CHANGE_REFUSED',
      ...usageSnapshot(user),
    });
  }

  // Moving up a tier has to be paid for; only downgrades happen here.
  if (target !== 'free') {
    return res.status(402).json({
      error: `Upgrading to ${PLANS[target].name} requires payment. Start a Razorpay order instead.`,
      code: 'PAYMENT_REQUIRED',
      orderEndpoint: '/api/billing/razorpay/order',
    });
  }

  const updated = await store.applyPlanChange(req.user.email, {
    plan: 'free',
    provider: null,
    reference: 'self-service-downgrade',
  });

  const remaining = check.remaining ?? 0;
  res.json({
    ok: true,
    plan: 'free',
    message: remaining
      ? `You are back on the free plan with ${remaining} assessment${remaining === 1 ? '' : 's'} remaining.`
      : 'You are back on the free plan.',
    ...usageSnapshot(updated),
  });
}));

// ── Legacy Stripe checkout ───────────────────────────────────────────────
// Behaviour unchanged, kept so anything already pointing at it keeps working.
router.post('/checkout', requireAuth, asyncRoute(async (req, res) => {
  const { plan } = req.body;
  if (!STRIPE_PRICES[plan]) return res.status(400).json({ error: 'Invalid plan. Choose growth or scale.' });
  if (!env.stripeSecretKey) {
    return res.status(503).json({ error: 'Stripe is not configured on this deployment. Use the Razorpay flow.' });
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: STRIPE_PRICES[plan], quantity: 1 }],
      customer_email: req.user.email,
      metadata: { recruiterId: req.user.email, plan },
      success_url: `${primaryFrontendUrl}/recruiter?upgraded=1`,
      cancel_url: `${primaryFrontendUrl}/pricing`,
    });
    res.json({ url: session.url });
  } catch (err) {
    console.error('Stripe checkout error:', err);
    res.status(500).json({ error: 'Failed to create checkout session' });
  }
}));

router.post('/webhook', asyncRoute(async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, env.stripeWebhookSecret);
  } catch (err) {
    return res.status(400).send(`Webhook error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const { recruiterId, plan } = event.data.object.metadata;
    if (recruiterId && isPlanId(plan)) {
      await store.applyPlanChange(recruiterId, {
        plan, provider: 'stripe', reference: event.data.object.id,
      });
      await store.updateUser(recruiterId, (u) => { u.stripeCustomerId = event.data.object.customer; });
    }
  }

  if (event.type === 'customer.subscription.deleted') {
    const user = await store.getUserByStripeId(event.data.object.customer);
    if (user) {
      await store.applyPlanChange(user.email, {
        plan: 'free', provider: 'stripe', reference: event.data.object.id,
      });
    }
  }

  res.json({ received: true });
}));

export default router;
