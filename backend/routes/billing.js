import crypto from 'crypto';
import { Router } from 'express';
import Stripe from 'stripe';
import Razorpay from 'razorpay';
import { store, redis } from '../data/store.js';
import { requireAuth } from '../middleware/auth.js';
import { usageSnapshot } from '../middleware/plan.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { asyncRoute, badRequest, requireOneOf, HttpError } from '../shared/validate.js';
import {
  PLANS, PAID_PLANS, planOf, planChangeCheck, isPlanId,
  FEATURE_CATALOGUE, allFeatures,
} from '../domain/billing/plans.js';
import { env, primaryFrontendUrl } from '../config/env.js';
import { sendEmail, emailShell } from '../services/mailer.js';
import { buildInvoice, invoiceEmailHtml } from '../domain/billing/invoice.js';
import { renderInvoicePdfBuffer, streamInvoicePdf } from '../pdf/invoicePdf.js';
import { notifyAdminOfPayment } from '../email/adminNotify.js';
import {
  cycleEndFrom, subscriptionSnapshot, subscriptionState, autopayLive,
} from '../domain/billing/billingCycle.js';
import { autopayCancelledEmail, autopayFailedEmail } from '../email/autopayEmail.js';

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
 * 500 "Internal server error" - which tells the recruiter nothing and the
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
        'Check RAZORPAY_API_KEY and RAZORPAY_API_SECRET on the API - the secret must be the one issued with that key id.',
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

/**
 * The invoice as the account owner sees it. The stored record also carries the
 * owning email, which is meaningful only to the ledger, so it is dropped here.
 */
function publicInvoice(invoice) {
  const { recruiterEmail, ...rest } = invoice;
  return { ...rest, amountDisplay: rupees(invoice.amount) };
}

/**
 * Everything that happens after money has definitely moved.
 *
 * The plan change itself is left where it was - this runs alongside it and adds
 * the two things a payment used to leave undone: it starts the clock on the
 * paid period (so the subscription can actually expire), and it produces the
 * invoice, emails it with the PDF attached, and files it in the ledger the
 * admin panel reads.
 *
 * Shared by the browser's verify call and the gateway webhook, because whichever
 * arrives first is the one that has to send the invoice - and the single-use
 * payment claim upstream guarantees only one of them gets here per payment.
 */
