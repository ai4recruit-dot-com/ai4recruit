import { Router } from 'express';
import Stripe from 'stripe';
import { store } from '../store.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder');

const PRICES = {
  growth: process.env.STRIPE_PRICE_GROWTH,   // $49/mo — set in env
  scale:  process.env.STRIPE_PRICE_SCALE,    // $149/mo — set in env
};

// Create Stripe Checkout session → redirects to Stripe-hosted payment page
router.post('/checkout', requireAuth, async (req, res) => {
  const { plan } = req.body;
  if (!PRICES[plan]) return res.status(400).json({ error: 'Invalid plan. Choose growth or scale.' });

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: PRICES[plan], quantity: 1 }],
      customer_email: req.user.email,
      metadata: { recruiterId: req.user.email, plan },
      success_url: `${process.env.FRONTEND_URL}/recruiter?upgraded=1`,
      cancel_url:  `${process.env.FRONTEND_URL}/pricing`,
    });

    res.json({ url: session.url });
  } catch (err) {
    console.error('Stripe checkout error:', err);
    res.status(500).json({ error: 'Failed to create checkout session' });
  }
});

// Stripe webhook — called by Stripe when payment succeeds/fails
router.post('/webhook', async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const { recruiterId, plan } = event.data.object.metadata;
    if (recruiterId && plan) {
      const user = await store.getUser(recruiterId);
      if (user) {
        user.plan = plan;
        user.planActivatedAt = new Date().toISOString();
        user.stripeCustomerId = event.data.object.customer;
        await store.saveUser(user);
      }
    }
  }

  if (event.type === 'customer.subscription.deleted') {
    // Downgrade to free if subscription is cancelled
    const customerId = event.data.object.customer;
    const users = await store.getUserByStripeId(customerId);
    if (users) {
      users.plan = 'free';
      await store.saveUser(users);
    }
  }

  res.json({ received: true });
});

// Get current plan for logged-in recruiter
router.get('/plan', requireAuth, async (req, res) => {
  try {
    const user = await store.getUser(req.user.email);
    res.json({ plan: user?.plan || 'free', planActivatedAt: user?.planActivatedAt || null });
  } catch {
    res.status(500).json({ error: 'Failed to fetch plan' });
  }
});

export default router;
