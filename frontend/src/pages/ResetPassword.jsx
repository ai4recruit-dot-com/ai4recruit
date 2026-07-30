import { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authAPI, errorMessage } from '../api.js';
import { saveAuth } from '../lib/auth.js';
import { brand } from '../config/brand.js';
import { Logo, Button, Field, Input, Alert, ArrowLeftIcon, ArrowRightIcon } from '../components/ui.jsx';

const MIN_PASSWORD = 8;

export default function ResetPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  const [form, setForm] = useState({ newPassword: '', confirm: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // A link with no token is meaningless — say so rather than letting the user
  // fill in a form that can only fail.
  const missingToken = !token;

  useEffect(() => {
    if (missingToken) setError('This reset link is incomplete. Request a new one from the sign-in page.');
  }, [missingToken]);

  const set = (key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  };

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const errors = {};
    if (form.newPassword.length < MIN_PASSWORD) errors.newPassword = `Use at least ${MIN_PASSWORD} characters.`;
    if (form.confirm !== form.newPassword) errors.confirm = 'Both passwords must match.';
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setLoading(true);
    try {
      const data = await authAPI.resetPassword(token, form.newPassword);
      // The endpoint signs the user in on success, so store the token and land
      // them straight on the dashboard.
      saveAuth(data.token, data.user);
      navigate('/recruiter', { replace: true });
    } catch (err) {
      setError(errorMessage(err, 'Could not reset your password. The link may have expired.'));
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-2">
      <div className="flex flex-col justify-center px-4 py-12 sm:px-8 lg:px-16">
        <div className="mx-auto w-full max-w-sm">
          <Logo size="md" className="mb-10" />

          <h1 className="font-display text-2xl font-semibold text-ink-900">Choose a new password</h1>
          <p className="mt-2 text-sm text-ink-500 text-pretty">
            Set a new password for your account. You'll be signed in once it's saved.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5" noValidate>
            {error && <Alert tone="error">{error}</Alert>}

            <Field
              label="New password"
              required
              error={fieldErrors.newPassword}
              hint={`At least ${MIN_PASSWORD} characters.`}
            >
              {(props) => (
                <Input
                  {...props}
                  type="password"
                  autoComplete="new-password"
                  autoFocus
                  required
                  disabled={missingToken}
                  error={fieldErrors.newPassword}
                  value={form.newPassword}
                  onChange={set('newPassword')}
                  placeholder="••••••••"
                />
              )}
            </Field>

            <Field label="Confirm new password" required error={fieldErrors.confirm}>
              {(props) => (
                <Input
                  {...props}
                  type="password"
                  autoComplete="new-password"
                  required
                  disabled={missingToken}
                  error={fieldErrors.confirm}
                  value={form.confirm}
                  onChange={set('confirm')}
                  placeholder="••••••••"
                />
              )}
            </Field>

            <Button type="submit" loading={loading} disabled={missingToken} className="w-full py-3">
              {loading ? 'Saving' : 'Save new password'} {!loading && <ArrowRightIcon />}
            </Button>
          </form>

          <Link to="/login" className="mt-6 inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
            <ArrowLeftIcon /> Back to sign in
          </Link>
        </div>
      </div>

      <aside className="relative hidden border-l border-ink-100 bg-white lg:flex lg:flex-col lg:justify-center lg:px-16">
        <div className="pointer-events-none absolute inset-0 bg-dots opacity-40" aria-hidden="true" />
        <div className="relative max-w-md">
          <p className="eyebrow">{brand.name}</p>
          <p className="mt-4 font-display text-2xl font-semibold leading-snug tracking-[-0.02em] text-ink-900 text-balance">
            {brand.tagline}
          </p>
        </div>
      </aside>
    </div>
  );
}
