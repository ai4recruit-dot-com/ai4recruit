import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authAPI, errorMessage } from '../api.js';
import { saveAuth } from '../lib/auth.js';
import { brand } from '../config/brand.js';
import { Logo, Button, Field, Input, Alert, ArrowRightIcon } from '../components/ui.jsx';

export default function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = searchParams.get('next');

  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await authAPI.login(form);
      saveAuth(data.token, data.user);
      // Return the user to wherever they were headed before the redirect.
      navigate(next && next.startsWith('/') ? next : '/recruiter', { replace: true });
    } catch (err) {
      setError(errorMessage(err, 'Could not sign in. Try again.'));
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
            No account yet?{' '}
            <Link to="/signup" className="font-medium text-cobalt-700 hover:underline">Create one free</Link>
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
    </div>
  );
}
