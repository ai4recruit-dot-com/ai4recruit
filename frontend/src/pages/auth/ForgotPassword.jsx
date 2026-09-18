import { useState } from 'react';
import { Link } from 'react-router-dom';
import { authAPI, errorMessage } from '../../api.js';
import { brand } from '../../config/brand.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import { Logo, Button, Field, Input, Alert, ArrowLeftIcon, CheckIcon } from '../../components/ui/index.jsx';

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
    <div className="grid min-h-screen bg-paper lg:grid-cols-2">
      <div className="flex flex-col justify-center px-4 py-12 sm:px-8 lg:px-16">
        <div className="mx-auto w-full max-w-sm">
          <Logo size="md" className="mb-10" />

          {sent ? (
            <>
              <div className="mb-5 grid h-11 w-11 place-items-center rounded-full bg-pass-50 text-pass-600">
                <CheckIcon />
              </div>
              <h1 className="font-display text-2xl font-semibold text-ink-900">Check your email</h1>
              <p className="mt-3 text-sm leading-relaxed text-ink-600 text-pretty">
                If an account exists for <span className="font-medium text-ink-800">{email.trim()}</span>,
                a link to reset the password is on its way. It expires in 10 minutes.
              </p>

              {!emailConfigured && (
                <Alert tone="warn" className="mt-5">
                  Email delivery isn't configured on this server, so the reset link was written to the
                  backend terminal instead. Copy it from there.
                </Alert>
              )}

              <div className="mt-8 space-y-3">
                <Button variant="secondary" className="w-full" onClick={() => { setSent(false); setEmail(''); }}>
                  Use a different email
                </Button>
                <Link to="/login" className="btn-ghost w-full">
                  <ArrowLeftIcon /> Back to sign in
                </Link>
              </div>
            </>
          ) : (
            <>
              <h1 className="font-display text-2xl font-semibold text-ink-900">Reset your password</h1>
              <p className="mt-2 text-sm text-ink-500 text-pretty">
                Enter the email you signed up with and we'll send a link to set a new password.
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
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.com"
                    />
                  )}
                </Field>

                <Button type="submit" loading={loading} className="w-full py-3">
                  {loading ? 'Sending link' : 'Send reset link'}
                </Button>
              </form>

              <Link to="/login" className="mt-6 inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
                <ArrowLeftIcon /> Back to sign in
              </Link>
            </>
          )}
        </div>
      </div>

      <aside className="relative hidden border-l border-ink-100 bg-white lg:flex lg:flex-col lg:justify-center lg:px-16">
        <div className="pointer-events-none absolute inset-0 bg-dots opacity-40" aria-hidden="true" />
        <div className="relative max-w-md">
          <p className="eyebrow">{brand.name}</p>
          <p className="mt-4 font-display text-2xl font-semibold leading-snug tracking-[-0.02em] text-ink-900 text-balance">
            {brand.tagline}
          </p>
          <p className="mt-4 text-ink-600 text-pretty">
            For your security, a reset link works only once and expires after 10 minutes. Requesting a
            new one immediately invalidates the old.
          </p>
        </div>
      </aside>

      {/* Public page - the same help the landing page offers. */}
      <SupportWidget />
    </div>
  );
}
