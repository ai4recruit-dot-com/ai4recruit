import { useState } from 'react';
import { Link } from 'react-router-dom';
import { authAPI, errorMessage } from '../../api.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import AuthLayout, { AUTH_SUBMIT_CLASS } from '../../components/auth/AuthLayout.jsx';
import { Button, Field, Input, Alert, ArrowLeftIcon, CheckIcon } from '../../components/ui/index.jsx';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState(true);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    setLoading(true);
    try {
      const data = await authAPI.forgotPassword(email.trim());
      setEmailConfigured(data.emailConfigured !== false);
      // The screen switches to a confirmation regardless of whether the account
      // exists - the API deliberately does not reveal which, so the UI mustn't
      // either.
      setSent(true);
    } catch (err) {
      setError(errorMessage(err, 'Could not send the reset link. Try again.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title={sent ? 'Check your email' : 'Reset your password'}
      subtitle={sent ? null : "Enter the email you signed up with and we'll send a link to set a new password."}
      panel={{
        eyebrow: 'Account security',
        heading: 'Back to hiring in a minute.',
        body: 'For your security, a reset link works only once and expires after 10 minutes. Requesting a new one immediately invalidates the old.',
      }}
      footer={(
        <Link to="/login" className="inline-flex items-center gap-1.5 font-medium text-ink-600 hover:text-ink-900">
          <ArrowLeftIcon /> Back to sign in
        </Link>
      )}
    >
      {sent ? (
        <>
          <div className="mb-5 grid h-11 w-11 place-items-center rounded-full bg-pass-50 text-pass-600">
            <CheckIcon />
          </div>
          <p className="text-sm leading-relaxed text-ink-600 text-pretty">
            If an account exists for <span className="font-medium text-ink-800">{email.trim()}</span>,
            a link to reset the password is on its way. It expires in 10 minutes.
          </p>

          {!emailConfigured && (
            <Alert tone="warn" className="mt-5">
              Email delivery isn't configured on this server, so the reset link was written to the
              backend terminal instead. Copy it from there.
            </Alert>
          )}

          <Button variant="secondary" className="mt-8 w-full" onClick={() => { setSent(false); setEmail(''); }}>
            Use a different email
          </Button>
        </>
      ) : (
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
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
              />
            )}
          </Field>

          <Button type="submit" loading={loading} className={AUTH_SUBMIT_CLASS}>
            {loading ? 'Sending link' : 'Send reset link'}
          </Button>
        </form>
      )}

      {/* Public page - the same help the landing page offers. */}
      <SupportWidget />
    </AuthLayout>
  );
}