async function finalisePayment({
  email, plan, amount, currency, paymentId, orderId, provider = 'razorpay', periodEnd = null,
}) {
  const paidAt = new Date();
  // An autopay charge carries Razorpay's own period end, so our clock and the
  // date of the next debit stay the same date. A one-time payment buys one
  // cycle from today.
  const expiresAt = periodEnd && new Date(periodEnd) > paidAt
    ? new Date(periodEnd).toISOString()
    : cycleEndFrom(paidAt);

  // Read after the plan change so the invoice records the plan actually held.
  const user = await store.getUser(email);
  if (!user) {
    console.error(`[billing] cannot invoice ${email} - account not found`);
    return null;
  }

  const invoice = buildInvoice({
    user,
    plan,
    amount,
    currency,
    provider,
    paymentId,
    orderId,
    periodStart: paidAt,
    periodEnd: expiresAt,
  });

  // The record and the clock are written before the email: a failed send must
  // leave a downloadable invoice behind, not lose it.
  try {
    await store.saveInvoice(email, invoice);
    await store.startBillingPeriod(email, {
      plan, expiresAt, invoiceId: invoice.id, paymentId, amount, currency, provider,
    });
  } catch (err) {
    console.error(`[billing] could not record invoice for ${email}:`, err.message);
    return null;
  }

  // A PDF that will not render must not cost the customer their email, so the
  // attachment is optional and the HTML invoice carries the same detail.
  let attachments;
  try {
    const pdf = await renderInvoicePdfBuffer(invoice);
    attachments = [{ filename: `invoice-${invoice.id}.pdf`, content: pdf.toString('base64') }];
  } catch (err) {
    console.error(`[billing] invoice PDF for ${invoice.id} failed to render:`, err.message);
  }

  sendEmail({
    to: email,
    subject: `Invoice ${invoice.id} - ${invoice.line.planName} plan`,
    html: emailShell(invoiceEmailHtml(invoice, {
      billingUrl: `${primaryFrontendUrl}/recruiter/billing`,
      hasAttachment: !!attachments,
    })),
    attachments,
  }).then((result) => {
    if (result.sent) console.log(`[billing] invoice ${invoice.id} emailed to ${email}`);
    else console.error(`[billing] invoice email to ${email} NOT SENT: ${result.reason}`);

    // Stamped on the record so the failure is visible somewhere a person
    // looks. Best-effort: if this write fails the invoice itself is still
    // intact and downloadable, which is the part that matters.
    return store.updateInvoice(email, invoice.id, (stored) => {
      stored.delivery = {
        emailed: !!result.sent,
        to: email,
        at: new Date().toISOString(),
        withAttachment: !!attachments,
        providerId: result.id || null,
        error: result.sent ? null : (result.reason || 'unknown'),
      };
    }).catch(err => console.error(`[billing] could not record delivery for ${invoice.id}:`, err.message));
  }).catch(err => console.error('[billing] invoice email failed:', err.message));

  // Tell an operator. Deliberately after the invoice is written and the
  // customer's email is on its way: this is a notification, not a step the
  // payment depends on, so it must never be able to fail the payment.
  //
  // Read fresh, so the account status in the alert is the status the operator
  // will actually see when they open the panel a second later.
  store.getUser(email)
    .then((current) => {
      if (!current) return null;
      // A renewal and an upgrade need different wording. applyPlanChange
      // records from/to on every change, so the last entry says which this was
      // without the two call sites having to pass a flag down.
      const last = current.planHistory?.[current.planHistory.length - 1];
      const renewal = !!last && last.from === last.to;
      return notifyAdminOfPayment({ user: current, invoice, plan, renewal });
    })
    .catch(err => console.error('[billing] admin payment alert failed:', err.message));

  console.log(`[billing] invoice ${invoice.id} issued to ${email} (${plan}, ${amount} ${currency})`);
  return invoice;
}

// ── Public plan catalogue ────────────────────────────────────────────────
// The pricing page reads amounts from here rather than hard-coding them, so a
// price change cannot leave the marketing copy and the actual charge
// disagreeing. The key id is publishable - Checkout needs it in the browser.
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
      // Starter is a trial, and the pricing page has to say so rather than
      // quoting it a monthly figure it never actually gets. Null on the paid
      // plans, which have no trial and count by the month.
      trialDays: p.trialDays ?? null,
      candidatesPerDay: p.candidatesPerDay ?? null,
      features: p.features,
    })),
    // What each feature is called. Sent alongside the plans so the pricing
    // page and every upgrade prompt can be built from this response rather
    // than from a second copy of the same facts written in JSX - which is how
    // a feature ends up switched on in the API and still absent from the
    // pricing table.
    featureLabels: Object.fromEntries(
      allFeatures().map(id => [id, FEATURE_CATALOGUE[id].label]),
    ),
    featureOrder: allFeatures(),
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

  res.json({
    ...snapshot,
    planHistory: user.planHistory || [],
    allowedChanges,
    // When this plan runs out, how long the grace window is, and whether the
    // account is still switched on. The dashboard shows a renewal banner from
    // this rather than inferring a due date it cannot know.
    subscription: subscriptionSnapshot(user),
    lastInvoiceId: user.lastInvoiceId || null,
  });
}));

// ── Invoices for the signed-in account ───────────────────────────────────
// Written on every captured payment by finalisePayment(), so this reads the
// same ledger the admin panel and the emailed PDF come from.

router.get('/invoices', requireAuth, asyncRoute(async (req, res) => {
  const invoices = await store.getInvoicesFor(req.user.email);
  res.json({
    data: invoices.map(publicInvoice),
    total: invoices.length,
    totalPaidPaise: invoices
      .filter(i => i.status === 'paid')
      .reduce((sum, i) => sum + (Number(i.amount) || 0), 0),
  });
}));

