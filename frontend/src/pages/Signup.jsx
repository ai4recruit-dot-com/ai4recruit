import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { authAPI, errorMessage } from '../api.js';
import { saveAuth } from '../lib/auth.js';
import { brand } from '../config/brand.js';
import { Logo, Button, Field, Input, Alert, ArrowRightIcon, CheckIcon } from '../components/ui.jsx';

const MIN_PASSWORD = 8;

const INCLUDED = [
  'AI-generated questions for your role',
  'Timed, proctored browser assessments',
  'Per-topic scores with explanations',
  'PDF candidate reports',
];

export default function Signup() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const set = (key) => (e) => {
    setForm(f => ({ ...f, [key]: e.target.value }));
    setFieldErrors(prev => (prev[key] ? { ...prev, [key]: undefined } : prev));
  };

  function validate() {
    const errors = {};
    if (form.name.trim().length < 2) errors.name = 'Enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(form.email.trim())) errors.email = 'Enter a valid email address.';
    if (form.password.length < MIN_PASSWORD) errors.password = `Use at least ${MIN_PASSWORD} characters.`;
    if (form.confirm !== form.password) errors.confirm = 'Both passwords must match.';
    return errors;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setLoading(true);
    try {
      const data = await authAPI.signup({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
      });
      saveAuth(data.token, data.user);
      navigate('/recruiter', { replace: true });
    } catch (err) {
      setError(errorMessage(err, 'Could not create your account. Try again.'));
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-2">
      <div className="flex flex-col justify-center px-4 py-12 sm:px-8 lg:px-16">
        <div className="mx-auto w-full max-w-sm">
          <Logo size="md" className="mb-10" />

          <h1 className="font-display text-2xl font-semibold text-ink-900">Create your account</h1>
          <p className="mt-2 text-sm text-ink-500">Free to start. No card, no sales call.</p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5" noValidate>
            {error && <Alert tone="error">{error}</Alert>}

            <Field label="Full name" required error={fieldErrors.name}>
              {(props) => (
                <Input {...props} autoComplete="name" autoFocus required
                  value={form.name} onChange={set('name')} placeholder="Your name" error={fieldErrors.name} />
              )}
            </Field>

            <Field label="Work email" required error={fieldErrors.email}>
              {(props) => (
                <Input {...props} type="email" autoComplete="email" required
                  value={form.email} onChange={set('email')} placeholder="you@company.com" error={fieldErrors.email} />
              )}
            </Field>

            <Field
              label="Password"
              required
              error={fieldErrors.password}
              hint={`At least ${MIN_PASSWORD} characters.`}
            >
              {(props) => (
                <Input {...props} type="password" autoComplete="new-password" required
                  value={form.password} onChange={set('password')} placeholder="••••••••" error={fieldErrors.password} />
              )}
            </Field>

            <Field label="Confirm password" required error={fieldErrors.confirm}>
              {(props) => (
                <Input {...props} type="password" autoComplete="new-password" required
                  value={form.confirm} onChange={set('confirm')} placeholder="••••••••" error={fieldErrors.confirm} />
              )}
            </Field>

            <Button type="submit" loading={loading} className="w-full py-3">
              {loading ? 'Creating account' : 'Create account'} {!loading && <ArrowRightIcon />}
            </Button>
          </form>

          <p className="mt-6 text-sm text-ink-500">
            Already have an account?{' '}
            <Link to="/login" className="font-medium text-cobalt-700 hover:underline">Sign in</Link>
          </p>
        </div>
      </div>

      <aside className="relative hidden border-l border-ink-100 bg-white lg:flex lg:flex-col lg:justify-center lg:px-16">
        <div className="pointer-events-none absolute inset-0 bg-dots opacity-40" aria-hidden="true" />
        <div className="relative max-w-md">
          <p className="eyebrow">Included on the free plan</p>
          <ul className="mt-5 space-y-3">
            {INCLUDED.map(item => (
              <li key={item} className="flex items-start gap-2.5 text-ink-700">
                <CheckIcon className="mt-1 flex-shrink-0 text-pass-600" />
                <span className="text-pretty">{item}</span>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-sm text-ink-500 text-pretty">
            {brand.name} publishes its full scoring and fairness method, including its limitations.
          </p>
          <Link to="/transparency" className="mt-3 inline-flex text-sm font-medium text-cobalt-700 hover:underline">
            Read the method →
          </Link>
        </div>
      </aside>
    </div>
  );
}
