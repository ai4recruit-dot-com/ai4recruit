// Privacy notice.
//
// A public, indexable page - the one part of the site a compliance reviewer,
// a customer, a candidate or an app store will look for and expect to find
// without an account. It carries its own SEO block and the help widget, like
// the other marketing pages.
//
// Written for the Digital Personal Data Protection Act, 2023 and the DPDP
// Rules, 2025: tailored for a B2B hiring software vendor licensing software to
// customer organisations (not a recruitment agency or shared SaaS job portal).
// Everything here is content: nothing on this page reads or writes account
// state, so it renders identically signed in or out.

import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import { Logo, MailIcon, ShieldIcon } from '../../components/ui/index.jsx';
import {
  PRIVACY_CONTACT, PRIVACY_REQUEST_PATH, PRIVACY_UPDATED, PROCESSORS,
} from '../../lib/privacy.js';

const CONTACT = PRIVACY_CONTACT;

// What the licensed software processes (on the customer's behalf) vs. what we
// collect directly as a software vendor.
const DATA = [
  {
    who: 'Candidates taking a customer\'s assessment',
    what: 'Name and email (entered by the customer\'s recruiter), a one-time code to verify the email, answers, code, photos of written work, scores and AI feedback. '
      + 'Where the customer enables camera proctoring: a webcam snapshot every 20 seconds and when something is flagged, and integrity flags (tab switches, copy and paste, no face or more than one face in view, fullscreen exits, sound-level warnings).',
    why: 'Processed by the customer\'s licensed software instance to verify the candidate, run the assessment, score it and report the result to that customer. Face detection runs only in the browser; audio is never recorded.',
  },
  {
    who: 'Job applicants submitting to a customer',
    what: 'Name, email, phone and the text of the resume, and what an AI model reads from it (education, roles, skills) with a screening score.',
    why: 'Processed within the customer\'s software deployment so that customer can screen applications for its own roles.',
  },
  {
    who: 'Offer and interview recipients',
    what: 'Name, email, the offer terms, the signature (typed or drawn) and the IP address it was signed from; interview invitations.',
    why: 'Processed for the customer to send and sign offer letters and facilitate interviews. Interviews are not recorded.',
  },
  {
    who: 'Software licensees (B2B customer accounts & administrators)',
    what: 'Name, work email, password (stored only as a hash), company, contact person, mobile, address, and the licence period. '
      + 'At sign-up or trial activation, hashed signals of the device, network and browser.',
    why: 'To issue and manage software licences, provision dedicated deployments, and prevent repeated trial abuse. Device and network signals are stored only as one-way hashes.',
  },
  {
    who: 'Anyone using the help widget or contacting support',
    what: 'Name, email and the message or chat.',
    why: 'To provide technical support and answer licensing enquiries. Kept for 90 days.',
  },
];

const RIGHTS = [
  ['A summary of your data', 'what we hold, how it is used, and who it has been shared with (s.11).'],
  ['Correction and erasure', 'have inaccurate data corrected or completed, and data erased when it is no longer needed (s.12).'],
  ['Withdraw consent', 'at any time, as easily as you gave it. Processing already done stays lawful; a running assessment ends.'],
  ['Grievance redressal', 'a complaint answered within 90 days at most (s.13).'],
  ['Nominate someone', 'to use these rights for you if you die or cannot act (s.14).'],
];

function Section({ n, title, children }) {
  return (
    <section aria-labelledby={`policy-${n}`}>
      <h2 id={`policy-${n}`} className="font-display text-lg font-semibold text-ink-900">
        {n}. {title}
      </h2>
      <div className="mt-2 space-y-3 text-ink-600 text-pretty">{children}</div>
    </section>
  );
}

