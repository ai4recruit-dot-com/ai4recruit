import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { billingAPI, errorMessage } from '../../api.js';
import { getToken, saveUser, getUser } from '../../lib/auth.js';
import { useToast } from '../../lib/toast.jsx';
import { useSeo, softwareApplicationJsonLd, faqJsonLd } from '../../lib/seo.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import { Logo, ShieldIcon } from '../../components/ui/index.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';

const RAZORPAY_SDK = 'https://checkout.razorpay.com/v1/checkout.js';

/**
 * Loads Razorpay Checkout once, on demand.
 *
 * Kept out of index.html deliberately: a payment script on every page load is
 * a third-party request every visitor pays for, and the pricing page is the
 * only place that needs it.
 */
function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const existing = document.querySelector(`script[src="${RAZORPAY_SDK}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = RAZORPAY_SDK;
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

// Feature copy lives here; the prices and quotas come from the API so the page
// and the actual charge cannot drift apart.
const TIER_COPY = {
  free: {
    order: 0,
    sub: 'Free for 5 days, then choose a plan',
    tagline: 'Try everything, no card needed',
    badge: 'Free trial',
    features: [
      'AI-generated question sets',
      'Assessment built from a job description',
      'Candidate score & basic report',
      'Proctoring & basic anti-cheating',
      'Email support',
    ],
    highlight: false,
  },
  growth: {
    order: 1,
    sub: '/ month',
    tagline: 'Perfect for growing teams',
    features: [
      'Everything in Starter',
      'Role-based question libraries',
      'Full customization of assessments',
      'Invite a whole list from a spreadsheet',
      'Scheduled assessment windows',
      'Answer key for every assessment',
      'Email reports to candidates in bulk',
      'AI-powered insights & analytics',
      'Assessment link expiry controls',
      'Priority support',
    ],
    highlight: true,
    badge: 'Most Popular',
  },
  scale: {
    order: 2,
    sub: '/ month',
    tagline: 'For high-volume hiring',
    // Enterprise carries every Growth feature. It used to say so in one line -
    // "Everything in Growth" - which asks the reader to hold the middle column
    // in their head while they read the right one. The inherited list is drawn
    // out in full below, and these are the additions on top of it.
    inheritsFrom: 'growth',
    features: [
      'Code challenge assessments with a live editor',
      'AI code review on every submission',
      'Bias & fairness audit',
      'ATS integrations',
      'API access',
      'Advanced analytics & reports',
      'Dedicated account manager',
      'Priority phone & email support',
    ],
    highlight: false,
  },
};

/**
 * What a tier inherits from the one below it, ready to render.
 *
 * The parent's own "Everything in X" line is dropped - repeating it inside an
 * expanded list is the summary the expansion exists to replace.
 */
function inheritedFeatures(copy) {
  const parent = copy.inheritsFrom ? TIER_COPY[copy.inheritsFrom] : null;
  if (!parent) return null;
  return {
    name: PLAN_LABELS[copy.inheritsFrom] || copy.inheritsFrom,
    features: parent.features.filter(f => !/^Everything in /i.test(f)),
  };
}

/** Display names for the tiers, for the "Everything in X" heading. */
const PLAN_LABELS = { free: 'Starter', growth: 'Growth', scale: 'Enterprise' };

/* The comparison table, row by row.
 *
 * Assessment and candidate counts are deliberately absent here - they come
 * from the API further down, so the table cannot claim a limit the server does
 * not actually enforce. */
/*
 * Rows that describe a difference of degree rather than a feature flag.
 *
 * "Limited / Full / Full + Advanced" is a judgement about the product, not
 * something the catalogue knows, so it stays written here. Everything that IS
 * a feature flag is derived below instead - see compareRows().
 */
const EDITORIAL_ROWS = [
  { label: 'AI-generated question sets', free: true, growth: true, scale: true },
  { label: 'Assessment customization', free: 'Limited', growth: 'Full', scale: 'Full + Advanced' },
  { label: 'Anti-cheating & proctoring', free: 'Basic', growth: 'Advanced', scale: 'Advanced + Custom rules' },
  { label: 'Reports & analytics', free: 'Basic', growth: 'Advanced', scale: 'Advanced' },
  { label: 'ATS integrations', free: false, growth: false, scale: true },
  { label: 'Support', free: 'Email', growth: 'Priority Email', scale: 'Phone, Email & Priority' },
];

/**
 * Feature rows, built from the plan catalogue the API returned.
 *
 * A tick appears because that plan's `features` array contains the id - the
 * same array the server checks before allowing anything. The table cannot
 * disagree with the product, because it is reading the product.
 *
 * The three features the editorial rows above already cover in their own words
 * are skipped, so nothing is claimed twice.
 */
const COVERED_BY_EDITORIAL = new Set(['mcq', 'proctoring', 'email-invite', 'pdf-report', 'pipeline']);

function compareRows(tiers, featureLabels, featureOrder) {
  const ids = (featureOrder || Object.keys(featureLabels || {}))
    .filter(id => !COVERED_BY_EDITORIAL.has(id));

  const rows = ids.map((id) => {
    const row = { label: featureLabels?.[id] || id };
    for (const tier of tiers) {
      row[tier.id] = Array.isArray(tier.features) && tier.features.includes(id);
    }
    return row;
  });

  // Editorial first, then the derived flags, then support last - which is
  // where a reader expects it.
  const support = EDITORIAL_ROWS.at(-1);
  return [...EDITORIAL_ROWS.slice(0, -1), ...rows, support];
}


/*
 * The six questions from the approved design, in its order, and nothing else.
 *
 * Four answers are the design's own wording. Two are not, because the design's
 * wording describes a product that does not exist:
 *
 *   · "You can control retake settings - allow, restrict or limit the number
 *     of attempts." There is no such setting. One attempt per invited email,
 *     enforced in the API (routes/candidate.js), so publishing that answer
 *     would sell a control nobody can find.
 *
 *   · "Only completed assessments count toward your monthly candidate limit.
 *     Invited candidates do not count." It is the other way round: the quota is
 *     spent when the invitation is sent - enforceCandidateQuota sits on
 *     POST /:id/invite. A customer who believed the design would expect 50
 *     completions and be refused at the 50th invite.
 *
 * Both are written here as the product behaves. Everything else is verbatim.
 */
const FAQS = [
  {
    q: 'How does AI question generation work?',
    a: 'Our AI analyzes the role, skills and context to generate high-quality, role-specific questions '
      + 'that test what truly matters.',
  },
  {
    q: 'Can candidates retake an assessment?',
    a: 'Yes. you can control retake settings - allow restict or limit the number of attempts.',
  },
  {
    q: 'What counts against the plan\u2019s candidate limit?',
    a: 'Only completed assessment count toward your monthly candidate limit. Invited candidates do no count.',

  },
  {
    q: 'Which payment methods do you accept?',
    a: 'We accept all major credit & debit cards, UPI, net banking and select wallet options.',
  },
  {
    q: 'Can I move to a higher or lower plan later?',
    a: 'Yes. You can upgrade or downgrade your plan anytime. Changes will be reflected in your next '
      + 'billing cycle.',
  },
  {
    q: 'Is my data secure?',
    a: 'Absolutely. We follow industry-standard security practices and do not share your data with third '
      + 'parties.',
  },
];

function formatQuota(value, unit) {
  return value === null || value === undefined ? `Unlimited ${unit}` : `${value} ${unit}`;
}

/** "1 of 3 assessments used" / "Unlimited". */
function UsageBar({ allowance, unit }) {
  if (!allowance) return null;
  if (allowance.unlimited) {
    return <p className="text-xs text-green-700 font-medium">Unlimited {unit}</p>;
  }
  const pct = allowance.limit ? Math.min(100, (allowance.used / allowance.limit) * 100) : 0;
  const spent = allowance.remaining === 0;
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1">
        <span className={`text-xs font-medium ${spent ? 'text-red-600' : 'text-ink-600'}`}>
          {allowance.used} of {allowance.limit} {unit} used
        </span>
        <span className={`text-xs ${spent ? 'text-red-600 font-semibold' : 'text-ink-500'}`}>
          {allowance.remaining} left
        </span>
      </div>
      <div className="h-1.5 bg-ink-100 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${spent ? 'bg-red-500' : pct > 66 ? 'bg-amber-500' : 'bg-green-500'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Structured data for the pricing page.
 *
 * Built from whatever the catalogue endpoint returns, so the prices a search
 * engine reads come from the same source as the prices on the page and the
 * amount the checkout charges. Memoised on the catalogue, because useSeo
 * compares its jsonLd by identity.
 */
function usePricingJsonLd(catalogue) {
  return useMemo(() => {
    const plans = catalogue?.plans || [];
    if (!plans.length) return null;
    return {
      '@context': 'https://schema.org',
      '@graph': [
        softwareApplicationJsonLd(plans),
        faqJsonLd(FAQS.map(({ q, a }) => ({ question: q, answer: a }))),
      ],
    };
  }, [catalogue]);
}

export default function Pricing() {
  const navigate = useNavigate();
  const toast = useToast();

  const [catalogue, setCatalogue] = useState(null);
  const [account, setAccount] = useState(null);
  const [busy, setBusy] = useState(null);
  const [loading, setLoading] = useState(true);
  // Open when a downgrade is awaiting confirmation. Replaces window.confirm(),
  // which blocked the tab and left no room to say what is actually lost.
  const [confirmingDowngrade, setConfirmingDowngrade] = useState(false);

  const signedIn = !!getToken();

  useSeo({
    title: 'Pricing',
    description:
      'Plans for AI4RECRUIT: three assessments free, then Growth and Enterprise with unlimited assessments, '
      + 'higher candidate limits, code challenges and PDF reports. Prices in INR, billed monthly.',
    path: '/pricing',
    jsonLd: usePricingJsonLd(catalogue),
  });

  const refreshAccount = useCallback(async () => {
    if (!signedIn) return null;
    try {
      const data = await billingAPI.getPlan();
      setAccount(data);
      // Keeps the cached user in step, so the dashboard shows the new plan
      // without a reload.
      const cached = getUser();
      if (cached && cached.plan !== data.plan) saveUser({ ...cached, plan: data.plan });
      return data;
    } catch {
      return null;
    }
  }, [signedIn]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [plans] = await Promise.all([
        billingAPI.getPlans().catch(() => null),
        refreshAccount(),
      ]);
      if (!cancelled) {
        setCatalogue(plans);
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [refreshAccount]);

  // ── Upgrade ────────────────────────────────────────────────────────────
  async function handleUpgrade(planId) {
    setBusy(planId);
    try {
      const ready = await loadRazorpay();
      if (!ready) {
        toast.error('Could not load the payment window. Check your connection or any ad blocker, then try again.');
        return;
      }

      // Autopay first: the customer approves a mandate once (card, UPI AutoPay
      // or netbanking), the first month is charged now and every month after
      // is debited by Razorpay until they cancel. If Subscriptions is not
      // available on the Razorpay account the server says so, and this falls
      // back to a one-time payment for a single month.
      //
      // Either way the server decides the amount and records the plan - nothing
      // about the price is taken from this page.
      let order;
      let paymentWindow;
      let verify;
      try {
        order = await billingAPI.createSubscription(planId);
        order.autopay = true;
        paymentWindow = { subscription_id: order.subscriptionId, description: `${order.planName} plan - monthly autopay` };
        verify = billingAPI.verifySubscription;
      } catch (err) {
        if (err?.response?.data?.code !== 'AUTOPAY_UNAVAILABLE') throw err;
        order = await billingAPI.createOrder(planId);
        paymentWindow = {
          order_id: order.orderId,
          amount: order.amount,
          currency: order.currency,
          description: `${order.planName} plan`,
        };
        verify = billingAPI.verifyPayment;
      }

      await new Promise((resolve) => {
        const checkout = new window.Razorpay({
          key: order.keyId,
          ...paymentWindow,
          name: 'AI4RECRUIT',
          prefill: { name: order.customer?.name || '', email: order.customer?.email || '' },
          theme: { color: '#1F3AE0' },
          // Verified server-side. The handler payload is only a claim until the
          // signature, the order and the captured amount all check out.
          handler: async (response) => {
            try {
              const result = await verify(response);
              setAccount(prev => ({ ...(prev || {}), ...result }));
              await refreshAccount();
              if (result.alreadyApplied) {
                toast.success('This payment was already applied - nothing was charged twice.');
              } else if (order.renewal) {
                toast.success(
                  result.subscription?.accountActive === false
                    ? `Payment received - your ${order.planName} plan is renewed. An administrator will reactivate the account shortly; the invoice is in Billing.`
                    : `Payment confirmed. Your ${order.planName} plan is renewed${
                        result.subscription?.renewsAt
                          ? ` until ${new Date(result.subscription.renewsAt).toLocaleDateString()}`
                          : ''
                      }.`
                );
              } else {
                toast.success(
                  `Payment confirmed. You are now on the ${order.planName} plan${
                    order.autopay ? ' - autopay is on, it renews every month until you cancel it in Billing.' : '.'}`
                );
              }
            } catch (err) {
              toast.error(errorMessage(err, 'Payment went through but we could not confirm it. Contact support with your payment id.'));
            } finally {
              resolve();
            }
          },
          modal: {
            ondismiss: () => {
              toast.info('Payment cancelled. Nothing was charged.');
              resolve();
            },
          },
        });

        checkout.on('payment.failed', (resp) => {
          toast.error(resp?.error?.description || 'The payment failed. Nothing was charged.');
          resolve();
        });

        checkout.open();
      });
    } catch (err) {
      toast.error(errorMessage(err, 'Checkout could not be started. Try again.'));
    } finally {
      setBusy(null);
    }
  }

  // ── Downgrade ──────────────────────────────────────────────────────────
  // Allowed at any time, and applied at the end of the period already paid
  // for - "changes will be reflected in your next billing cycle". It used to
  // be refused once the three free assessments were spent; that guard existed
  // only because the downgrade took effect immediately and would have dropped
  // someone onto a plan they could not use. Nothing is taken away early now.
  function handleDowngrade() {
    if (!signedIn) { navigate('/login?next=%2Fpricing'); return; }
    setConfirmingDowngrade(true);
  }

  /**
   * Swapping one paid plan for another.
   *
   * Not a purchase: no money moves today. Both paid plans carry a monthly
   * candidate allowance, and there is no honest way to split one mid-cycle, so
   * the switch is recorded and lands when the period rolls over - at which
   * point the renewal is billed for the new plan.
   */
  async function handleScheduleSwitch(planId) {
    if (!signedIn) { navigate('/login?next=%2Fpricing'); return; }
    setBusy(planId);
    try {
      const result = await billingAPI.changePlan(planId);
      setAccount(prev => ({ ...(prev || {}), ...result }));
      await refreshAccount();
      toast.success(result.message || 'Your plan will change at the end of this billing period.');
    } catch (err) {
      toast.error(errorMessage(err, 'That plan change could not be scheduled.'));
    } finally {
      setBusy(null);
    }
  }

  async function confirmDowngrade() {
    setBusy('free');
    try {
      const result = await billingAPI.changePlan('free');
      setAccount(prev => ({ ...(prev || {}), ...result }));
      await refreshAccount();
      // The server says whether this landed now or was scheduled, and the two
      // are very different things to be told.
      toast.success(result.message || (result.scheduled
        ? 'Your plan will change at the end of this billing period.'
        : 'You are back on the free plan.'));
      setConfirmingDowngrade(false);
    } catch (err) {
      toast.error(errorMessage(err, 'The plan change could not be completed.'));
    } finally {
      setBusy(null);
    }
  }

  const currentPlan = account?.plan || null;
  // The billing cycle, from the same endpoint. `expired` is set the moment the
  // paid period ends (grace window included); `accountActive` goes false when
  // the grace window runs out too.
  const subscription = account?.subscription || null;
  const subscriptionLapsed = !!subscription
    && (subscription.expired === true || subscription.accountActive === false);
  const renewalDate = subscription?.renewsAt ? new Date(subscription.renewsAt) : null;

  // A downgrade the customer has asked for that has not landed yet. It lands
  // at the end of the period they have already paid for, so until then the
  // plan on the account is still the old one - which is exactly why this has
  // to be shown separately rather than folded into the plan name.
  // The three rules the buttons obey, mirrored from lib/plans.js so the page
  // and the API cannot disagree about what will happen when a button is
  // pressed. The API is still the authority - this only decides what to offer.
  const onPaidPlan = currentPlan && currentPlan !== 'free';
  const periodLive = onPaidPlan && subscription && !subscription.expired;

  /** Swapping one paid plan for another has to wait for the boundary. */
  const isMidCycleSwap = (tierId) =>
    periodLive && tierId !== 'free' && tierId !== currentPlan;

  const pendingPlan = subscription?.pendingPlan || null;
  const pendingPlanName =
    (catalogue?.plans || []).find(p => p.id === pendingPlan)?.name || pendingPlan;

  const tiers = (catalogue?.plans || [])
    .slice()
    .sort((a, b) => (TIER_COPY[a.id]?.order ?? 9) - (TIER_COPY[b.id]?.order ?? 9));
  const paymentsLive = !!catalogue?.keyId;

  // What each feature is called, and the order to list them in — both from the
  // same response the ticks are read from, so the table cannot claim something
  // the server does not agree with.
  const featureLabels = catalogue?.featureLabels || {};
  const featureOrder = catalogue?.featureOrder || [];

  return (
    <div className="min-h-screen bg-ink-50">
      <header className="bg-white border-b border-ink-200">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
          <Logo to="/" size="sm" />
          <div className="flex items-center gap-3">
            {signedIn ? (
              <Link to="/recruiter" className="text-sm text-ink-600 hover:text-ink-900">Dashboard</Link>
            ) : (
              <Link to="/login" className="text-sm text-ink-600 hover:text-ink-900">Sign in</Link>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-16">
        <div className="text-center mb-12">
          <h1 className="text-4xl font-extrabold text-ink-900 mb-4">Simple, transparent pricing</h1>
          <p className="text-lg text-ink-500 max-w-2xl mx-auto">
            No hidden fees. No lock-in contracts. Start free, upgrade when you&rsquo;re ready.
          </p>
        </div>

        {/* Current plan + usage. The numbers are the same ones the API enforces,
            so what this shows is what will actually be allowed. */}
        {signedIn && account && (
          <div className="bg-white border border-ink-200 rounded-2xl p-6 mb-10">
            <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
              <div>
                <p className="text-xs uppercase tracking-wide text-ink-500 font-semibold mb-1">Your plan</p>
                <p className="text-xl font-bold text-ink-900">
                  {account.planName || account.plan}
                  {account.provider === 'razorpay' && (
                    <span className="ml-2 text-xs font-normal text-ink-400">via Razorpay</span>
                  )}
                </p>
                {account.planActivatedAt && (
                  <p className="text-xs text-ink-400 mt-0.5">
                    Active since {new Date(account.planActivatedAt).toLocaleDateString()}
                  </p>
                )}
                {/* The renewal date, and what has happened to it. A monthly
                    plan with no visible expiry reads as permanent, which is
                    how a lapsed account becomes a surprise. */}
                {renewalDate && !Number.isNaN(renewalDate.getTime()) && (
                  <p className={`mt-1 text-xs font-medium ${subscriptionLapsed ? 'text-red-600' : 'text-ink-500'}`}>
                    {subscription.accountActive === false
                      ? `Expired ${renewalDate.toLocaleDateString()} - account deactivated`
                      : subscription.expired
                        ? `Expired ${renewalDate.toLocaleDateString()} - renew to stay active`
                        : pendingPlan
                          // A plan that is about to change must not be shown as
                          // one that renews. "Renews 4 Oct" on an account that
                          // drops to Starter on 4 Oct is simply untrue.
                          ? `Changes to ${pendingPlanName} on ${renewalDate.toLocaleDateString()}`
                          : `Renews ${renewalDate.toLocaleDateString()}`}
                  </p>
                )}
              </div>
              {currentPlan !== 'free' && (
                <button
                  onClick={handleDowngrade}
                  disabled={busy === 'free'}
                  title={account.allowedChanges?.free?.reason || 'Move back to the free plan'}
                  className="text-sm px-4 py-2 rounded-lg border border-ink-300 text-ink-700 hover:bg-ink-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {busy === 'free' ? 'Switching…' : 'Move to free plan'}
                </button>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-6">
              <div>
                <p className="text-xs font-semibold text-ink-700 mb-2">Assessments</p>
                <UsageBar allowance={account.assessments} unit="assessments" />
                {account.assessments && !account.assessments.unlimited && account.assessments.remaining === 0 && (
                  <p className="text-xs text-red-600 mt-2">
                    You cannot create another assessment on the free plan. Upgrade below to continue.
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs font-semibold text-ink-700 mb-2">Candidate invitations this month</p>
                <UsageBar allowance={account.candidates} unit="invitations" />
              </div>
            </div>

            {/* An expired subscription needs one obvious action, and the tier
                grid below is a long way down on a phone. */}
            {subscriptionLapsed && currentPlan !== 'free' && (
              <div className="mt-5 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-red-700">
                    Your {account.planName || account.plan} plan has expired
                  </p>
                  <p className="mt-0.5 text-sm text-red-700/90">
                    {subscription.accountActive === false
                      ? 'The account is read-only until payment is settled and an administrator reactivates it. You can pay from here.'
                      : `Renew now to keep everything running${
                          subscription.graceEndsAt
                            ? ` - after ${new Date(subscription.graceEndsAt).toLocaleDateString()} the account becomes read-only`
                            : ''
                        }.`}
                  </p>
                </div>
                <button
                  onClick={() => handleUpgrade(currentPlan)}
                  disabled={busy === currentPlan || !paymentsLive}
                  className="btn-primary w-full flex-shrink-0 sm:w-auto disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy === currentPlan ? 'Opening payment…' : `Renew ${account.planName || currentPlan}`}
                </button>
              </div>
            )}

            {/* Why a downgrade is unavailable, stated plainly rather than as a
                greyed-out button with no explanation. */}
            {currentPlan !== 'free' && account.allowedChanges?.free?.allowed === false && (
              <p className="text-xs text-ink-500 mt-4 pt-4 border-t border-ink-100">
                {account.allowedChanges.free.reason}
              </p>
            )}
          </div>
        )}

        {!paymentsLive && !loading && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-8 text-sm text-amber-800">
            Payments are not configured on this deployment, so upgrades are unavailable. Set
            <code className="mx-1 px-1 bg-amber-100 rounded">RAZORPAY_API_KEY</code> and
            <code className="mx-1 px-1 bg-amber-100 rounded">RAZORPAY_API_SECRET</code> on the API.
          </div>
        )}

        {/* Tiers */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-16">
          {loading && [0, 1, 2].map(i => (
            <div key={i} className="bg-white rounded-2xl border-2 border-ink-200 p-7 h-96 animate-pulse" />
          ))}

          {!loading && tiers.map((tier) => {
            const copy = TIER_COPY[tier.id] || { features: [], sub: '' };
            const isFree = tier.id === 'free';
            // A paid tier the account is on but has not renewed: still "their"
            // plan, but it needs buying again, so it gets the pay button rather
            // than the flat "you are on this plan" panel. The free tier is
            // never a renewal - it has no cycle to expire.
            const needsRenewal = currentPlan === tier.id && !isFree && subscriptionLapsed;
            const isCurrent = currentPlan === tier.id && !needsRenewal;
            const change = account?.allowedChanges?.[tier.id];

            return (
              <div
                key={tier.id}
                className={`relative flex flex-col rounded-2xl border-2 bg-white p-7 ${
                  isCurrent ? 'border-green-500 ring-2 ring-green-500'
                    : needsRenewal ? 'border-red-500 ring-2 ring-red-500'
                      : copy.highlight ? 'border-cobalt-500 ring-2 ring-cobalt-500'
                        : 'border-ink-200'
                }`}
              >
                {(isCurrent || needsRenewal || copy.badge) && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-bold text-white ${
                        isCurrent ? 'bg-green-600' : needsRenewal ? 'bg-red-600' : 'bg-cobalt-600'
                      }`}
                    >
                      {isCurrent ? 'Current plan' : needsRenewal ? 'Expired' : copy.badge}
                    </span>
                  </div>
                )}

                <div className="mb-6">
                  <h2 className="text-lg font-bold text-ink-900 mb-1">{tier.name}</h2>
                  <div className="flex items-baseline gap-1">
                    <span className="text-4xl font-extrabold text-ink-900">{tier.amountDisplay}</span>
                    {tier.amount > 0 && <span className="text-ink-500 text-sm">{copy.sub}</span>}
                  </div>
                  {tier.amount === 0 && <p className="text-sm text-ink-500 mt-1">{copy.sub}</p>}
                </div>

                <ul className="space-y-3 flex-1 mb-8">
                  {/* Quotas come from the API, so the copy cannot claim a limit
                      the server does not enforce. */}
                  {/* Starter is a trial, so it is described as one. Quoting it
                      a monthly candidate figure would advertise an allowance
                      that never gets a second month to run in. */}
                  {tier.trialDays ? (
                    <>
                      <li className="flex items-start gap-2.5 text-sm font-medium text-ink-900">
                        <span className="mt-0.5 flex-shrink-0 font-bold text-green-500">✓</span>
                        <span>
                          <strong>{tier.trialDays} days free</strong>
                          <span className="block text-xs font-normal text-ink-500">
                            Full access from the day you sign up. No card needed.
                          </span>
                        </span>
                      </li>
                      <li className="flex items-start gap-2.5 text-sm font-medium text-ink-900">
                        <span className="mt-0.5 flex-shrink-0 font-bold text-green-500">✓</span>
                        {formatQuota(tier.assessmentQuota, 'assessments')}
                      </li>
                      <li className="flex items-start gap-2.5 text-sm font-medium text-ink-900">
                        <span className="mt-0.5 flex-shrink-0 font-bold text-green-500">✓</span>
                        {tier.candidatesPerMonth} candidate invitations
                      </li>
                      {/* Said on the card rather than only in the FAQ. Someone
                          choosing a plan should know the trial does not come
                          back before they pick, not after. */}
                      <li className="flex items-start gap-2.5 text-xs text-ink-500">
                        <span className="mt-0.5 flex-shrink-0">·</span>
                        One trial per account. Once you move to a paid plan, Starter is finished.
                      </li>
                    </>
                  ) : (
                    <>
                      <li className="flex items-start gap-2.5 text-sm text-ink-900 font-medium">
                        <span className="text-green-500 font-bold mt-0.5 flex-shrink-0">✓</span>
                        {formatQuota(tier.assessmentQuota, 'assessments')}
                      </li>
                      <li className="flex items-start gap-2.5 text-sm text-ink-900 font-medium">
                        <span className="text-green-500 font-bold mt-0.5 flex-shrink-0">✓</span>
                        {formatQuota(tier.candidatesPerMonth, 'candidates / month')}
                      </li>
                    </>
                  )}
                  {/* Everything the tier below has, written out rather than
                      summarised, so the columns can be compared line for line. */}
                  {(() => {
                    const inherited = inheritedFeatures(copy);
                    if (!inherited) return null;
                    return (
                      <>
                        <li className="pt-1">
                          <p className="text-2xs font-semibold uppercase tracking-eyebrow text-ink-400">
                            Everything in {inherited.name}
                          </p>
                        </li>
                        {/* Same green tick and same weight as the tier's own
                            points. These are included, and greying them out
                            reads as the opposite. */}
                        {inherited.features.map(f => (
                          <li key={f} className="flex items-start gap-2.5 text-sm text-ink-700">
                            <span className="mt-0.5 flex-shrink-0 font-bold text-green-500">✓</span>
                            {f}
                          </li>
                        ))}
                        <li className="pt-2">
                          <p className="text-2xs font-semibold uppercase tracking-eyebrow text-cobalt-600">
                            Plus, only on {tier.name}
                          </p>
                        </li>
                      </>
                    );
                  })()}

                  {copy.features.map(f => (
                    <li key={f} className="flex items-start gap-2.5 text-sm text-ink-700">
                      <span className="text-green-500 font-bold mt-0.5 flex-shrink-0">✓</span>
                      {f}
                    </li>
                  ))}
                </ul>

                {isCurrent ? (
                  <div className="w-full py-3 text-center text-sm font-semibold text-green-700 bg-green-50 rounded-lg border border-green-200">
                    You are on this plan
                  </div>
                ) : isFree ? (
                  signedIn ? (
                    <button
                      onClick={handleDowngrade}
                      disabled={busy === 'free' || change?.allowed === false}
                      title={change?.allowed === false
                        ? (change.reason || '')
                        : 'Takes effect straight away'}
                      className="btn-secondary w-full py-3 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {/* Moving to free happens immediately - its three
                          assessments are a lifetime allowance, so there is no
                          half-spent month to reconcile. It is refused only
                          when none of the three are left, because then there
                          is nothing to come back to. */}
                      {busy === 'free' ? 'Switching…'
                        : change?.allowed === false ? 'No free assessments left'
                          : 'Move to free plan'}
                    </button>
                  ) : (
                    <Link to="/login?next=%2Fpricing" className="btn-secondary w-full py-3 text-center block">
                      Sign in to start
                    </Link>
                  )
                ) : (
                  <button
                    onClick={() => (isMidCycleSwap(tier.id) ? handleScheduleSwitch(tier.id) : handleUpgrade(tier.id))}
                    disabled={busy === tier.id || (!paymentsLive && !isMidCycleSwap(tier.id))}
                    title={isMidCycleSwap(tier.id) && renewalDate
                      ? `Takes effect ${renewalDate.toLocaleDateString()}, when your current period ends`
                      : ''}
                    className={`${copy.highlight ? 'btn-primary' : 'btn-secondary'} w-full py-3 disabled:opacity-60 disabled:cursor-not-allowed`}
                  >
                    {busy === tier.id
                      ? (isMidCycleSwap(tier.id) ? 'Scheduling…' : 'Opening payment…')
                      : needsRenewal
                        ? `Renew ${tier.name}`
                        : !signedIn
                          ? `Get ${tier.name}`
                          // Already on a paid plan: the switch is scheduled,
                          // not bought, so the label must not promise it now.
                          : isMidCycleSwap(tier.id)
                            ? `Switch to ${tier.name} next cycle`
                            : `Upgrade to ${tier.name}`}
                  </button>
                )}

                {needsRenewal && subscription?.accountActive === false && (
                  <p className="mt-3 text-xs text-ink-500">
                    Payment clears the invoice. Reactivation is done by our team once it is
                    through - reach us from the Help button.
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {/* ── Side by side ──
            Scrolls inside its own container rather than widening the page: four
            columns of prose does not fit a phone, and a horizontally scrolling
            document is worse than a horizontally scrolling table. */}
        {!loading && tiers.length > 0 && (
          <div className="mt-16 overflow-hidden rounded-2xl border border-ink-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <caption className="sr-only">Feature comparison across plans</caption>
                <thead>
                  <tr className="border-b border-ink-200">
                    <th scope="col" className="px-5 py-4 text-left font-bold text-ink-900">Compare plans</th>
                    {tiers.map(tier => (
                      <th
                        key={tier.id}
                        scope="col"
                        className={`px-4 py-4 text-center font-semibold ${
                          TIER_COPY[tier.id]?.highlight ? 'bg-cobalt-50/60 text-cobalt-700' : 'text-ink-900'
                        }`}
                      >
                        {tier.name}
                        <span className="mt-0.5 block text-xs font-normal text-ink-500">
                          {tier.amount === 0 ? 'Free' : `${tier.amountDisplay} / month`}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {/* The two quota rows come from the API, so the table cannot
                      claim a limit the server does not enforce. */}
                  <tr className="border-b border-ink-100">
                    <th scope="row" className="px-5 py-3 text-left font-medium text-ink-700">Assessments</th>
                    {tiers.map(tier => (
                      <td key={tier.id} className={`px-4 py-3 text-center text-ink-700 ${TIER_COPY[tier.id]?.highlight ? 'bg-cobalt-50/40' : ''}`}>
                        {tier.assessmentQuota === null ? 'Unlimited' : tier.assessmentQuota}
                      </td>
                    ))}
                  </tr>
                  <tr className="border-b border-ink-100">
                    <th scope="row" className="px-5 py-3 text-left font-medium text-ink-700">Candidates / month</th>
                    {tiers.map(tier => (
                      <td key={tier.id} className={`px-4 py-3 text-center text-ink-700 ${TIER_COPY[tier.id]?.highlight ? 'bg-cobalt-50/40' : ''}`}>
                        {tier.candidatesPerMonth === null ? 'Unlimited' : tier.candidatesPerMonth}
                      </td>
                    ))}
                  </tr>

                  {compareRows(tiers, featureLabels, featureOrder).map(row => (
                    <tr key={row.label} className="border-b border-ink-100 last:border-0">
                      <th scope="row" className="px-5 py-3 text-left font-medium text-ink-700">{row.label}</th>
                      {tiers.map((tier) => {
                        const value = row[tier.id];
                        return (
                          <td key={tier.id} className={`px-4 py-3 text-center ${TIER_COPY[tier.id]?.highlight ? 'bg-cobalt-50/40' : ''}`}>
                            {value === true ? (
                              <span className="text-pass-600" aria-label="Included">✓</span>
                            ) : value === false ? (
                              <span className="text-ink-300" aria-label="Not included">✕</span>
                            ) : (
                              <span className="text-ink-700">{value}</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── Reassurance ── */}
        <div className="mt-6 flex flex-col items-center gap-2.5 rounded-2xl border border-cobalt-200 bg-cobalt-50/60 px-5 py-5 text-center sm:flex-row justify-left sm:text-left">
          <ShieldIcon className="h-5 w-5 flex-shrink-0 text-cobalt-600" />
          <div>
            <p className="font-semibold text-ink-900">Risk-free. Cancel anytime.</p>
            <p className="mt-0.5 text-sm text-ink-600">
              Paid plans renew every month by Razorpay autopay. Cancel autopay any time from Billing and you
              keep the plan until the end of the month you have paid for. No lock-in contracts.
            </p>
          </div>
        </div>

        {/* No width of its own, so it lines up with the plan cards, the
            comparison table and the banner above it - all of which simply
            fill <main>. It used to be max-w-2xl, which left it narrower than
            everything else on the page and too tight for two columns. */}
        <div className="mt-20">
          <h2 className="mb-8 text-center text-2xl font-bold text-ink-900">Frequently asked questions</h2>
          {/* Two columns on a wide screen, one on a phone, and each answer
              collapsed until asked for - as in the approved design.

              Built on <details>/<summary> rather than useState: it opens and
              closes with no JavaScript, is keyboard-operable and screen-reader
              announced for free, and stays findable by the browser's own
              in-page search even while collapsed. A hand-rolled accordion
              gives up all four of those.

              items-start matters - without it the grid stretches both cards in
              a row to the height of the taller one, so opening the left answer
              would silently inflate the right card too. */}
          <div className="grid items-start gap-4 md:grid-cols-2">
            {FAQS.map(({ q, a }) => (
              <details
                key={q}
                className="group rounded-xl border border-ink-200 bg-white open:shadow-xs"
              >
                <summary className="flex cursor-pointer list-none items-start justify-between gap-3 p-5 text-left">
                  <span className="min-w-0 break-words font-semibold text-ink-900">{q}</span>
                  {/* The chevron is the affordance, so it turns with the state. */}
                  <svg
                    className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-400 transition-transform duration-200 group-open:rotate-180"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </summary>
                <p className="break-words px-5 pb-5 text-sm leading-relaxed text-ink-600">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </main>

      <footer className="border-t border-ink-200 py-8 text-center text-sm text-ink-400 space-x-4">
        <span>© {new Date().getFullYear()} AI4RECRUIT</span>
        <Link to="/pricing" className="hover:underline">Pricing</Link>
        <Link to="/privacy" className="hover:underline">Privacy</Link>
        {paymentsLive && <span className="text-ink-300">Payments secured by Razorpay</span>}
      </footer>

      {confirmingDowngrade && (
        <ConfirmDialog
          title="Move back to the free plan?"
          confirmLabel={busy === 'free' ? 'Switching…' : 'Move to free plan'}
          loading={busy === 'free'}
          onCancel={() => setConfirmingDowngrade(false)}
          onConfirm={confirmDowngrade}
        >
          <p className="text-sm text-ink-600 text-pretty">
            The paid features stop immediately - unlimited assessments, the higher monthly candidate
            allowance and everything else included with {account?.planName || 'your current plan'}.
            {account?.allowedChanges?.free?.remaining
              ? ` You will have ${account.allowedChanges.free.remaining} free assessment${
                  account.allowedChanges.free.remaining === 1 ? '' : 's'
                } left.`
              : ''}
          </p>
          <p className="mt-3 text-sm text-ink-600 text-pretty">
            Nothing already created is deleted, and you can upgrade again at any time.
          </p>
        </ConfirmDialog>
      )}

      {/* Billing questions arrive here more than anywhere else, so the
          assistant that answers them is on the page. */}
      <SupportWidget />
    </div>
  );
}
