import { useRef, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { authAPI, errorMessage } from '../../api.js';
import { saveAuth, isLoggedIn } from '../../lib/auth.js';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';
import { useToast } from '../../lib/toast.jsx';
import { deviceFingerprint } from '../../lib/deviceId.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import { Logo, Button, Field, Input, Textarea, Alert, ArrowRightIcon, CheckIcon, PasswordInput } from '../../components/ui/index.jsx';

// Billing identity is collected here rather than chased later, because the
// first invoice is issued the moment someone upgrades - and an invoice with no
// address, no GSTIN and no one to contact is not a document anybody can file.
//
// PAN and GST are optional: plenty of small companies have one, neither, or
// only the other, and blocking a signup on a number the person may not have is
// a worse trade than an invoice line that is occasionally blank. Everything
// here is editable afterwards in Settings.
//
// The server treats every one of these as optional (backend/lib/customer.js),
// so what is required is a decision this form makes, not a contract change.

const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

const clean = (value) => String(value || '').replace(/[\s-]/g, '').toUpperCase();

const MIN_PASSWORD = 8;

const INCLUDED = [
  'AI-generated questions for your role',
  'Timed, proctored browser assessments',
  'Per-topic scores with explanations',
  'PDF candidate reports',
];

export default function Signup() {
  const navigate = useNavigate();
  const toast = useToast();
  // The form is long enough that the submit button and the first invalid field
  // are rarely on screen together, so the ref is how we get the person back to
  // whatever they need to fix.
  const formRef = useRef(null);
  // Already signed in? The form cannot do anything useful, so hand them to
  // their dashboard instead of showing it. Read once: it only has to be true
  // on arrival.
  const [alreadySignedIn] = useState(() => isLoggedIn());

  useEffect(() => {
    if (alreadySignedIn) navigate('/recruiter', { replace: true });
  }, [alreadySignedIn, navigate]);

  useSeo({
    title: 'Create an account',
    description:
      `Start with three free assessments. ${brand.name} generates role-specific technical assessments, `
      + 'runs them proctored in the browser, and returns a score with the evidence behind it.',
    path: '/signup',
  });

  const [form, setForm] = useState({
    name: '', email: '', password: '', confirm: '',
    companyName: '', contactPerson: '', mobile: '', companyAddress: '', gstin: '', pan: '',
  });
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

    // Billing identity. Checked here as well as on the server so a typo is
    // caught before the request, not after it.
    if (form.companyName.trim().length < 2) errors.companyName = 'Enter the company being billed.';
    if (form.mobile.replace(/\D/g, '').length < 7) errors.mobile = 'Enter a reachable mobile number.';
    if (form.companyAddress.trim().length < 10) errors.companyAddress = 'Enter the full billing address.';
    if (form.pan && !PAN_PATTERN.test(clean(form.pan))) errors.pan = 'PAN looks like ABCDE1234F.';
    if (form.gstin && !GSTIN_PATTERN.test(clean(form.gstin))) errors.gstin = 'GST number looks like 29ABCDE1234F1Z5.';

    return errors;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const errors = validate();
    setFieldErrors(errors);

    if (Object.keys(errors).length) {
      const count = Object.keys(errors).length;
      // One problem is worth naming; several are not worth listing in a toast,
      // so it says how many and the fields themselves carry the detail.
      toast.error(count === 1
        ? Object.values(errors)[0]
        : `${count} fields need attention - the first one is highlighted.`);

      // Focus, and scroll, the first field that is actually marked invalid.
      // Queried from the DOM rather than mapped from the error keys: the
      // rendered order is the order the person reads in, and it stays correct
      // if a field is ever moved.
      requestAnimationFrame(() => {
        const first = formRef.current?.querySelector('.input-error');
        if (first) {
          first.focus({ preventScroll: true });
          first.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
      return;
    }

    setLoading(true);
    try {
      const data = await authAPI.signup({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        companyName: form.companyName.trim(),
        // Defaulted rather than demanded: on a one-person account the contact
        // person is the person signing up, and asking twice is friction.
        contactPerson: form.contactPerson.trim() || form.name.trim(),
        mobile: form.mobile.trim(),
        companyAddress: form.companyAddress.trim(),
        // Sent only when filled in, so the server's optional-means-absent
        // handling applies and nothing is stored as an empty string.
        ...(form.gstin.trim() ? { gstin: clean(form.gstin) } : {}),
        ...(form.pan.trim() ? { pan: clean(form.pan) } : {}),
        // Which browser this is, so a five-day trial cannot be had five
        // times over by changing the email address. See lib/deviceId.js
        // for what this is and, more importantly, what it is not.
        deviceFingerprint: deviceFingerprint(),
      });
      saveAuth(data.token, data.user);
      // The account was created either way; only the trial was withheld.
      // Said here rather than left to be discovered at the first refusal.
      if (data.trialRefused) {
        toast.info(data.trialMessage || 'A free trial has already been used. Choose a plan to begin.');
      } else if (data.trial?.daysRemaining) {
        toast.success(`Your ${data.trial.daysRemaining}-day free trial has started.`);
      }
      navigate('/recruiter', { replace: true });
    } catch (err) {
      const message = errorMessage(err, 'Could not create your account. Try again.');
      // Both: the toast is seen from wherever the button was pressed, and the
      // inline alert is still there when they scroll back up to the form.
      setError(message);
      toast.error(message);
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
      <div className="flex flex-col justify-center px-4 py-12 sm:px-8 lg:px-14 xl:px-16">
        <div className="mx-auto w-full max-w-[27rem]">
          <Logo size="md" className="mb-10" />

          <h1 className="font-display text-2xl font-semibold text-ink-900">Create your account</h1>
          <p className="mt-2 text-sm text-ink-500">Free to start. No card, no sales call.</p>

          <form ref={formRef} onSubmit={handleSubmit} className="mt-8 space-y-5" noValidate>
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
                <PasswordInput {...props} autoComplete="new-password" required
 value={form.password} onChange={set('password')} placeholder="••••••••" error={fieldErrors.password} />
              )}
            </Field>

            <Field label="Confirm password" required error={fieldErrors.confirm}>
              {(props) => (
                <PasswordInput {...props} autoComplete="new-password" required
 value={form.confirm} onChange={set('confirm')} placeholder="••••••••" error={fieldErrors.confirm} />
              )}
            </Field>

            <div className="border-t border-ink-100 pt-5">
              <h2 className="font-display text-base font-semibold text-ink-900">Billing details</h2>
              <p className="mt-1 text-sm text-ink-500 text-pretty">
                These appear on your invoices. You can change any of them later in Settings.
              </p>
            </div>

            <Field label="Company name" required error={fieldErrors.companyName}>
              {(props) => (
                <Input {...props} autoComplete="organization" required
                  value={form.companyName} onChange={set('companyName')}
                  placeholder="Acme Pvt Ltd" error={fieldErrors.companyName} />
              )}
            </Field>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Contact person" hint="Defaults to your name." error={fieldErrors.contactPerson}>
                {(props) => (
                  <Input {...props} autoComplete="name"
                    value={form.contactPerson} onChange={set('contactPerson')}
                    placeholder="Who to address invoices to" error={fieldErrors.contactPerson} />
                )}
              </Field>

              <Field label="Mobile number" required error={fieldErrors.mobile}>
                {(props) => (
                  <Input {...props} type="tel" inputMode="tel" autoComplete="tel" required
                    value={form.mobile} onChange={set('mobile')}
                    placeholder="+91 98765 43210" error={fieldErrors.mobile} />
                )}
              </Field>
            </div>

            <Field label="Company address" required error={fieldErrors.companyAddress}>
              {(props) => (
                <Textarea {...props} rows={3} autoComplete="street-address" required
                  value={form.companyAddress} onChange={set('companyAddress')}
                  placeholder={'Street, city, state and PIN code'} error={fieldErrors.companyAddress} />
              )}
            </Field>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="GST number" hint="Optional." error={fieldErrors.gstin}>
                {(props) => (
                  <Input {...props} autoCapitalize="characters" spellCheck={false}
                    value={form.gstin} onChange={set('gstin')}
                    placeholder="29ABCDE1234F1Z5" error={fieldErrors.gstin} />
                )}
              </Field>

              <Field label="PAN" hint="Optional." error={fieldErrors.pan}>
                {(props) => (
                  <Input {...props} autoCapitalize="characters" spellCheck={false}
                    value={form.pan} onChange={set('pan')}
                    placeholder="ABCDE1234F" error={fieldErrors.pan} />
                )}
              </Field>
            </div>

            <Button type="submit" loading={loading} className="w-full py-3">
              {loading ? 'Creating account' : 'Create account'} {!loading && <ArrowRightIcon />}
            </Button>

            <p className="text-xs text-ink-400 text-pretty">
              Your details are used to run your account and to issue invoices. To stop repeated free trials, we also keep
              one-way hashes of your device, network and browser. See our{' '}
              <Link to="/privacy" className="font-medium text-ink-500 underline hover:text-ink-700">
                privacy notice
              </Link>.
            </p>
          </form>

          <p className="mt-6 text-sm text-ink-500">
            Already have an account?{' '}
            <Link to="/login" className="font-medium text-cobalt-700 hover:underline">Sign in</Link>
          </p>
        </div>
      </div>

      <aside className="relative hidden border-l border-ink-100 bg-white lg:flex lg:flex-col lg:justify-center lg:px-14 xl:px-20">
        <div className="pointer-events-none absolute inset-0 bg-dots opacity-40" aria-hidden="true" />
        {/* A soft anchor behind the panel, so the column has depth rather than
            being a flat white half. */}
        <div
          className="pointer-events-none absolute -right-24 top-1/2 h-[26rem] w-[26rem] -translate-y-1/2 rounded-full bg-cobalt-400/10 blur-3xl"
          aria-hidden="true"
        />

        <div className="relative max-w-md">
          <p className="eyebrow">Start free</p>
          <p className="mt-4 font-display text-2xl font-semibold leading-snug tracking-[-0.02em] text-ink-900 text-balance">
            Know more before you interview.
          </p>
          <p className="mt-3 text-ink-600 text-pretty">
            Create role-specific assessments, run them proctored in the browser, and shortlist on
            evidence rather than a CV.
          </p>

          <div className="mt-8 border-t border-ink-100 pt-6">
            <p className="font-mono text-2xs font-semibold uppercase tracking-eyebrow text-ink-400">
              Included on the free plan
            </p>
            <ul className="mt-4 space-y-3">
              {INCLUDED.map(item => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-ink-700">
                  <CheckIcon className="mt-0.5 flex-shrink-0 text-pass-600" />
                  <span className="text-pretty">{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <p className="mt-8 text-sm text-ink-500 text-pretty">
            No card required. {brand.name} publishes its full scoring and fairness method, including
            its limitations.
          </p>
          <Link to="/privacy" className="mt-3 inline-flex text-sm font-medium text-cobalt-700 hover:underline">
            Read our privacy policy →
          </Link>
        </div>
      </aside>

      {/* Public page - the same help the landing page offers. */}
      <SupportWidget />
    </div>
  );
}
