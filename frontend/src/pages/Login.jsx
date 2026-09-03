import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authAPI, errorMessage } from '../api.js';
import { saveAuth } from '../lib/auth.js';
import { brand } from '../config/brand.js';
import { useSeo } from '../lib/seo.js';
import SupportWidget from '../components/support/SupportWidget.jsx';
import { Logo, Button, Field, Input, Alert, ArrowRightIcon } from '../components/ui.jsx';

export default function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = searchParams.get('next');

  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  // A deactivated account is not a failed sign-in — the credentials were
  // right. It gets its own state, and its own panel, because the useful reply
  // is an explanation and a route to support rather than "try again".
  const [deactivated, setDeactivated] = useState(null);
  const [loading, setLoading] = useState(false);

  useSeo({
    title: 'Sign in',
    description: `Sign in to ${brand.name} to reach your assessments, candidate pipeline and interviews.`,
    path: '/login',
  });

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setDeactivated(null);
    setLoading(true);
    try {
      const data = await authAPI.login(form);
      saveAuth(data.token, data.user);
      // Return the user to wherever they were headed before the redirect.
      navigate(next && next.startsWith('/') ? next : '/recruiter', { replace: true });
    } catch (err) {
      const body = err?.response?.data;
      if (body?.code === 'ACCOUNT_INACTIVE') setDeactivated(body);
      else setError(errorMessage(err, 'Could not sign in. Try again.'));
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-2">
      <div className="flex flex-col justify-center px-4 py-12 sm:px-8 lg:px-16">
        <div className="mx-auto w-full max-w-sm">
          <Logo size="md" className="mb-10" />

          <h1 className="font-display text-2xl font-semibold text-ink-900">Sign in</h1>
          <p className="mt-2 text-sm text-ink-500">
            Continue to your assessments and candidate pipeline.
          </p>

          {/* Deactivated: say what happened, say who can undo it, and put the
              help widget one sentence away. Offering "try again" here would be
              actively misleading — the password was correct. */}
          {deactivated && (
            <div className="mt-6 rounded-card border border-fail-100 bg-fail-50 p-4">
              <p className="font-medium text-fail-700">
                {deactivated.reason === 'payment_overdue'
                  ? 'This account is deactivated — payment overdue'
                  : 'This account has been deactivated'}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-fail-700/90 text-pretty">
                {deactivated.error}
              </p>
              <p className="mt-3 text-sm text-fail-700/90">
                Nothing has been deleted. Open <strong>Help</strong> in the corner of this page to send us a
                message, or write to{' '}
                <a
                  href={`mailto:${deactivated.supportEmail || brand.supportEmail}`}
                  className="font-medium underline"
                >
                  {deactivated.supportEmail || brand.supportEmail}
                </a>.
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-8 space-y-5" noValidate>
            {error && <Alert tone="error">{error}</Alert>}

            <Field label="Work email" required>
              {(props) => (
                <Input
                  {...props}
                  type="email"
                  autoComplete="email"
                  autoFocus
                  required
                  value={form.email}
                  onChange={set('email')}
                  placeholder="you@company.com"
                />
              )}
            </Field>

            <div>
              <div className="mb-1.5 flex items-baseline justify-between">
                <label htmlFor="login-password" className="label mb-0">
                  Password <span className="text-fail-600" aria-hidden="true">*</span>
                </label>
                <Link to="/forgot-password" className="text-sm font-medium text-cobalt-700 hover:underline">
                  Forgot password?
                </Link>
              </div>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={form.password}
                onChange={set('password')}
                placeholder="••••••••"
              />
            </div>

            <Button type="submit" loading={loading} className="w-full py-3">
              {loading ? 'Signing in' : 'Sign in'} {!loading && <ArrowRightIcon />}
            </Button>
          </form>

          <p className="mt-6 text-sm text-ink-500">
            Don't have an account?{' '}
            <Link to="/signup" className="font-medium text-cobalt-700 hover:underline">Create one</Link>
          </p>
        </div>
      </div>

      {/* Quiet supporting panel — no second hero competing with the form. */}
      <aside className="relative hidden border-l border-ink-100 bg-white lg:flex lg:flex-col lg:justify-center lg:px-16">
        <div className="pointer-events-none absolute inset-0 bg-dots opacity-40" aria-hidden="true" />
        <div className="relative max-w-md">
          <p className="eyebrow">{brand.name}</p>
          <p className="mt-4 font-display text-2xl font-semibold leading-snug tracking-[-0.02em] text-ink-900 text-balance">
            {brand.tagline}
          </p>
          <p className="mt-4 text-ink-600 text-pretty">
            Role-specific questions, browser proctoring, and a report that shows the reasoning behind
            every answer.
          </p>
        </div>
      </aside>

      {/* Deliberately on the sign-in screen, not only behind it: someone whose
          account has been deactivated cannot get past this page, and this is
          the only route they have left to a human. */}
      <SupportWidget />
    </div>
  );
}