router.get('/invoices/:id', requireAuth, asyncRoute(async (req, res) => {
  const invoice = await store.getInvoice(String(req.params.id || '').trim().toUpperCase());
  // Same 404 whether it does not exist or belongs to someone else - an invoice
  // number should not confirm another customer's payment.
  if (!invoice || invoice.recruiterEmail !== req.user.email) {
    return res.status(404).json({ error: 'No invoice with that number on this account.' });
  }
  res.json({ invoice: publicInvoice(invoice) });
}));

/** The same document that was emailed, re-rendered on demand. */
router.get('/invoices/:id/pdf', requireAuth, asyncRoute(async (req, res) => {
  const invoice = await store.getInvoice(String(req.params.id || '').trim().toUpperCase());
  if (!invoice || invoice.recruiterEmail !== req.user.email) {
    return res.status(404).json({ error: 'No invoice with that number on this account.' });
  }
  streamInvoicePdf(invoice, res);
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

  const verdict = purchaseCheck(user, plan);
  if (verdict.refusal) return res.status(verdict.refusal.status).json(verdict.refusal.body);
  const { renewing } = verdict;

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
    // True when this order renews the plan the account already holds rather
    // than moving it to a new one. Renewing extends the period; it does not
    // reactivate a deactivated account - that stays an operator action.
    renewal: renewing,
    // Prefills Checkout so the payer does not retype what we already know.
    customer: { name: user.name, email: user.email },
  });
}));

/**
 * May this account buy `plan` right now? Shared by the one-time order and the
 * autopay subscription, so the two doors into a paid plan cannot disagree.
 *
 * Returns `{ renewing }` when it may, or `{ refusal: { status, body } }`.
 */
