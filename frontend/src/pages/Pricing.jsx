import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { billingAPI, errorMessage } from '../api.js';
import { getToken } from '../lib/auth.js';

const TIERS = [
  {
    name: 'Starter',
    price: 'Free',
    sub: 'No credit card required',
    color: 'border-gray-200',
    badge: null,
    features: [
      '3 assessments',
      '10 candidates / month',
      'AI-generated MCQ questions',
      'Timed assessments with auto-submit',
      'Candidate score & explanation review',
      'Email sharing link',
    ],
    cta: 'Get Started Free',
    ctaLink: '/signup',
    ctaStyle: 'btn-secondary w-full py-3 text-center block',
  },
  {
    name: 'Growth',
    price: '$49',
    sub: 'per month',
    color: 'border-blue-500 ring-2 ring-blue-500',
    badge: 'Most Popular',
    features: [
      'Unlimited assessments',
      '100 candidates / month',
      'Everything in Starter',
      'Candidate pipeline (Kanban view)',
      'PDF candidate reports',
      'Role-specific topic suggestions',
      'Assessment link expiry',
      'Priority support',
    ],
    cta: 'Upgrade to Growth',
    plan: 'growth',
    ctaStyle: 'btn-primary w-full py-3 text-center block',
  },
  {
    name: 'Scale',
    price: '$149',
    sub: 'per month',
    color: 'border-gray-200',
    badge: null,
    features: [
      'Unlimited everything',
      'Everything in Growth',
      'Code challenge assessments',
      'AI code scoring & review',
      'ATS integrations (Greenhouse, Lever)',
      'AI bias audit reports',
      'API access',
      'Dedicated account manager',
    ],
    cta: 'Upgrade to Scale',
    plan: 'scale',
    ctaStyle: 'btn-secondary w-full py-3 text-center block',
  },
];

const FAQS = [
  {
    q: 'How does AI question generation work?',
    a: 'We use AI to generate 10 multiple-choice questions per topic — 3 easy, 4 medium, 3 hard. Questions are tailored to the job role you specify.',
  },
  {
    q: 'Can candidates retake an assessment?',
    a: 'Not by default — each candidate link creates one session. Recruiters can share the same link again to allow a retake.',
  },
  {
    q: 'Is there a free trial for paid plans?',
    a: 'Yes — Growth comes with a 14-day free trial, no credit card required.',
  },
  {
    q: 'Do you publish your AI scoring methodology?',
    a: 'Yes. We publish full transparency docs on how questions are generated and scored, including our bias mitigation approach.',
  },
];

export default function Pricing() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(null);

  async function handleUpgrade(plan) {
    const token = getToken();
    if (!token) { navigate('/signup'); return; }
    setLoading(plan);
    try {
      const data = await billingAPI.createCheckout(plan);
      window.location.href = data.url;
    } catch (err) {
      alert(errorMessage(err, 'Checkout could not be started. Try again.'));
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center text-white font-bold text-sm">A</div>
            <span className="font-bold text-gray-900">AI4RECRUIT</span>
          </Link>
          <div className="flex items-center gap-3">
            <Link to="/login" className="text-sm text-gray-600 hover:text-gray-900">Sign in</Link>
            <Link to="/signup" className="btn-primary text-sm py-2 px-4">Get Started Free</Link>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-16">
        {/* Hero */}
        <div className="text-center mb-14">
          <h1 className="text-4xl font-extrabold text-gray-900 mb-4">
            Simple, transparent pricing
          </h1>
          <p className="text-lg text-gray-500 max-w-2xl mx-auto">
            No sales calls. No hidden fees. No "contact us for pricing."
            Start free, upgrade when you're ready.
          </p>
        </div>

        {/* Tiers */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-16">
          {TIERS.map(tier => (
            <div key={tier.name} className={`bg-white rounded-2xl border-2 ${tier.color} p-7 flex flex-col relative`}>
              {tier.badge && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                  <span className="bg-blue-600 text-white text-xs font-bold px-3 py-1 rounded-full">{tier.badge}</span>
                </div>
              )}
              <div className="mb-6">
                <h2 className="text-lg font-bold text-gray-900 mb-1">{tier.name}</h2>
                <div className="flex items-baseline gap-1">
                  <span className="text-4xl font-extrabold text-gray-900">{tier.price}</span>
                  {tier.price !== 'Free' && <span className="text-gray-500 text-sm">{tier.sub}</span>}
                </div>
                {tier.price === 'Free' && <p className="text-sm text-gray-500 mt-1">{tier.sub}</p>}
              </div>

              <ul className="space-y-3 flex-1 mb-8">
                {tier.features.map(f => (
                  <li key={f} className="flex items-start gap-2.5 text-sm text-gray-700">
                    <span className="text-green-500 font-bold mt-0.5 flex-shrink-0">✓</span>
                    {f}
                  </li>
                ))}
              </ul>

              {tier.plan ? (
                <button
                  onClick={() => handleUpgrade(tier.plan)}
                  disabled={loading === tier.plan}
                  className={tier.ctaStyle}
                >
                  {loading === tier.plan ? 'Redirecting...' : tier.cta}
                </button>
              ) : (
                <Link to="/signup" className={tier.ctaStyle}>{tier.cta}</Link>
              )}
            </div>
          ))}
        </div>

        {/* Comparison callout */}
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-8 text-center mb-16">
          <h3 className="text-xl font-bold text-blue-900 mb-2">How we compare to HackerRank, Codility & Intervue</h3>
          <p className="text-blue-700 max-w-2xl mx-auto text-sm">
            Every competitor hides their pricing behind a sales call. We don't.
            HackerRank and Codility use abstract algorithm puzzles that developers hate.
            We generate role-relevant questions tailored to your actual job title.
          </p>
        </div>

        {/* FAQ */}
        <div className="max-w-2xl mx-auto">
          <h2 className="text-2xl font-bold text-gray-900 text-center mb-8">Frequently asked questions</h2>
          <div className="space-y-5">
            {FAQS.map(({ q, a }) => (
              <div key={q} className="bg-white rounded-xl border border-gray-200 p-5">
                <p className="font-semibold text-gray-900 mb-2">{q}</p>
                <p className="text-sm text-gray-600">{a}</p>
              </div>
            ))}
          </div>
        </div>
      </main>

      <footer className="border-t border-gray-200 py-8 text-center text-sm text-gray-400 space-x-4">
        <span>© 2026 AI4RECRUIT</span>
        <Link to="/pricing" className="hover:underline">Pricing</Link>
        <Link to="/transparency" className="hover:underline">AI Transparency</Link>
      </footer>
    </div>
  );
}
