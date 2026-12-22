import { useRef, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { authAPI, errorMessage } from '../../api.js';
import { saveAuth, isLoggedIn } from '../../lib/auth.js';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';
import { useToast } from '../../lib/toast.jsx';
import { deviceFingerprint } from '../../lib/deviceId.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import AuthLayout, { AUTH_SUBMIT_CLASS } from '../../components/auth/AuthLayout.jsx';
import { Button, Field, Input, Textarea, Alert, ArrowRightIcon, CheckIcon, PasswordInput } from '../../components/ui/index.jsx';

// Company details are collected here rather than chased later: who the
// account hires for, who to contact about the licence and how to reach them.
// Everything here is editable afterwards in Settings.
//
// The server treats every one of these as optional (backend/lib/customer.js),
// so what is required is a decision this form makes, not a contract change.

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
      `Create your ${brand.name} workspace. ${brand.name} generates role-specific technical assessments, `
      + 'runs them proctored in the browser, and returns a score with the evidence behind it.',
    path: '/signup',
  });

  const [form, setForm] = useState({
    name: '', email: '', password: '', confirm: '',
    companyName: '', contactPerson: '', mobile: '', companyAddress: '',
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

    // Company details. Checked here as well as on the server so a typo is
    // caught before the request, not after it.
    if (form.companyName.trim().length < 2) errors.companyName = 'Enter your company name.';
    if (form.mobile.replace(/\D/g, '').length < 7) errors.mobile = 'Enter a reachable mobile number.';
    if (form.companyAddress.trim().length < 10) errors.companyAddress = 'Enter the full company address.';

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
        // Which browser this is, so a five-day trial cannot be had five
        // times over by changing the email address. See lib/deviceId.js
        // for what this is and, more importantly, what it is not.
        deviceFingerprint: deviceFingerprint(),
      });
      saveAuth(data.token, data.user);
      // The account was created either way; only the trial was withheld.
      // Said here rather than left to be discovered at the first refusal.
      if (data.trialRefused) {
        toast.info(data.trialMessage || 'A free trial has already been used. Contact us for a licence to begin.');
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
    <AuthLayout
      wide
      title="Create your workspace"
      subtitle="Set up your hiring workspace in a minute. Your first assessment can go out today."
      panel={{
        eyebrow: 'Get started',
        heading: 'Know more before you interview.',
        body: 'Create role-specific assessments, run them proctored in the browser, and shortlist on evidence rather than a CV.',
        points: INCLUDED.map(text => ({ Icon: CheckIcon, text })),
      }}
      footer={(
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-cobalt-700 hover:underline">Sign in</Link>
        </>
      )}
    >
          <form ref={formRef} onSubmit={handleSubmit} className="space-y-5" noValidate>
            {error && <Alert tone="error">{error}</Alert>}

            <SectionLabel step="1" title="Your account" />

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

            <div className="pt-3">
              <SectionLabel
                step="2"
                title="Company details"
                hint="Who you hire for and how to reach you. You can change any of them later in Settings."
              />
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
                    placeholder="Who we should contact" error={fieldErrors.contactPerson} />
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

            <Button type="submit" loading={loading} className={AUTH_SUBMIT_CLASS}>
              {loading ? 'Creating account' : 'Create account'} {!loading && <ArrowRightIcon />}
            </Button>

            <p className="text-xs text-ink-400 text-pretty">
              Your details are used to run your account and its licence. To stop repeated free trials, we also keep
              one-way hashes of your device, network and browser. See our{' '}
              <Link to="/privacy" className="font-medium text-ink-500 underline hover:text-ink-700">
                privacy notice
              </Link>.
            </p>
          </form>

      {/* Public page - the same help the landing page offers. */}
      <SupportWidget />
    </AuthLayout>
  );
}

/* A numbered heading that splits the long form into two short ones. */
function SectionLabel({ step, title, hint }) {
  return (
    <div className="flex items-start gap-3">
      <span className="grid h-6 w-6 flex-shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#00B4FF] to-cobalt-600 font-mono text-2xs font-semibold text-white">
        {step}
      </span>
      <div>
        <h2 className="font-display text-base font-semibold text-ink-900">{title}</h2>
        {hint && <p className="mt-0.5 text-sm text-ink-500 text-pretty">{hint}</p>}
      </div>
    </div>
  );
}
