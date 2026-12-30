import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { hasValidSession } from '../../api.js';
import { getDeployment } from '../../lib/deployment.js';
import { useSeo, breadcrumbJsonLd } from '../../lib/seo.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import {
  Logo, ArrowRightIcon, BriefcaseIcon, ClipboardIcon, VideoIcon, FileTextIcon,
  CheckIcon, ShieldIcon, CameraIcon, ClockIcon, MailIcon, WindowIcon,
} from '../../components/ui/index.jsx';

/*
 * The home page of a client domain, e.g. https://www.example.com/campus-recruit.
 *
 * It replaces our marketing page there: a student who lands from Google sees
 * the client's name and logo, what the hiring process looks like, and how to
 * prepare for the assessment. Candidates arrive at their own pages through
 * emailed links; recruiters sign in from the small link at the top.
 */

const DEFAULT_ACCENT = '#1F3AE0';

/** White or ink text, whichever reads better on the client's colour. */
function onColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return '#FFFFFF';
  const n = parseInt(m[1], 16);
  const channel = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  return lum > 0.45 ? '#14181F' : '#FFFFFF';
}

/** "#1f3ae0" + 0.08 -> "rgba(31, 58, 224, 0.08)" for tints. */
function tint(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const n = parseInt(m ? m[1] : DEFAULT_ACCENT.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const STEPS = [
  {
    Icon: BriefcaseIcon,
    title: 'Apply',
    body: 'Send your resume through the role\'s apply link. It goes straight to the hiring team, who read every application.',
  },
  {
    Icon: ClipboardIcon,
    title: 'Online assessment',
    body: 'Shortlisted candidates get an email with a personal link to an assessment built for the role, taken in the browser.',
  },
  {
    Icon: VideoIcon,
    title: 'Interview',
    body: 'Meet the team in a live video interview, with a shared code editor where the role needs one. Nothing to install.',
  },
  {
    Icon: FileTextIcon,
    title: 'Offer',
    body: 'Successful candidates receive their offer letter here and can review and sign it online.',
  },
];

const PREP = [
  { Icon: WindowIcon, text: 'Use a laptop or desktop with an up-to-date Chrome, Edge or Firefox. Phones are not supported for assessments.' },
  { Icon: CameraIcon, text: 'Allow the camera and microphone when the page asks. The assessment is proctored, and a blocked camera stops it from starting.' },
  { Icon: ClockIcon, text: 'Set aside the time shown in your invitation. You have one attempt, and the timer keeps running once you begin.' },
  { Icon: MailIcon, text: 'Open the link from your invitation email. You confirm it is you with a one-time code sent to the same address.' },
];

export default function DeploymentHome() {
  const d = getDeployment();
  const name = brand.name;
  const section = d?.sectionName || brand.sectionName || 'Careers';
  const accent = brand.primaryColor || DEFAULT_ACCENT;
  const accentText = onColor(accent);
  const signedIn = hasValidSession();

  const headline = d?.landing?.headline || `Start your career at ${name}`;
  const intro = d?.landing?.intro
    || `${name} runs its ${section.toLowerCase()} programme on this page. Apply for a role, take your online assessment and move through interviews to an offer, all in one place.`;
  const title = d?.seo?.title || `${section} | ${name}`;
  const description = d?.seo?.description
    || `${section} at ${name}: how the hiring process works, how to prepare for your online assessment, and where to sign in.`;

  const jsonLd = useMemo(() => {
    if (!d) return null;
    const home = `${d.publicUrl}/`;
    const siteHome = `${d.origin}/`;
    const { '@context': _ctx, ...crumbs } = breadcrumbJsonLd(
      d.basePath === '/'
        ? [{ name, url: siteHome }]
        : [{ name, url: siteHome }, { name: section, url: home }],
    );
    return {
      '@context': 'https://schema.org',
      '@graph': [
        crumbs,
        {
          '@type': 'WebPage',
          '@id': `${home}#webpage`,
          url: home,
          name: title,
          description,
          inLanguage: 'en-IN',
          isPartOf: { '@type': 'WebSite', url: siteHome, name },
          publisher: {
            '@type': 'Organization',
            name,
            url: siteHome,
            ...(brand.logoUrl ? { logo: brand.logoUrl } : {}),
          },
        },
      ],
    };
  }, [d, name, section, title, description]);

  useSeo({ title, description, path: '/', jsonLd });

  const primaryBtn = {
    backgroundColor: accent,
    color: accentText,
  };

  return (
    <div className="min-h-screen bg-paper text-ink-900">
      {/* ── Top bar ── */}
      <header className="sticky top-0 z-30 border-b border-ink-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl 2xl:max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <Logo to="/" size="md" />
          <nav className="flex items-center gap-1 text-sm">
            <a href="#process" className="hidden rounded-lg px-3 py-2 text-ink-600 hover:bg-ink-50 hover:text-ink-900 sm:inline-flex">
              How it works
            </a>
            <a href="#prepare" className="hidden rounded-lg px-3 py-2 text-ink-600 hover:bg-ink-50 hover:text-ink-900 sm:inline-flex">
              Assessment tips
            </a>
            {signedIn ? (
              <Link to="/recruiter" className="ml-1 inline-flex items-center gap-1.5 rounded-lg border border-ink-200 px-3 py-1.5 font-medium text-ink-700 hover:border-ink-300 hover:bg-ink-50">
                Dashboard <ArrowRightIcon className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <Link to="/login" className="ml-1 rounded-lg px-3 py-1.5 text-ink-500 hover:text-ink-900">
                Recruiter log in
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main>
        {/* ── Hero ── */}
        <section className="relative overflow-hidden border-b border-ink-100">
          <div
            className="pointer-events-none absolute inset-0"
            style={{ background: `radial-gradient(1100px 420px at 15% -10%, ${tint(accent, 0.12)}, transparent 70%), radial-gradient(800px 360px at 100% 0%, ${tint(accent, 0.06)}, transparent 70%)` }}
            aria-hidden="true"
          />
          <div className="bg-dots pointer-events-none absolute inset-0 opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" aria-hidden="true" />

          <div className="relative mx-auto grid max-w-6xl 2xl:max-w-7xl gap-12 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:py-24">
            <div className="animate-fade-up">
              <p className="inline-flex items-center gap-2 rounded-full border border-ink-100 bg-white/80 px-3 py-1 font-mono text-2xs font-medium uppercase tracking-eyebrow text-ink-500 shadow-xs">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} aria-hidden="true" />
                {section}
              </p>
              <h1 className="mt-5 font-display text-4xl font-semibold leading-[1.08] text-ink-900 sm:text-5xl lg:text-[3.4rem]">
                {headline}
              </h1>
              <p className="mt-5 max-w-xl whitespace-pre-line text-base leading-relaxed text-ink-600 text-pretty sm:text-lg">
                {intro}
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a href="#process" className="btn btn-lg shadow-sm hover:opacity-95" style={primaryBtn}>
                  See how hiring works <ArrowRightIcon />
                </a>
                <a href="#prepare" className="btn-secondary btn-lg">
                  Taking an assessment?
                </a>
              </div>
            </div>

            {/* The journey at a glance */}
            <div className="animate-fade-up [animation-delay:120ms]">
              <div className="rounded-card border border-ink-100 bg-white p-6 shadow-lg sm:p-7">
                <p className="eyebrow">Your application</p>
                <ol className="mt-5 space-y-0">
                  {STEPS.map(({ Icon, title: stepTitle }, i) => (
                    <li key={stepTitle} className="relative flex gap-4 pb-6 last:pb-0">
                      {i < STEPS.length - 1 && (
                        <span className="absolute left-[19px] top-10 h-[calc(100%-2.5rem)] w-px bg-ink-100" aria-hidden="true" />
                      )}
                      <span
                        className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-full border"
                        style={{ borderColor: tint(accent, 0.25), backgroundColor: tint(accent, 0.08), color: accent }}
                      >
                        <Icon className="h-[18px] w-[18px]" />
                      </span>
                      <div className="min-w-0 pt-1">
                        <p className="font-mono text-2xs text-ink-400">Step {String(i + 1).padStart(2, '0')}</p>
                        <p className="font-medium text-ink-900">{stepTitle}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </section>

        {/* ── Process ── */}
        <section id="process" className="scroll-mt-20 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl 2xl:max-w-7xl px-5 sm:px-8">
            <div className="max-w-2xl">
              <p className="eyebrow">How it works</p>
              <h2 className="mt-3 text-3xl font-semibold text-ink-900 sm:text-4xl">From application to offer</h2>
              <p className="mt-4 text-ink-600 text-pretty">
                Every candidate goes through the same steps and is assessed on the skills the role needs.
                A person at {name} reviews every result and makes every decision.
              </p>
            </div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map(({ Icon, title: stepTitle, body }, i) => (
                <div key={stepTitle} className="card-interactive flex flex-col">
                  <div className="flex items-center justify-between">
                    <span className="grid h-10 w-10 place-items-center rounded-lg" style={{ backgroundColor: tint(accent, 0.08), color: accent }}>
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="font-mono text-xs text-ink-300">{String(i + 1).padStart(2, '0')}</span>
                  </div>
                  <h3 className="mt-5 text-lg font-semibold text-ink-900">{stepTitle}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-600 text-pretty">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Assessment preparation ── */}
        <section id="prepare" className="scroll-mt-20 border-y border-ink-100 bg-white py-16 sm:py-20">
          <div className="mx-auto grid max-w-6xl 2xl:max-w-7xl gap-10 px-5 sm:px-8 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
            <div>
              <p className="eyebrow">Before your assessment</p>
              <h2 className="mt-3 text-3xl font-semibold text-ink-900 sm:text-4xl">Ten minutes of preparation</h2>
              <p className="mt-4 text-ink-600 text-pretty">
                Your invitation email has a personal link that only works for you. Most problems on the day
                come from the setup, not the questions, so check these first.
              </p>
              <div className="mt-6 flex items-start gap-3 rounded-lg border border-ink-100 bg-paper p-4 text-sm text-ink-600">
                <ShieldIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-400" />
                <p>
                  Did not get an invitation? Assessments are sent only to shortlisted candidates.
                  Check your spam folder, then wait for the hiring team to contact you.
                </p>
              </div>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {PREP.map(({ Icon, text: prepText }) => (
                <li key={prepText} className="rounded-card border border-ink-100 bg-paper/60 p-5">
                  <span className="grid h-9 w-9 place-items-center rounded-lg bg-white shadow-xs" style={{ color: accent }}>
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  <p className="mt-4 text-sm leading-relaxed text-ink-700 text-pretty">{prepText}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Data and fairness ── */}
        <section className="py-16 sm:py-20">
          <div className="mx-auto max-w-6xl 2xl:max-w-7xl px-5 sm:px-8">
            <div
              className="relative overflow-hidden rounded-card px-6 py-10 sm:px-10"
              style={{ backgroundColor: accent, color: accentText }}
            >
              <div className="bg-dots pointer-events-none absolute inset-0 opacity-[0.12]" aria-hidden="true" />
              <div className="relative grid gap-8 lg:grid-cols-[1.2fr_0.8fr] lg:items-center">
                <div>
                  <h2 className="text-2xl font-semibold sm:text-3xl" style={{ color: accentText }}>Assessed on skills, decided by people</h2>
                  <p className="mt-3 max-w-xl text-sm leading-relaxed opacity-90 sm:text-base">
                    Your answers are scored against what the role needs, with the reasoning kept alongside, and
                    a member of the {name} hiring team reviews every result. Your data is used only to assess
                    your application, under India&apos;s Digital Personal Data Protection Act, 2023.
                  </p>
                </div>
                <ul className="space-y-2.5 text-sm">
                  {['Same assessment for every candidate in a role', 'No decision is made by software alone', 'You can ask for your data or its deletion'].map(item => (
                    <li key={item} className="flex items-start gap-2.5">
                      <CheckIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
                      <span className="opacity-95">{item}</span>
                    </li>
                  ))}
                  <li className="pt-1">
                    <Link to="/privacy" className="inline-flex items-center gap-1.5 font-medium underline underline-offset-4 opacity-95 hover:opacity-100">
                      Read the privacy notice <ArrowRightIcon className="h-3.5 w-3.5" />
                    </Link>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ── Footer ── */}
      <footer className="border-t border-ink-100 bg-white">
        <div className="mx-auto flex max-w-6xl 2xl:max-w-7xl flex-col gap-4 px-5 py-8 text-sm text-ink-500 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span>© {brand.copyrightYear} {name}</span>
            <Link to="/privacy" className="hover:text-ink-900">Privacy</Link>
            <Link to="/privacy/request" className="hover:text-ink-900">Your data</Link>
            {!signedIn && <Link to="/login" className="hover:text-ink-900">Recruiter log in</Link>}
            <Link to="/admin" className="hover:text-ink-900">Admin</Link>
          </div>
          <a
            href="https://www.ai4recruit.com/"
            target="_blank"
            rel="noopener"
            className="text-xs text-ink-400 hover:text-ink-600"
          >
            Powered by <span className="font-medium">AI4RECRUIT</span>
          </a>
        </div>
      </footer>
      <SupportWidget />
    </div>
  );
}