export default function Privacy() {
  useSeo({
    title: 'Privacy Notice',
    description:
      `How ${brand.name} licenses hiring platform software, how personal data is handled under customer deployments, `
      + "and your rights under India's Digital Personal Data Protection Act, 2023.",
    path: '/privacy',
  });

  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-ink-100 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <Logo to="/" size="sm" />
          <nav className="flex items-center gap-4 text-sm">
            <Link to="/login" className="text-ink-600 hover:text-ink-900">Sign in</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="flex items-center gap-2 text-cobalt-600">
          <ShieldIcon />
          <p className="eyebrow !text-cobalt-600">Your privacy matters</p>
        </div>

        <h1 className="mt-3 font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900 sm:text-4xl">
          Privacy Notice
        </h1>
        <p className="mt-2 text-sm text-ink-400">Last updated: {PRIVACY_UPDATED}</p>

        <p className="mt-6 text-ink-600 text-pretty">
          {brand.name} develops and licenses <strong className="font-medium text-ink-800">hiring platform software</strong>{' '}
          to organisations. We do not operate a public job board, recruitment agency, or shared hiring marketplace, and we
          do not recruit, employ, or place candidates. This notice explains how personal data is handled through our licensed
          software and our vendor website, who is responsible for it, and the rights you have under the Digital Personal
          Data Protection Act, 2023 (DPDP Act) and the DPDP Rules, 2025.
        </p>

        <div className="mt-10 space-y-10">
          <Section n={1} title="Who is responsible">
            <p>
              For assessments, job applications, offers and interviews run on a licensed copy or dedicated deployment of our
              software, the <strong className="font-medium text-ink-800">customer organisation</strong> that licensed the
              software and invited you decides why and how your data is collected and used. That organisation is the Data
              Fiduciary, and its name is shown on your invitation and assessment page. {brand.name} only supplies the
              software (and, where contracted for support or managed hosting, acts strictly as a Data Processor on the
              customer&apos;s instructions).
            </p>
            <p>
              For B2B software licensing, customer account administration, billing, trial activation, and messages sent to
              our help desk, {brand.name} is the Data Fiduciary.
            </p>
            <p>
              Candidates should contact the customer organisation that invited them for decisions about their application.
              If you send a request or complaint to us regarding a customer&apos;s deployment, we will forward it to that
              customer organisation where appropriate.
            </p>
          </Section>

          <Section n={2} title="What the software processes and why">
            <div className="overflow-hidden rounded-card border border-ink-100 bg-white">
              {DATA.map(row => (
                <div key={row.who} className="border-b border-ink-100 p-4 text-sm last:border-b-0">
                  <p className="font-medium text-ink-900">{row.who}</p>
                  <p className="mt-1"><span className="text-ink-500">Data: </span>{row.what}</p>
                  <p className="mt-1"><span className="text-ink-500">Purpose: </span>{row.why}</p>
                </div>
              ))}
            </div>
            <p>
              The software processes only what these purposes require. We do not sell personal data, use it for advertising,
              cross-share candidate data between customers, or collect location. Candidates&apos; consent is captured on the
              assessment page before it starts, and job applicants&apos; on the application form; each consent is recorded
              with the time it was given.
            </p>
          </Section>

          <Section n={3} title="AI and automated marking">
            <p>
              Inside the licensed software, AI models mark written answers and code, and read and score resumes.
              Multiple-choice answers are marked against a fixed key. Scores are advisory tools generated for the customer
              organisation: a person at the customer organisation makes every hiring decision. To have a score reviewed by
              a person, contact the customer organisation or submit a request below.
            </p>
          </Section>

          <Section n={4} title="Who data is shared with">
            <p>
              Data processed in a customer&apos;s deployment is available only to that customer organisation and, depending
              on the customer&apos;s deployment setup, the infrastructure and service providers below under their respective
              data processing terms.
            </p>
            <div className="overflow-x-auto rounded-card border border-ink-100 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-ink-50 text-ink-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">Provider</th>
                    <th className="px-4 py-2 font-medium">What for</th>
                    <th className="px-4 py-2 font-medium">Where</th>
                  </tr>
                </thead>
                <tbody>
                  {PROCESSORS.map(([name, use, where]) => (
                    <tr key={name} className="border-t border-ink-100 align-top">
                      <td className="px-4 py-2 font-medium text-ink-800">{name}</td>
                      <td className="px-4 py-2">{use}</td>
                      <td className="px-4 py-2 whitespace-nowrap">{where}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Some of these process data outside India, as the DPDP Act allows (s.16), and never in a country the Central
              Government has restricted. We disclose data to authorities only when the law requires it.
            </p>
          </Section>

          <Section n={5} title="How long data is kept">
            <p>
              Assessment attempts, webcam snapshots and job applications are controlled and retained by the customer
              organisation for its hiring round, and are erased when the customer deletes the assessment or opening, when
              erasure is requested and instructed by the customer, or when the applicable licence retention period ends,
              whichever comes first. Verification codes expire in 10 minutes, and support messages after 90 days.
            </p>
          </Section>

          <Section n={6} title="Your rights">
            <ul className="space-y-2 rounded-card border border-ink-100 bg-white p-5">
              {RIGHTS.map(([right, rest]) => (
                <li key={right} className="flex gap-2.5 text-sm text-ink-700">
                  <span className="mt-0.5 flex-shrink-0 font-bold text-pass-600" aria-hidden="true">&#10003;</span>
                  <span className="text-pretty">
                    <strong className="font-medium text-ink-900">{right}</strong>: {rest}
                  </span>
                </li>
              ))}
            </ul>
            <p>
              Use our <Link to={PRIVACY_REQUEST_PATH} className="font-medium text-cobalt-700 hover:underline">personal data
              request form</Link>. We verify your identity with a code sent to your email, and reply within 90 days at the
              latest (or coordinate with the customer organisation where it acts as Data Fiduciary). You can also write to{' '}
              <a href={`mailto:${CONTACT.email}`} className="font-medium text-cobalt-700 hover:underline">{CONTACT.email}</a>.
              Please give accurate information and do not file false or frivolous complaints (s.15).
            </p>
          </Section>

          <Section n={7} title="Children">
            <p>
              Under the DPDP Act a child is anyone under 18. Our software is licensed for adult hiring workflows: candidates
              confirm they are 18 or older before an assessment starts. A child&apos;s data needs verifiable consent from a
              parent or guardian, and children are never monitored by camera. If we become aware of a child&apos;s data
              held without that consent in a system we manage, we erase it.
            </p>
          </Section>

          <Section n={8} title="Security">
            <p>
              Data travels only over encrypted connections (HTTPS), and databases are encrypted at rest by their providers.
              Passwords and verification codes are stored only as one-way hashes. Access is isolated by customer and role: a
              recruiter sees only their own organisation&apos;s candidates. Backups are kept for recovery.
            </p>
            <p>
              If a breach affects personal data for which we are responsible, we notify affected users and the Data
              Protection Board of India without delay, with what happened, what it may mean for you and what we are doing
              about it. For customer-controlled deployments, we notify the affected customer organisation promptly so it
              can meet its obligations.
            </p>
          </Section>

          <Section n={9} title="Cookies and browser storage">
            <p>
              We do not use advertising or analytics cookies. The software keeps sign-in tokens and in-progress assessments
              in browser local and session storage; these stay on your device. Fonts are loaded from Google Fonts and
              face-detection models from jsDelivr, which see your IP address when they serve them.
            </p>
          </Section>

          <Section n={10} title="Changes to this notice">
            <p>
              When this notice changes, the date above changes. A material change is shown to users before their next
              assessment or licence renewal.
            </p>
          </Section>

          <Section n={11} title={`${CONTACT.role} and complaints`}>
            <p>
              Questions, requests and complaints about personal data handled by {brand.name} go to our {CONTACT.role}. If
              we do not resolve your complaint, you can take it to the Data Protection Board of India.
            </p>
            <address className="rounded-card border border-ink-100 bg-white p-5 not-italic">
              <dl className="space-y-3 text-sm">
                <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                  <dt className="w-24 flex-shrink-0 text-ink-500">Email</dt>
                  <dd>
                    <a href={`mailto:${CONTACT.email}`} className="inline-flex items-center gap-1.5 font-medium text-cobalt-700 hover:underline">
                      <MailIcon /> {CONTACT.email}
                    </a>
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                  <dt className="w-24 flex-shrink-0 text-ink-500">Phone</dt>
                  <dd>
                    <a href={`tel:${CONTACT.phone}`} className="font-medium text-ink-900 hover:underline">{CONTACT.phone}</a>
                  </dd>
                </div>
                {CONTACT.address && (
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                    <dt className="w-24 flex-shrink-0 text-ink-500">Address</dt>
                    <dd className="text-ink-700 text-pretty">{CONTACT.address}</dd>
                  </div>
                )}
                <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                  <dt className="w-24 flex-shrink-0 text-ink-500">Online</dt>
                  <dd>
                    <Link to={PRIVACY_REQUEST_PATH} className="font-medium text-cobalt-700 hover:underline">Personal data request form</Link>
                  </dd>
                </div>
              </dl>
            </address>
          </Section>
        </div>
      </main>

      <footer className="border-t border-ink-100">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-8 text-sm text-ink-400 sm:px-6">
          <span>© {brand.copyrightYear} {brand.name}</span>
          <Link to="/" className="hover:text-ink-700">Home</Link>
          <Link to={PRIVACY_REQUEST_PATH} className="hover:text-ink-700">Data requests</Link>
        </div>
      </footer>

      <SupportWidget />
    </div>
  );
}
