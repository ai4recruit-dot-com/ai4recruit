// Privacy notice.
//
// A public, indexable page - the one part of the site a compliance reviewer,
// a candidate or an app store will look for and expect to find without an
// account. It carries its own SEO block and the help widget, like the other
// marketing pages.
//
// Written for the Digital Personal Data Protection Act, 2023 and the DPDP
// Rules, 2025: an itemised list of what is collected and why (s.5, r.3), who
// it is shared with, how long it is kept, the rights a Data Principal has
// (s.11-14) and how to use them, and who answers grievances (s.8(10), r.9).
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

// What is collected, from whom, and why. Kept as a table: it is what people
// come to this page to check.
const DATA = [
  {
    who: 'Candidates taking an assessment',
    what: 'Name and email (from the recruiter\'s invitation), a one-time code to verify the email, answers, code, photos of written work, scores and AI feedback. '
      + 'On camera-proctored assessments: a webcam snapshot every 20 seconds and when something is flagged, and integrity flags (tab switches, copy and paste, no face or more than one face in view, fullscreen exits, sound-level warnings).',
    why: 'To verify the candidate, run the assessment, mark it and report the result to the hiring company. Face detection runs only in the browser; audio is never recorded.',
  },
  {
    who: 'Job applicants',
    what: 'Name, email, phone and the text of the resume, and what an AI model reads from it (education, roles, skills) with a screening score.',
    why: 'To let the hiring company screen applications for the job applied to.',
  },
  {
    who: 'Offer and interview recipients',
    what: 'Name, email, the offer terms, the signature (typed or drawn) and the IP address it was signed from; interview invitations.',
    why: 'To send and sign offer letters and to run interviews. Interviews are not recorded.',
  },
  {
    who: 'Recruiters (account holders)',
    what: 'Name, work email, password (stored only as a hash), company, contact person, mobile, address, GSTIN and PAN if given, plan and invoices. '
      + 'At sign-up, hashed signals of the device, network and browser.',
    why: 'To run the account, bill it and issue tax invoices, and to stop repeated free trials. The signals are stored only as one-way hashes.',
  },
  {
    who: 'Anyone using the help widget',
    what: 'Name, email and the message or chat.',
    why: 'To answer the question. Kept for 90 days.',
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
      `How ${brand.name} collects, uses, shares and protects personal data, and the rights you have under `
      + "India's Digital Personal Data Protection Act, 2023.",
    path: '/privacy',
  });

  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-ink-100 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <Logo to="/" size="sm" />
          <nav className="flex items-center gap-4 text-sm">
            <Link to="/pricing" className="text-ink-600 hover:text-ink-900">Pricing</Link>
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
          {brand.name} is a hiring platform run by ai4sees. This notice explains what personal data the platform
          collects, why, who it is shared with, how long it is kept, and the rights you have under the Digital
          Personal Data Protection Act, 2023 (DPDP Act) and the DPDP Rules, 2025.
        </p>

        <div className="mt-10 space-y-10">
          <Section n={1} title="Who is responsible">
            <p>
              For assessments, job applications, offers and interviews, the <strong className="font-medium text-ink-800">hiring
              company</strong> that invited you decides why and how your data is used: it is the Data Fiduciary, and{' '}
              {brand.name} processes the data on its behalf. Its name is shown on the invitation and on the assessment page.
            </p>
            <p>
              For recruiter accounts, billing, and messages sent to our help desk, {brand.name} (ai4sees) is the Data Fiduciary.
            </p>
            <p>
              Either way, you can send any request or complaint to us; where the hiring company has to act, we pass it on and
              follow it up.
            </p>
          </Section>

          <Section n={2} title="What we collect and why">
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
              We collect only what these purposes need. We do not sell personal data, use it for advertising, or collect
              location. Candidates' consent is asked for on the assessment page before it starts, and job applicants' on the
              application form; each consent is recorded with the time it was given.
            </p>
          </Section>

          <Section n={3} title="AI and automated marking">
            <p>
              AI models mark written answers and code, and read and score resumes. Multiple-choice answers are marked against
              a fixed key. Scores are advice for the hiring company: a person there makes every hiring decision. To have a
              score reviewed by a person, use the request form below.
            </p>
          </Section>

          <Section n={4} title="Who we share it with">
            <p>
              With the hiring company concerned, and with the service providers below, only to run the platform and
              under their data processing terms.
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

          <Section n={5} title="How long we keep it">
            <p>
              Assessment attempts, webcam snapshots and job applications are kept while the hiring company needs them for the
              hiring round, and are erased when it deletes the assessment or opening, when you ask us to erase them, or when
              our retention period ends, whichever comes first. Verification codes expire in 10 minutes, help-desk messages
              after 90 days. Invoices are kept for as long as tax law requires.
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
              request form</Link>. We confirm it is you with a code sent to your email, and reply within 90 days at the latest,
              usually much sooner. You can also write to{' '}
              <a href={`mailto:${CONTACT.email}`} className="font-medium text-cobalt-700 hover:underline">{CONTACT.email}</a>.
              Please give accurate information and do not file false or frivolous complaints (s.15).
            </p>
          </Section>

          <Section n={7} title="Children">
            <p>
              Under the DPDP Act a child is anyone under 18. The platform is for adults: candidates confirm they are 18 or
              older before an assessment starts. A child's data needs verifiable consent from a parent or guardian, and
              children are never monitored by camera. If we learn we hold a child's data without that consent, we erase it.
            </p>
          </Section>

          <Section n={8} title="Security">
            <p>
              Data travels only over encrypted connections (HTTPS), and the database is encrypted at rest by its provider.
              Passwords and verification codes are stored only as one-way hashes. Access is limited by role: a recruiter sees
              only their own candidates. Backups are kept for recovery.
            </p>
            <p>
              If a breach affects your data, we tell you and the Data Protection Board of India without delay, with what
              happened, what it may mean for you and what we are doing about it.
            </p>
          </Section>

          <Section n={9} title="Cookies and browser storage">
            <p>
              We do not use advertising or analytics cookies. The site keeps your sign-in and an in-progress assessment in
              your browser's local and session storage; these stay on your device. Fonts are loaded from Google Fonts and
              face-detection models from jsDelivr, which see your IP address when they serve them.
            </p>
          </Section>

          <Section n={10} title="Changes to this notice">
            <p>
              When this notice changes, the date above changes. A material change is shown to candidates before their next
              assessment.
            </p>
          </Section>

          <Section n={11} title={`${CONTACT.role} and complaints`}>
            <p>
              Questions, requests and complaints about personal data go to our {CONTACT.role}. If we do not resolve your
              complaint, you can take it to the Data Protection Board of India.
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
                <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                  <dt className="w-24 flex-shrink-0 text-ink-500">Address</dt>
                  <dd className="text-ink-700 text-pretty">{CONTACT.address}</dd>
                </div>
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
          <Link to="/pricing" className="hover:text-ink-700">Pricing</Link>
          <Link to={PRIVACY_REQUEST_PATH} className="hover:text-ink-700">Data requests</Link>
        </div>
      </footer>

      <SupportWidget />
    </div>
  );
}