function purchaseCheck(user, plan) {
  const check = planChangeCheck(user, plan);

  // "You are already on the Growth plan" is the right answer to an upgrade and
  // the wrong one to a renewal. Plans are sold monthly, so the same plan has to
  // be buyable again once its period has ended - otherwise the only account
  // that cannot pay is the one that owes money, and a lapsed customer is stuck
  // behind a 409 with no way to settle it.
  //
  // Only that one case is let through. `expired` is false for a plan still
  // running and false for the free tier, so an ordinary duplicate upgrade is
  // still refused, and a live subscription still cannot be paid for twice.
  const state = subscriptionState(user);
  const renewing = check.samePlan && state.expired;

  if (!check.allowed && !renewing) {
    return {
      refusal: {
        status: 409,
        body: { error: check.reason, code: check.samePlan ? 'ALREADY_ON_PLAN' : 'PLAN_CHANGE_REFUSED' },
      },
    };
  }

  // Swapping one paid plan for another cannot be bought mid-cycle either.
  //
  // Blocking it in /plan/change and leaving it purchasable here would be no
  // block at all - the customer would simply pay and land on the new plan on
  // day 20 with the month's candidate allowance already half spent, which is
  // exactly the state the boundary rule exists to prevent. Both doors have to
  // agree, so this one points at the other.
  //
  // A lapsed plan is not affected: there is no allowance in flight, so paying
  // for a different plan is just a renewal onto it.
  if (check.timing === 'next-cycle' && state.paid && !state.expired) {
    const when = state.expiresAt
      ? new Date(state.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
      : 'the end of your current period';
    return {
      refusal: {
        status: 409,
        body: {
          error: `You are on ${PLANS[planOf(user).id].name} until ${when}. `
            + `A switch to ${PLANS[plan].name} takes effect from your next billing cycle - `
            + 'schedule it and your next payment will be for that plan.',
          code: 'PLAN_CHANGE_NEXT_CYCLE',
          effectiveAt: state.expiresAt || null,
          scheduleEndpoint: '/api/billing/plan/change',
        },
      },
    };
  }

  return { renewing };
}

// ── Razorpay autopay (Subscriptions) ─────────────────────────────────────
//
// How it runs:
//   1. The customer picks a plan; we create a Razorpay Subscription on a
//      monthly Razorpay Plan and open Checkout with its id. Approving the
//      mandate (card / UPI AutoPay / e-NACH) also takes the first month.
//   2. Razorpay debits the same amount every month by itself and tells us with
//      `subscription.charged` - each one extends the paid period to
//      Razorpay's `current_end` and issues an invoice, like any payment.
//   3. Cancelling (here, or from the customer's bank / UPI app) stops future
//      debits only. The plan keeps working until the end of the period
//      already paid for; then the normal sweep makes the account read-only and
//      emails the customer.
//   4. If every retry of a debit fails Razorpay sends `subscription.halted`:
//      the same thing happens, with an email asking them to pay by hand.

/** Razorpay Plan ids are created on first use and cached per price. */
async function razorpayPlanId(plan) {
  const def = PLANS[plan];
  const cacheKey = `rzp:plan:${plan}:${def.amount}:${def.currency}`;
  const cached = await redis.get(cacheKey);
  if (cached) return String(cached);

  const created = await razorpayCall('plans.create', () => razorpay.plans.create({
    period: 'monthly',
    interval: 1,
    item: {
      name: `AI4RECRUIT ${def.name}`,
      amount: def.amount,
      currency: def.currency,
      description: `${def.name} plan - billed monthly`,
    },
    notes: { plan },
  }));
  await redis.set(cacheKey, created.id);
  // The reverse lookup: a renewal names only the Razorpay plan it charged.
  await redis.set(`rzp:planid:${created.id}`, plan);
  return created.id;
}

async function planForRazorpayPlanId(id) {
  if (!id) return null;
  const plan = await redis.get(`rzp:planid:${id}`);
  return isPlanId(plan) ? plan : null;
}

const subscriptionKey = (id) => `rzpsub:${id}`;

/**
 * Applies one successful autopay debit: plan, paid period, invoice, and the
 * autopay record on the account. Called by the browser's verify (first month)
 * and by the `subscription.charged` webhook (every month); the single-use
 * payment claim means whichever arrives second does nothing.
 */
async function applySubscriptionCharge({ email, plan, payment, sub }) {
  if (!(await store.claimPaymentOnce(payment.id))) return { alreadyApplied: true };

  await store.applyPlanChange(email, {
    plan,
    provider: 'razorpay',
    reference: payment.id,
    amount: payment.amount,
    currency: payment.currency,
  });

  const now = new Date().toISOString();
  await store.updateUser(email, (u) => {
    const same = u.autopay?.subscriptionId === sub.id;
    u.razorpaySubscriptionId = sub.id;
    u.autopay = {
      ...(same ? u.autopay : {}),
      subscriptionId: sub.id,
      plan,
      // A debit that lands after a cancel (Razorpay had already started it)
      // pays for the period, but does not switch autopay back on.
      status: same && ['cancelled', 'completed'].includes(u.autopay.status) ? u.autopay.status : 'active',
      startedAt: same ? (u.autopay.startedAt || now) : now,
      lastChargedAt: now,
      failedAt: null,
    };
  });

  const invoice = await finalisePayment({
    email,
    plan,
    amount: Number(payment.amount) || PLANS[plan].amount,
    currency: payment.currency || PLANS[plan].currency,
    paymentId: payment.id,
    orderId: payment.order_id || null,
    periodEnd: sub.current_end ? new Date(sub.current_end * 1000) : null,
  });
  return { invoice };
}

/**
 * Marks autopay as cancelled and tells the customer how long they still have.
 * Idempotent: our own cancel call is followed by Razorpay's webhook for it,
 * and only the first of the two sends the email.
 */
async function markAutopayCancelled(email, subscriptionId, by) {
  let changed = false;
  const user = await store.updateUser(email, (u) => {
    if (u.autopay?.subscriptionId !== subscriptionId || u.autopay.status === 'cancelled') return;
    u.autopay = { ...u.autopay, status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: by };
    changed = true;
  });

  if (changed && user) {
    const mail = autopayCancelledEmail(user, {
      plan: user.autopay.plan || user.plan,
      accessUntil: subscriptionState(user).expiresAt,
    });
    sendEmail({ to: email, ...mail })
      .then(r => console.log(`[billing] autopay-cancelled email to ${email}: ${r.sent ? 'sent' : `NOT SENT (${r.reason})`}`))
      .catch(err => console.error('[billing] autopay-cancelled email failed:', err.message));
    console.log(`[billing] autopay cancelled for ${email} (${subscriptionId}) by ${by}`);
  }
  return { user, changed };
}

/** Everything Razorpay tells us about a subscription after it is created. */
async function handleSubscriptionEvent(name, sub, payment) {
  const record = await redis.get(subscriptionKey(sub.id));
  const email = String(record?.recruiterEmail || sub.notes?.recruiterEmail || '').toLowerCase();
  if (!email) return;

  const user = await store.getUser(email);
  if (!user) return;
  const plan = (await planForRazorpayPlanId(sub.plan_id)) || record?.plan || sub.notes?.plan;
  const ours = user.autopay?.subscriptionId === sub.id;

  if (name === 'subscription.charged' && payment && isPlanId(plan)) {
    if (Number(payment.amount) < PLANS[plan].amount) {
      console.error(`[billing] autopay charge ${payment.id} for ${email} is below the ${plan} price - ignored`);
      return;
    }
    const result = await applySubscriptionCharge({ email, plan, payment, sub });
    if (!result.alreadyApplied) console.log(`[billing] autopay charged ${email} for ${plan} (${payment.id})`);
    return;
  }

  // Status changes only ever apply to the subscription the account is on, so
  // a late event for an older, replaced subscription cannot touch it.
  if (!ours) return;

  if (name === 'subscription.cancelled') {
    await markAutopayCancelled(email, sub.id, 'razorpay');
  } else if (name === 'subscription.pending') {
    // A debit failed and Razorpay is retrying. The extra autopay days keep the
    // account on meanwhile.
    await store.updateUser(email, (u) => { u.autopay = { ...u.autopay, status: 'pending', failedAt: new Date().toISOString() }; });
  } else if (name === 'subscription.halted') {
    let changed = false;
    const updated = await store.updateUser(email, (u) => {
      if (u.autopay.status === 'halted') return;
      u.autopay = { ...u.autopay, status: 'halted', failedAt: new Date().toISOString() };
      changed = true;
    });
    if (changed) {
      const mail = autopayFailedEmail(updated, {
        plan: updated.autopay.plan || updated.plan,
        accessUntil: subscriptionState(updated).expiresAt,
      });
      sendEmail({ to: email, ...mail })
        .then(r => console.log(`[billing] autopay-failed email to ${email}: ${r.sent ? 'sent' : `NOT SENT (${r.reason})`}`))
        .catch(err => console.error('[billing] autopay-failed email failed:', err.message));
    }
  } else if (name === 'subscription.completed') {
    await store.updateUser(email, (u) => { u.autopay = { ...u.autopay, status: 'completed' }; });
  } else if (name === 'subscription.activated' || name === 'subscription.resumed') {
    await store.updateUser(email, (u) => {
      if (u.autopay.status !== 'cancelled') u.autopay = { ...u.autopay, status: 'active' };
    });
  }
}

// Start autopay. The first month is charged when the customer approves the
// mandate in Checkout.
router.post('/razorpay/subscription', requireAuth, orderLimiter, asyncRoute(async (req, res) => {
  if (!razorpay) return razorpayUnavailable(res);

  const plan = requireOneOf(req.body.plan, 'plan', PAID_PLANS);
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  // Every month after the first is reported ONLY by webhook. Without the
  // secret those events are rejected, so Razorpay would keep debiting the
  // customer while this side never extended their plan - and the sweep would
  // then switch a paying account off. Refuse autopay until it is configured;
  // the page falls back to a one-time payment.
  if (!env.razorpayWebhookSecret) {
    console.warn('[billing] autopay refused: RAZORPAY_WEBHOOK_SECRET is not set');
    return res.status(409).json({
      error: 'Autopay is not available right now, so this payment will be a one-time monthly payment.',
      code: 'AUTOPAY_UNAVAILABLE',
    });
  }

  if (autopayLive(user)) {
    return res.status(409).json({
      error: 'Autopay is already on for this account. Cancel it from Billing before starting a new one.',
      code: 'AUTOPAY_ALREADY_ACTIVE',
    });
  }

  const verdict = purchaseCheck(user, plan);
  if (verdict.refusal) return res.status(verdict.refusal.status).json(verdict.refusal.body);

  const definition = PLANS[plan];
  let sub;
  try {
    const planId = await razorpayPlanId(plan);
    sub = await razorpayCall('subscriptions.create', () => razorpay.subscriptions.create({
      plan_id: planId,
      // Monthly for ten years; the customer stops it whenever they like.
      total_count: 120,
      quantity: 1,
      customer_notify: 1,
      notes: { recruiterEmail: user.email, plan },
    }));
  } catch (err) {
    // A Razorpay account without Subscriptions switched on refuses both calls.
    // The page then falls back to a one-time payment instead of a dead button.
    if (err instanceof HttpError && err.status === 400) {
      throw new HttpError(409,
        'Autopay is not available right now, so this payment will be a one-time monthly payment.',
        { code: 'AUTOPAY_UNAVAILABLE' });
    }
    throw err;
  }

  // Who it belongs to and what it buys, so the verify call and the first
  // webhook can be checked against something the browser cannot edit.
  await redis.set(subscriptionKey(sub.id), {
    id: sub.id,
    plan,
    recruiterEmail: user.email,
    createdAt: new Date().toISOString(),
  }, { ex: 60 * 60 * 24 * 45 });

  res.status(201).json({
    subscriptionId: sub.id,
    keyId: env.razorpayKeyId,
    amount: definition.amount,
    currency: definition.currency,
    plan,
    planName: definition.name,
    renewal: verdict.renewing,
    customer: { name: user.name, email: user.email },
  });
}));

// The browser's half of the first autopay payment.
router.post('/razorpay/subscription/verify', requireAuth, orderLimiter, asyncRoute(async (req, res) => {
  if (!razorpay) return razorpayUnavailable(res);

  const {
    razorpay_payment_id: paymentId,
    razorpay_subscription_id: subscriptionId,
    razorpay_signature: signature,
  } = req.body;
  if (!paymentId || !subscriptionId || !signature) {
    throw badRequest('razorpay_payment_id, razorpay_subscription_id and razorpay_signature are all required.');
  }

  // Razorpay signs payment_id|subscription_id for subscriptions - the reverse
  // order of the one-time flow.
  if (!signatureMatches(`${paymentId}|${subscriptionId}`, signature, env.razorpayKeySecret)) {
    return res.status(400).json({ error: 'Payment signature is not valid.', code: 'BAD_SIGNATURE' });
  }

  const record = await redis.get(subscriptionKey(subscriptionId));
  if (!record) {
    return res.status(404).json({ error: 'That subscription has expired or does not exist. Start again.' });
  }
  if (record.recruiterEmail !== req.user.email) {
    return res.status(403).json({ error: 'That subscription belongs to a different account.' });
  }

  const [payment, sub] = await Promise.all([
    razorpayCall('payments.fetch', () => razorpay.payments.fetch(paymentId)),
    razorpayCall('subscriptions.fetch', () => razorpay.subscriptions.fetch(subscriptionId)),
  ]);
  if (!['captured', 'authorized'].includes(payment.status)) {
    return res.status(402).json({ error: `Payment is ${payment.status}, not complete.`, code: 'PAYMENT_INCOMPLETE' });
  }
  if (Number(payment.amount) < PLANS[record.plan].amount) {
    return res.status(400).json({ error: 'Payment amount does not match the plan.', code: 'AMOUNT_MISMATCH' });
  }

  const result = await applySubscriptionCharge({ email: req.user.email, plan: record.plan, payment, sub });

  const fresh = await store.getUser(req.user.email);
  res.json({
    ok: true,
    alreadyApplied: !!result.alreadyApplied,
    plan: planOf(fresh).id,
    invoice: result.invoice ? { id: result.invoice.id, amount: result.invoice.amount, currency: result.invoice.currency } : null,
    subscription: subscriptionSnapshot(fresh),
    ...usageSnapshot(fresh),
  });
}));

// Stop autopay. Future debits stop at once; the period already paid for runs
// to its end.
router.post('/autopay/cancel', requireAuth, planChangeLimiter, asyncRoute(async (req, res) => {
  if (!razorpay) return razorpayUnavailable(res);

  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  const subscriptionId = user.autopay?.subscriptionId;
  if (!subscriptionId || !autopayLive(user)) {
    return res.status(409).json({ error: 'Autopay is not on for this account.', code: 'NO_AUTOPAY' });
  }

  try {
    await razorpayCall('subscriptions.cancel', () => razorpay.subscriptions.cancel(subscriptionId, false));
  } catch (err) {
    // Already cancelled at Razorpay (from the bank or UPI app) - record it.
    const sub = await razorpay.subscriptions.fetch(subscriptionId).catch(() => null);
    if (!sub || !['cancelled', 'completed', 'expired'].includes(sub.status)) throw err;
  }

  const { user: updated } = await markAutopayCancelled(req.user.email, subscriptionId, 'customer');
  const fresh = updated || await store.getUser(req.user.email);
  const until = subscriptionState(fresh).expiresAt;

  res.json({
    ok: true,
    message: until
      ? `Autopay cancelled. Nothing more will be charged, and your plan stays active until ${
        new Date(until).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.`
      : 'Autopay cancelled. Nothing more will be charged.',
    subscription: subscriptionSnapshot(fresh),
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

  // Starts the paid period and issues the invoice. Awaited so the response can
  // hand the browser its invoice number straight away.
  const invoice = await finalisePayment({
    email: req.user.email,
    plan: order.plan,
    amount: order.amount,
    currency: order.currency,
    paymentId,
    orderId,
  });

  const fresh = await store.getUser(req.user.email);
  res.json({
    ok: true,
    plan: order.plan,
    invoice: invoice ? { id: invoice.id, amount: invoice.amount, currency: invoice.currency } : null,
    subscription: subscriptionSnapshot(fresh || updated),
    ...usageSnapshot(fresh || updated),
  });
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

  // An autopay debit also raises payment.captured, carrying the Razorpay
  // invoice it paid. Those are applied by subscription.charged below, which
  // knows the period they pay for - handling them here as well would race it
  // and record the wrong renewal date.
  if ((event.event === 'payment.captured' || event.event === 'order.paid') && payment && !payment.invoice_id) {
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
        // The webhook is the path that matters most for invoicing: it is the
        // one that fires when the payer closed the tab before /verify ran, so
        // it is the only chance they get to receive their invoice at all.
        await finalisePayment({
          email,
          plan,
          amount: Number(payment.amount) || expected,
          currency: payment.currency || PLANS[plan].currency,
          paymentId: payment.id,
          orderId: payment.order_id || null,
        });
        console.log(`[billing] ${email} upgraded to ${plan} via webhook (${payment.id})`);
      }
    }
  }

  // Autopay. A cancel or a halt no longer drops the plan on the spot: the
  // customer keeps the period they paid for, and the sweep switches the
  // account to read-only when it ends.
  const sub = event?.payload?.subscription?.entity;
  if (sub?.id && String(event.event || '').startsWith('subscription.')) {
    await handleSubscriptionEvent(event.event, sub, payment);
  }

  res.json({ received: true });
}));

// ── Explicit plan change (moving between paid plans) ─────────────────────
// The rule that makes this more than a field write: Starter is a five-day
// trial rather than a tier, so there is no moving back down to it - that is
// refused by planChangeCheck before this route does anything. What is left is
// swapping one paid plan for another, which waits for the period boundary.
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

  // Joining a paid plan is a purchase, not a preference - it goes through
  // Razorpay, and lands the moment the payment does. Every change that reaches
  // this line has a paid target, because planChangeCheck refuses the only
  // other one.
  if (planOf(user).id === 'free') {
    return res.status(402).json({
      error: `Moving to ${PLANS[target].name} requires payment. Start a Razorpay order instead.`,
      code: 'PAYMENT_REQUIRED',
      orderEndpoint: '/api/billing/razorpay/order',
    });
  }

  /*
   * Swapping one paid plan for another waits for the period boundary.
   *
   * Growth and Enterprise both carry a MONTHLY candidate allowance, and there
   * is no honest way to split one mid-cycle. Move Growth→Enterprise on day 20
   * having already sent 45 of 50 invitations and either the customer gets a
   * second full allowance inside the same month, or Enterprise→Growth strands
   * them past a limit nobody warned them about. Waiting for the boundary makes
   * the question disappear, and it is what the pricing page promises:
   * "changes will be reflected in your next billing cycle".
   */
  const state = subscriptionState(user);
  const effectiveAt = state.paid && state.expiresAt && !state.expired
    ? state.expiresAt
    : null;

  if (!effectiveAt) {
    // The paid period has already lapsed, so there is no allowance left in
    // flight and no boundary to wait for. Record the choice; the renewal
    // payment lands them on it.
    const updated = await store.updateUser(req.user.email, (u) => {
      u.pendingPlanChange = {
        plan: target,
        effectiveAt: null,
        requestedAt: new Date().toISOString(),
        reason: 'plan-switch-on-renewal',
      };
    });

    return res.json({
      ok: true,
      plan: planOf(updated).id,
      pendingPlan: target,
      effectiveAt: null,
      scheduled: true,
      message: `Your plan has expired, so your next payment will put you on ${PLANS[target].name}.`,
      ...usageSnapshot(updated),
    });
  }

  // With autopay on, Razorpay is the one that will charge the next period, so
  // it has to be told too - otherwise the old plan's price is debited and the
  // switch lands on an account that paid for something else.
  if (autopayLive(user) && razorpay) {
    try {
      const planId = await razorpayPlanId(target);
      await razorpayCall('subscriptions.update', () => razorpay.subscriptions.update(
        user.autopay.subscriptionId,
        { plan_id: planId, schedule_change_at: 'cycle_end' },
      ));
    } catch (err) {
      console.error(`[billing] autopay plan switch for ${user.email} refused:`, err.message);
      return res.status(409).json({
        error: 'Your autopay cannot be moved to another plan automatically - some bank and UPI mandates are '
          + 'fixed to one amount. Cancel autopay in Billing, and choose the new plan when the current period ends.',
        code: 'AUTOPAY_PLAN_CHANGE_UNSUPPORTED',
      });
    }
  }

  const updated = await store.updateUser(req.user.email, (u) => {
    u.pendingPlanChange = {
      plan: target,
      effectiveAt,
      requestedAt: new Date().toISOString(),
      reason: 'self-service-downgrade',
    };
  });

  const when = new Date(effectiveAt).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric',
  });

  res.json({
    ok: true,
    // The plan is unchanged today; `pendingPlan` is what it becomes.
    plan: planOf(updated).id,
    pendingPlan: target,
    effectiveAt,
    scheduled: true,
    message: `You will move to the ${PLANS[target].name} plan on ${when}. `
      + `Until then nothing changes - you keep the ${PLANS[planOf(updated).id].name} plan you have paid for.`,
    ...usageSnapshot(updated),
  });
}));

// ── Cancel a scheduled downgrade ─────────────────────────────────────────
// "Anytime" has to cut both ways: someone who schedules a downgrade and thinks
// better of it before the period ends should not have to pay to undo it.
router.post('/plan/change/cancel', requireAuth, planChangeLimiter, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  if (!user.pendingPlanChange) {
    return res.status(409).json({
      error: 'There is no scheduled plan change to cancel.',
      code: 'NO_PENDING_CHANGE',
    });
  }

  // Undo the matching change queued on the autopay subscription, if any.
  if (autopayLive(user) && razorpay) {
    await razorpay.subscriptions.cancelScheduledChanges(user.autopay.subscriptionId)
      .catch(err => console.error(
        `[billing] could not cancel the scheduled autopay change for ${user.email}:`,
        err?.error?.description || err.message,
      ));
  }

  const updated = await store.updateUser(req.user.email, (u) => { u.pendingPlanChange = null; });

  res.json({
    ok: true,
    plan: planOf(updated).id,
    message: `Your plan change was cancelled. You stay on the ${PLANS[planOf(updated).id].name} plan.`,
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
