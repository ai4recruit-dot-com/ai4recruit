import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { billingAPI, errorMessage } from '../api.js';
import { getToken, saveUser, getUser } from '../lib/auth.js';
import { useToast } from '../lib/toast.jsx';
import { useSeo, softwareApplicationJsonLd, faqJsonLd } from '../lib/seo.js';
import SupportWidget from '../components/support/SupportWidget.jsx';
import { Logo } from '../components/ui.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';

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
    sub: 'No credit card required',
    features: [
      'AI-generated MCQ questions',
      'Timed assessments with auto-submit',
      'Candidate score & explanation review',
      'Proctoring with webcam snapshots',
      'Email invitations',
    ],
    highlight: false,
  },
  growth: {
    order: 1,
    sub: 'per month',
    features: [
      'Everything in Starter',
      'Candidate pipeline (Kanban view)',
      'PDF candidate reports',
      'Role-specific topic suggestions',
      'Assessment link expiry',
      'Priority support',
    ],
    highlight: true,
    badge: 'Most Popular',
  },
  scale: {
    order: 2,
    sub: 'per month',
    features: [
      'Everything in Growth',
      'ATS integrations',
      'API access',
      'Dedicated account manager',
    ],
    highlight: false,
  },
};

const FAQS = [
  {
    q: 'How does AI question generation work?',
    a: 'We generate multiple-choice questions per topic across easy, medium and hard bands, tailored to the job role and years of experience you specify.',
  },
  {
    q: 'What counts against the free plan’s three assessments?',
    a: 'Only assessments you create while on the free plan. If you create one on free and then upgrade, everything you build on the paid plan is unlimited — and the two unused free slots are still there if you come back.',
  },
  {
    q: 'Can I move back to the free plan later?',
    a: 'Yes, as long as you have free assessments left. The three free assessments are a lifetime allowance, so once all three are used there is no free allowance to return to and the downgrade is refused.',
  },
  {
    q: 'Can candidates retake an assessment?',
    a: 'No — each invited email gets exactly one attempt. The limit is enforced server-side, so it holds even against simultaneous starts.',
  },
  {
    q: 'Which payment methods do you accept?',
    a: 'Payments are processed by Razorpay: UPI, credit and debit cards, net banking and wallets. We never see or store your card details.',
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

      // The server decides the amount and records the plan against the order.
      // Nothing about the price is taken from this page.
      const order = await billingAPI.createOrder(planId);

      await new Promise((resolve) => {
        const checkout = new window.Razorpay({
          key: order.keyId,
          order_id: order.orderId,
          amount: order.amount,
          currency: order.currency,
          name: 'AI4RECRUIT',
          description: `${order.planName} plan`,
          prefill: { name: order.customer?.name || '', email: order.customer?.email || '' },
          theme: { color: '#1F3AE0' },
          // Verified server-side. The handler payload is only a claim until the
          // signature, the order and the captured amount all check out.
          handler: async (response) => {
            try {
              const result = await billingAPI.verifyPayment(response);
              setAccount(prev => ({ ...(prev || {}), ...result }));
              await refreshAccount();
              if (result.alreadyApplied) {
                toast.success('This payment was already applied — nothing was charged twice.');
              } else if (order.renewal) {
                toast.success(
                  result.subscription?.accountActive === false
                    ? `Payment received — your ${order.planName} plan is renewed. An administrator will reactivate the account shortly; the invoice is in Billing.`
                    : `Payment confirmed. Your ${order.planName} plan is renewed${
                        result.subscription?.renewsAt
                          ? ` until ${new Date(result.subscription.renewsAt).toLocaleDateString()}`
                          : ''
                      }.`
                );
              } else {
                toast.success(`Payment confirmed. You are now on the ${order.planName} plan.`);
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
  // Refused server-side once the three free assessments are spent, because
  // there would be no allowance left to come back to.
  function handleDowngrade() {
    if (!signedIn) { navigate('/login?next=%2Fpricing'); return; }
    setConfirmingDowngrade(true);
  }

  async function confirmDowngrade() {
    setBusy('free');
    try {
      const result = await billingAPI.changePlan('free');
      setAccount(prev => ({ ...(prev || {}), ...result }));
      await refreshAccount();
      toast.success(result.message || 'You are back on the free plan.');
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

  const tiers = (catalogue?.plans || [])
    .slice()
    .sort((a, b) => (TIER_COPY[a.id]?.order ?? 9) - (TIER_COPY[b.id]?.order ?? 9));
  const paymentsLive = !!catalogue?.keyId;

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
            No sales calls. No hidden fees. No &ldquo;contact us for pricing.&rdquo;
            Start free, upgrade when you&rsquo;re ready.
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
                      ? `Expired ${renewalDate.toLocaleDateString()} — account deactivated`
                      : subscription.expired
                        ? `Expired ${renewalDate.toLocaleDateString()} — renew to stay active`
                        : `Renews ${renewalDate.toLocaleDateString()}`}
                  </p>
                )}
              </div>
              {currentPlan !== 'free' && (
                <button
                  onClick={handleDowngrade}
                  disabled={busy === 'free' || account.allowedChanges?.free?.allowed === false}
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
                            ? ` — after ${new Date(subscription.graceEndsAt).toLocaleDateString()} the account becomes read-only`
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
            // never a renewal — it has no cycle to expire.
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
                  <li className="flex items-start gap-2.5 text-sm text-ink-900 font-medium">
                    <span className="text-green-500 font-bold mt-0.5 flex-shrink-0">✓</span>
                    {formatQuota(tier.assessmentQuota, 'assessments')}
                  </li>
                  <li className="flex items-start gap-2.5 text-sm text-ink-900 font-medium">
                    <span className="text-green-500 font-bold mt-0.5 flex-shrink-0">✓</span>
                    {formatQuota(tier.candidatesPerMonth, 'candidates / month')}
                  </li>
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
                      title={change?.reason || ''}
                      className="btn-secondary w-full py-3 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {busy === 'free' ? 'Switching…'
                        : change?.allowed === false ? 'Free allowance used up'
                          : 'Move to free plan'}
                    </button>
                  ) : (
                    <Link to="/login?next=%2Fpricing" className="btn-secondary w-full py-3 text-center block">
                      Sign in to start
                    </Link>
                  )
                ) : (
                  <button
                    onClick={() => handleUpgrade(tier.id)}
                    disabled={busy === tier.id || !paymentsLive}
                    className={`${copy.highlight ? 'btn-primary' : 'btn-secondary'} w-full py-3 disabled:opacity-60 disabled:cursor-not-allowed`}
                  >
                    {busy === tier.id
                      ? 'Opening payment…'
                      : needsRenewal
                        ? `Renew ${tier.name}`
                        : !signedIn
                          ? `Get ${tier.name}`
                          : `Upgrade to ${tier.name}`}
                  </button>
                )}

                {needsRenewal && subscription?.accountActive === false && (
                  <p className="mt-3 text-xs text-ink-500">
                    Payment clears the invoice. Reactivation is done by our team once it is
                    through — reach us from the Help button.
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="max-w-2xl mx-auto">
          <h2 className="text-2xl font-bold text-ink-900 text-center mb-8">Frequently asked questions</h2>
          <div className="space-y-5">
            {FAQS.map(({ q, a }) => (
              <div key={q} className="bg-white rounded-xl border border-ink-200 p-5">
                <p className="font-semibold text-ink-900 mb-2">{q}</p>
                <p className="text-sm text-ink-600">{a}</p>
              </div>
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
            The paid features stop immediately — unlimited assessments, the higher monthly candidate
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
