// Privacy policy.
//
// A public, indexable page - the one part of the site a compliance reviewer,
// a candidate or an app store will look for and expect to find without an
// account. It carries its own SEO block and the help widget, like the other
// marketing pages.
//
// The text is the policy as supplied, with the product named AI4RECRUIT.
// Everything here is content: nothing on this page reads or writes account
// state, so it renders identically signed in or out.

import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import { Logo, MailIcon, ShieldIcon } from '../../components/ui/index.jsx';

const LAST_UPDATED = 'January 2024';

const CONTACT = {
  email: 'ai4recruit@ai4sees.com',
  phone: '8867583329',
  address:
    'No. 30, 2nd Floor, 1st Main Bannerghatta Main Road, Opp. Gopalan Innovation Mall, '
    + 'BHCS Layout, BTM 2nd Stage, Bengaluru - 560076',
};

// The rights list is called out separately from the prose it belongs to: it is
// the part people actually come to this page to check.
const RIGHTS = [
  ['Right to Access', 'your personal data'],
  ['Right to Correction', 'of inaccurate data'],
  ['Right to Erasure', 'when data is no longer needed'],
  ['Right to Data Portability', 'in machine-readable format'],
  ['Right to Withdraw Consent', 'anytime'],
  ['Right to Grievance Redressal', ''],
];

const SECTIONS = [
  {
    n: 1,
    title: 'Information We Collect',
    body: 'We collect personal information (name, email, contact details), usage data (IP addresses, '
      + 'browser types), and course data (progress, quiz results) to provide and improve our services.',
  },
  {
    n: 2,
    title: 'How We Use Your Information',
    body: 'Your information helps us deliver services, personalize learning experiences, send important '
      + 'updates, improve our platform, and process payments securely.',
  },
  {
    n: 3,
    title: 'Sharing Your Information',
    body: 'We never sell your data. We may share it with trusted service providers, for legal compliance, '
      + 'or during business transfers. All partners are contractually obligated to protect your information.',
  },
  {
    n: 4,
    title: 'Your Rights Under Indian Law',
    body: 'Under DPDP Act 2023, you have the right to access, correct, delete, or transfer your data. '
      + 'You can withdraw consent or lodge grievances anytime.',
    rights: true,
  },
  {
    n: 5,
    title: 'Data Security',
    body: 'We use encryption, access controls, and regular security audits to protect your data from '
      + 'unauthorized access or disclosure.',
  },
  {
    n: 6,
    title: 'Data Retention',
    body: 'We keep your data only as long as needed for the purposes outlined, including legal compliance '
      + 'and dispute resolution.',
  },
  {
    n: 7,
    title: 'Cookies & Tracking',
    body: 'We use cookies to enhance your experience. You can control cookie preferences through your '
      + 'browser settings.',
  },
  {
    n: 8,
    title: 'Cross-border Data Transfers',
    body: 'Your data may be transferred outside India but will always be protected according to this policy '
      + 'and applicable laws.',
  },
  {
    n: 9,
    title: 'Third-Party Links',
    body: 'Our platform may link to external sites. Please review their privacy policies before sharing '
      + 'your information.',
  },
  {
    n: 10,
    title: "Children's Privacy",
    body: 'Our services are not for children under 13. We will delete any child’s data if discovered.',
  },
  {
    n: 11,
    title: 'Changes to This Policy',
    body: 'We may update this policy periodically. Check back for any changes to our practices.',
  },
  {
    n: 12,
    title: 'Grievance Redressal',
    body: 'For questions or complaints, contact our Grievance Officer.',
    grievance: true,
  },
];

export default function Privacy() {
  useSeo({
    title: 'Privacy Policy',
    description:
      `How ${brand.name} collects, uses, shares and protects personal data, and the rights you have under `
      + "India's Digital Personal Data Protection Act, 2023 and the Information Technology Act, 2000.",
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
          Privacy Policy
        </h1>
        <p className="mt-2 text-sm text-ink-400">Last updated: {LAST_UPDATED}</p>

        <p className="mt-6 text-ink-600 text-pretty">
          {brand.name} is committed to protecting the privacy of its users and ensuring the
          confidentiality of personal data collected through our platform. This Privacy Policy outlines
          how we collect, use, share, and protect your personal information in compliance with the
          Information Technology Act, 2000, and the Digital Personal Data Protection Act (DPDP), 2023.
        </p>

        <div className="mt-10 space-y-8">
          {SECTIONS.map(section => (
            <section key={section.n} aria-labelledby={`policy-${section.n}`}>
              <h2
                id={`policy-${section.n}`}
                className="font-display text-lg font-semibold text-ink-900"
              >
                {section.n}. {section.title}
              </h2>
              <p className="mt-2 text-ink-600 text-pretty">{section.body}</p>

              {section.rights && (
                <>
                  <ul className="mt-4 space-y-2 rounded-card border border-ink-100 bg-white p-5">
                    {RIGHTS.map(([right, rest]) => (
                      <li key={right} className="flex gap-2.5 text-sm text-ink-700">
                        <span className="mt-0.5 flex-shrink-0 font-bold text-pass-600" aria-hidden="true">
                          &#10003;
                        </span>
                        <span className="text-pretty">
                          <strong className="font-medium text-ink-900">{right}</strong>
                          {rest ? ` ${rest}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-sm text-ink-600">
                    To exercise these rights, contact us at{' '}
                    <a href={`mailto:${CONTACT.email}`} className="font-medium text-cobalt-700 hover:underline">
                      {CONTACT.email}
                    </a>
                  </p>
                </>
              )}

              {section.grievance && (
                <address className="mt-4 rounded-card border border-ink-100 bg-white p-5 not-italic">
                  <dl className="space-y-3 text-sm">
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                      <dt className="w-24 flex-shrink-0 text-ink-500">Email</dt>
                      <dd>
                        <a
                          href={`mailto:${CONTACT.email}`}
                          className="inline-flex items-center gap-1.5 font-medium text-cobalt-700 hover:underline"
                        >
                          <MailIcon /> {CONTACT.email}
                        </a>
                      </dd>
                    </div>
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                      <dt className="w-24 flex-shrink-0 text-ink-500">Phone</dt>
                      <dd>
                        <a href={`tel:${CONTACT.phone}`} className="font-medium text-ink-900 hover:underline">
                          {CONTACT.phone}
                        </a>
                      </dd>
                    </div>
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                      <dt className="w-24 flex-shrink-0 text-ink-500">Address</dt>
                      <dd className="text-ink-700 text-pretty">{CONTACT.address}</dd>
                    </div>
                  </dl>
                </address>
              )}
            </section>
          ))}
        </div>
      </main>

      <footer className="border-t border-ink-100">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-8 text-sm text-ink-400 sm:px-6">
          <span>© {brand.copyrightYear} {brand.name}</span>
          <Link to="/" className="hover:text-ink-700">Home</Link>
          <Link to="/pricing" className="hover:text-ink-700">Pricing</Link>
        </div>
      </footer>

      <SupportWidget />
    </div>
  );
}
