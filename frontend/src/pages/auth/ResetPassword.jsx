import { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authAPI, errorMessage } from '../../api.js';
import { saveAuth } from '../../lib/auth.js';
import { useToast } from '../../lib/toast.jsx';
import AuthLayout, { AUTH_SUBMIT_CLASS } from '../../components/auth/AuthLayout.jsx';
import { Button, Field, Input, Alert, ArrowLeftIcon, ArrowRightIcon, PasswordInput } from '../../components/ui/index.jsx';

const MIN_PASSWORD = 8;

export default function ResetPassword() {
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  const [form, setForm] = useState({ newPassword: '', confirm: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // A link with no token is meaningless - say so rather than letting the user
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
    if (Object.keys(errors).length) {
      // "Both passwords must match" is the whole reason this form is ever
      // resubmitted, so it is said where the person is looking rather than only
      // beside the field they may have scrolled past.
      toast.error(Object.values(errors)[0]);
      return;
    }

    setLoading(true);
    try {
      const data = await authAPI.resetPassword(token, form.newPassword);
      // A client's admin login has no recruiter session: it signs in again.
      if (data.signInAt) {
        toast.success('Password changed. Sign in with it.');
        navigate(data.signInAt, { replace: true });
        return;
      }
      // The endpoint signs the user in on success, so store the token and land
      // them straight on the dashboard.
      saveAuth(data.token, data.user);
      toast.success('Password changed. You are signed in.');
      navigate('/recruiter', { replace: true });
    } catch (err) {
      const message = errorMessage(err, 'Could not reset your password. The link may have expired.');
      setError(message);
      toast.error(message);
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title="Choose a new password"
      subtitle="Set a new password for your account. You'll be signed in once it's saved."
      panel={{
        eyebrow: 'Account security',
        heading: 'Back to hiring in a minute.',
        body: 'Use a password you do not use anywhere else. Once it is saved, you go straight to your dashboard.',
      }}
      footer={(
        <Link to="/login" className="inline-flex items-center gap-1.5 font-medium text-ink-600 hover:text-ink-900">
          <ArrowLeftIcon /> Back to sign in
        </Link>
      )}
    >
          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            {error && <Alert tone="error">{error}</Alert>}

            <Field
              label="New password"
              required
              error={fieldErrors.newPassword}
              hint={`At least ${MIN_PASSWORD} characters.`}
            >
              {(props) => (
                <PasswordInput
 {...props}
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
                <PasswordInput
 {...props}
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

            <Button type="submit" loading={loading} disabled={missingToken} className={AUTH_SUBMIT_CLASS}>
              {loading ? 'Saving' : 'Save new password'} {!loading && <ArrowRightIcon />}
            </Button>
          </form>
    </AuthLayout>
  );
}
