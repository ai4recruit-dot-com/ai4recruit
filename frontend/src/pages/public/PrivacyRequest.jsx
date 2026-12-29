// The personal data request form (DPDP Act s.11-14, Rules r.14): a summary
// of one's data, correction, erasure, consent withdrawal, nomination, or a
// complaint. The email is proved with a code before the request is filed.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { privacyAPI, errorMessage } from '../../api.js';
import { useSeo } from '../../lib/seo.js';
import { brand } from '../../config/brand.js';
import { PRIVACY_CONTACT } from '../../lib/privacy.js';
import { getDeployment } from '../../lib/deployment.js';
import { Logo, Button, Alert, ShieldIcon } from '../../components/ui/index.jsx';

const TYPES = [
  ['access', 'A summary of my personal data', 'What is held about you, how it is used, and who it was shared with.'],
  ['correction', 'Correct or update my data', 'Tell us what is wrong or missing.'],
  ['erasure', 'Erase my data', 'Your assessment attempts, snapshots, applications and messages are deleted.'],
  ['withdraw-consent', 'Withdraw my consent', 'We stop processing and erase the data that relied on it.'],
  ['nomination', 'Nominate someone', 'A person who can use these rights for you if you die or cannot act.'],
  ['grievance', 'Make a complaint', 'About how your personal data was handled.'],
];

export default function PrivacyRequest() {
  useSeo({
    title: 'Personal data request',
    description: `Ask ${brand.name} for a summary of your personal data, or to correct or erase it, under the DPDP Act, 2023.`,
    path: '/privacy/request',
  });

  const [type, setType] = useState('access');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [details, setDetails] = useState('');
  const [nomineeName, setNomineeName] = useState('');
  const [nomineeEmail, setNomineeEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);

  async function sendCode(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await privacyAPI.requestCode(email.trim());
      setCodeSent(true);
    } catch (err) {
      setError(errorMessage(err, 'The code could not be sent.'));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await privacyAPI.submit({
        email: email.trim(), code: code.trim(), type, name, details, nomineeName, nomineeEmail,
      });
      setDone(res);
    } catch (err) {
      setError(errorMessage(err, 'The request could not be sent.'));
    } finally {
      setBusy(false);
    }
  }

  const needsDetails = type === 'correction' || type === 'grievance';

  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-ink-100 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <Logo to="/" size="sm" />
          <Link to="/privacy" className="text-sm text-ink-600 hover:text-ink-900">Privacy notice</Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <div className="flex items-center gap-2 text-cobalt-600">
          <ShieldIcon />
          <p className="eyebrow !text-cobalt-600">Your rights under the DPDP Act</p>
        </div>
        <h1 className="mt-3 font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900">Personal data request</h1>
        <p className="mt-3 text-ink-600 text-pretty">
          We confirm it is you with a code sent to your email, then reply to that address within 90 days at the latest.
          {/* On a client's address the client answers, so our own inbox is not offered. */}
          {!getDeployment() && (
            <>
              {' '}You can also write to{' '}
              <a href={`mailto:${PRIVACY_CONTACT.email}`} className="font-medium text-cobalt-700 hover:underline">{PRIVACY_CONTACT.email}</a>.
            </>
          )}
        </p>

        {done ? (
          <div className="card mt-8 space-y-2">
            <p className="font-display text-lg font-semibold text-ink-900">Request received</p>
            <p className="text-sm text-ink-600">
              Your reference is <strong className="text-ink-900">{done.id}</strong>. We have emailed it to you, and will reply by{' '}
              {new Date(done.dueBy).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })} at the latest.
            </p>
          </div>
        ) : (
          <form onSubmit={codeSent ? submit : sendCode} className="card mt-8 space-y-5">
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-ink-700">What would you like?</legend>
              <div className="space-y-2">
                {TYPES.map(([value, label, hint]) => (
                  <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${type === value ? 'border-cobalt-300 bg-cobalt-50/50' : 'border-ink-200 hover:bg-ink-50/60'}`}>
                    <input type="radio" name="type" value={value} checked={type === value} onChange={() => setType(value)} className="mt-1 accent-cobalt-600" />
                    <span className="text-sm">
                      <span className="font-medium text-ink-900">{label}</span>
                      <span className="block text-ink-500">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-ink-700">Your name</span>
                <input className="input w-full" value={name} onChange={e => setName(e.target.value)} maxLength={120} autoComplete="name" />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-ink-700">Email the data is under</span>
                <input
                  className="input w-full"
                  type="email"
                  required
                  value={email}
                  onChange={e => { setEmail(e.target.value); setCodeSent(false); setCode(''); }}
                  autoComplete="email"
                />
              </label>
            </div>

            {type === 'nomination' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-ink-700">Nominee's name</span>
                  <input className="input w-full" required value={nomineeName} onChange={e => setNomineeName(e.target.value)} maxLength={120} />
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-ink-700">Nominee's email</span>
                  <input className="input w-full" type="email" required value={nomineeEmail} onChange={e => setNomineeEmail(e.target.value)} />
                </label>
              </div>
            )}

            <label className="block">
              <span className="mb-1 block text-sm font-medium text-ink-700">
                Details {needsDetails ? '' : <span className="font-normal text-ink-400">(optional)</span>}
              </span>
              <textarea
                className="input min-h-[96px] w-full"
                required={needsDetails}
                value={details}
                onChange={e => setDetails(e.target.value)}
                maxLength={4000}
                placeholder={type === 'correction' ? 'What should be corrected, and to what?' : 'Anything that helps us find or understand your request, e.g. the company or job.'}
              />
            </label>

            {codeSent && (
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-ink-700">Code sent to {email.trim()}</span>
                <input
                  className="input w-40 tracking-[0.3em]"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
                  autoFocus
                />
              </label>
            )}

            {error && <Alert tone="error">{error}</Alert>}

            <Button type="submit" loading={busy} disabled={busy || !email.trim()} className="w-full">
              {codeSent ? 'Send request' : 'Email me a code'}
            </Button>
            {codeSent && (
              <button type="button" onClick={sendCode} disabled={busy} className="block w-full text-center text-sm text-cobalt-700 hover:underline">
                Send a new code
              </button>
            )}
          </form>
        )}
      </main>
    </div>
  );
}
