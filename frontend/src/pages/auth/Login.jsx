import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authAPI, errorMessage } from '../../api.js';
import { saveAuth, isLoggedIn } from '../../lib/auth.js';
import { brand } from '../../config/brand.js';
import { isDeploymentMode } from '../../lib/deployment.js';
import { useSeo } from '../../lib/seo.js';
import { useToast } from '../../lib/toast.jsx';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import AuthLayout, { AUTH_SUBMIT_CLASS } from '../../components/auth/AuthLayout.jsx';
import { Button, Field, Input, Alert, ArrowRightIcon, PasswordInput } from '../../components/ui/index.jsx';

export default function Login() {
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const next = searchParams.get('next');
  // Someone who is already signed in has no use for a sign-in form. Read once
  // rather than watched: this only has to be true on arrival.
  const [alreadySignedIn] = useState(() => isLoggedIn());

  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useSeo({
    title: 'Sign in',
    description: `Sign in to ${brand.name} to reach your assessments, candidate pipeline and interviews.`,
    path: '/login',
  });

  // Declared before any early return, because hooks cannot be conditional.
  useEffect(() => {
    if (!alreadySignedIn) return;
    navigate(next && next.startsWith('/') ? next : '/recruiter', { replace: true });
  }, [alreadySignedIn, navigate, next]);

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
      const message = errorMessage(err, 'Could not sign in. Try again.');
      setError(message);
      toast.error(message);
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to your assessments, candidate pipeline and interviews."
      footer={isDeploymentMode() ? 'Your login is created for you. Ask your administrator if you do not have one.' : (
        <>
          New to {brand.name}?{' '}
          <Link to="/signup" className="font-semibold text-cobalt-700 hover:underline">Create an account</Link>
        </>
      )}
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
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
          <PasswordInput
            id="login-password"
            autoComplete="current-password"
            required
            value={form.password}
            onChange={set('password')}
            placeholder="••••••••"
          />
        </div>

        <Button type="submit" loading={loading} className={AUTH_SUBMIT_CLASS}>
          {loading ? 'Signing in' : 'Sign in'} {!loading && <ArrowRightIcon />}
        </Button>
      </form>

      {/* On the sign-in screen too: someone who has forgotten their password
          or has a question before signing in can still reach a human. */}
      <SupportWidget />
    </AuthLayout>
  );
}
