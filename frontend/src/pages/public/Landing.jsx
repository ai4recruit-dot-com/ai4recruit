import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { isLoggedIn } from '../../lib/auth.js';
import { useSeo, organisationJsonLd, faqJsonLd } from '../../lib/seo.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import {
  Logo, Badge, Meter, ArrowRightIcon, CheckIcon,
  ShieldIcon, CameraIcon, SparkIcon, ClockIcon,
  FileTextIcon, UsersIcon, ClipboardIcon, MailIcon, ListIcon, AlertIcon,
} from '../../components/ui/index.jsx';

/* ────────────────────────────────────────────────────────────────────────────
   The hero artifact: a candidate scorecard that fills itself in on load.

   The product's entire claim is "a score you can defend", so the page leads
   with the actual thing a recruiter receives rather than an abstract graphic.
   The sequence ends on the evidence row, because that is the differentiator.
   ──────────────────────────────────────────────────────────────────────────── */

const TOPICS = [
  { name: 'PostgreSQL', score: 9, total: 10 },
  { name: 'System design', score: 7, total: 10 },
  { name: 'Node.js', score: 8, total: 10 },
  { name: 'Go concurrency', score: 6, total: 10 },
];

const PASS_MARK = 70;
const FINAL_SCORE = 30;
const FINAL_TOTAL = 40;
const FINAL_PCT = Math.round((FINAL_SCORE / FINAL_TOTAL) * 100); // 75

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function Scorecard() {
  // step 0 header · 1 bars · 2 count-up · 3 pass mark · 4 evidence
  const [step, setStep] = useState(-1);
  const [displayPct, setDisplayPct] = useState(0);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setStep(4);
      setDisplayPct(FINAL_PCT);
      return;
    }

    const timers = [
      setTimeout(() => setStep(0), 150),
      setTimeout(() => setStep(1), 450),
      setTimeout(() => setStep(2), 1250),
      setTimeout(() => setStep(3), 2100),
      setTimeout(() => setStep(4), 2500),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  // Count the percentage up once the bars have settled.
  useEffect(() => {
    if (step < 2) return;
    if (prefersReducedMotion()) return setDisplayPct(FINAL_PCT);

    let frame;
    const start = performance.now();
    const duration = 700;

    function tick(now) {
      const t = Math.min(1, (now - start) / duration);
      // Ease-out so the number decelerates into place.
      setDisplayPct(Math.round(FINAL_PCT * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [step]);

  return (
    <div className="w-full max-w-md rounded-card border border-ink-100 bg-white shadow-lg">
      {/* Candidate header */}
      <div
        className="flex items-start justify-between gap-4 border-b border-ink-100 px-5 py-4 transition-opacity duration-500"
        style={{ opacity: step >= 0 ? 1 : 0 }}
      >
        <div>
          <p className="eyebrow">Candidate report</p>
          <p className="mt-1 font-display text-base font-semibold text-ink-900">Priya Raghavan</p>
          <p className="text-xs text-ink-400">Senior Backend Engineer</p>
        </div>
        <Badge tone="ai"><SparkIcon /> AI scored</Badge>
      </div>

      {/* Overall score */}
      <div className="px-5 py-5">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Overall</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-5xl font-semibold tabular-nums text-pass-600">
                {displayPct}<span className="text-2xl">%</span>
              </span>
              <span
                className="transition-opacity duration-300"
                style={{ opacity: step >= 3 ? 1 : 0 }}
              >
                <Badge tone="green">Above pass mark</Badge>
              </span>
            </div>
          </div>
          <p className="pb-1.5 font-mono text-xs text-ink-400 tabular-nums">
            {FINAL_SCORE}/{FINAL_TOTAL} pts
          </p>
        </div>

        {/* Overall meter with the pass mark snapping in last. */}
        <div className="mt-3">
          <Meter
            percent={step >= 1 ? FINAL_PCT : 0}
            tone="green"
            threshold={step >= 3 ? PASS_MARK : undefined}
          />
          <div className="mt-1.5 flex justify-between font-mono text-2xs text-ink-300 tabular-nums">
            <span>0</span>
            <span
              className="transition-opacity duration-300"
              style={{ opacity: step >= 3 ? 1 : 0 }}
            >
              pass {PASS_MARK}%
            </span>
            <span>100</span>
          </div>
        </div>
      </div>

      {/* Per-topic breakdown */}
      <div className="space-y-3 border-t border-ink-100 px-5 py-4">
        <p className="eyebrow">By topic</p>
        {TOPICS.map((topic, i) => {
          const pct = Math.round((topic.score / topic.total) * 100);
          const revealed = step >= 1;
          return (
            <div key={topic.name}>
              <div className="mb-1 flex items-baseline justify-between text-sm">
                <span className="text-ink-700">{topic.name}</span>
                <span className="font-mono text-xs text-ink-500 tabular-nums">
                  {topic.score}/{topic.total}
                </span>
              </div>
              <div
                className="transition-opacity"
                style={{ transitionDelay: `${i * 120}ms`, opacity: revealed ? 1 : 0.25 }}
              >
                <Meter percent={revealed ? pct : 0} showTicks={false} />
              </div>
            </div>
          );
        })}
      </div>

      {/* The evidence row - the reason this card exists. */}
      <div
        className="overflow-hidden border-t border-ink-100 transition-all duration-500"
        style={{ maxHeight: step >= 4 ? '13rem' : '0rem', opacity: step >= 4 ? 1 : 0 }}
      >
        <div className="bg-ink-50/60 px-5 py-4">
          <p className="eyebrow">Why she lost 4 points</p>
          <p className="mt-2 text-sm text-ink-800">
            Chose a mutex over a buffered channel for the fan-in step.
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-500">
            Correct answer explains that the channel bounds memory and removes the lock
            entirely - the mutex serialises every writer.
          </p>
          <p className="mt-3 flex items-center gap-1.5 font-mono text-2xs text-ink-400">
            <ClockIcon className="h-3 w-3" /> answered in 41s of 90s
          </p>
        </div>
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */

/* What hiring feels like without this, in the words the design uses. */
const PAIN_POINTS = [
  { Icon: FileTextIcon, label: 'Too many\napplications' },
  { Icon: ClockIcon, label: 'Hours spent in\nscreening & interviews' },
  { Icon: UsersIcon, label: 'Inconsistent\nevaluation' },
  { Icon: AlertIcon, label: 'Uncertain hiring\ndecisions' },
];

const STEPS = [
  {
    Icon: ClipboardIcon,
    title: 'Tell Us About the Role',
    body: 'Define the position you\u2019re hiring for and the key skills and competencies required.',
  },
  {
    Icon: SparkIcon,
    title: 'Generate Assessment',
    body: 'AI4RECRUIT creates a role-specific assessment tailored to the skills that matter.',
  },
  {
    Icon: MailIcon,
    title: 'Invite Candidates',
    body: 'Send assessment invites to your candidates. They can complete it online from any device.',
  },
  {
    Icon: ListIcon,
    title: 'Review Results',
    body: 'Get detailed scores, answer analysis and reasoning to identify the best candidates.',
  },
];

const DIFFERENTIATORS = [
  {
    Icon: CheckIcon,
    title: 'Role-Focused Assessments',
    body: 'Assess candidates on the actual skills required for the role.',
  },
  {
    Icon: SparkIcon,
    title: 'AI-Assisted Creation',
    body: 'Create relevant assessments in minutes, not hours.',
  },
  {
    Icon: ShieldIcon,
    title: 'Online & Proctored Assessments',
    body: 'Secure browser-based assessments with proctoring.',
  },
  {
    Icon: FileTextIcon,
    title: 'Detailed Insights',
    body: 'Scores with reasoning behind every answer for better decisions.',
  },
  {
    Icon: UsersIcon,
    title: 'Consistent Evaluation',
    body: 'Standardize your screening process across your team.',
  },
  {
    Icon: ClockIcon,
    title: 'Save Time & Reduce Cost',
    body: 'Shortlist faster and interview only the right candidates.',
  },
];

/* The four audiences the product is positioned for. */
const AUDIENCES = [
  {
    Icon: UsersIcon,
    tone: 'text-cobalt-600 bg-cobalt-50',
    title: 'HR Teams',
    body: 'Improve consistency and reduce time spent on early-stage screening.',
  },
  {
    Icon: ClipboardIcon,
    tone: 'text-pass-600 bg-pass-50',
    title: 'Recruitment Agencies',
    body: 'Screen more candidates efficiently and deliver better shortlists to your clients.',
  },
  {
    Icon: ListIcon,
    tone: 'text-warn-600 bg-warn-50',
    title: 'Growing Companies',
    body: 'Build a structured hiring process without a large internal recruitment team.',
  },
  {
    Icon: SparkIcon,
    tone: 'text-fail-600 bg-fail-50',
    title: 'Hiring Managers',
    body: 'Spend your interview time with candidates who\u2019ve already proven their capability.',
  },
];

/* The three promises under the hero headline. */
const HERO_POINTS = [
  'Assess skills that matter for the role',
  'Online assessments with proctoring',
  'Clear scores with reasoning for every answer',
];

/*
 * Structured data for the home page.
 *
 * Declared at module scope rather than inside the component: useSeo compares
 * it by identity, so a fresh object literal on every render would rewrite the
 * JSON-LD block on every render too.
 *
 * The questions are the ones people actually arrive with - including the two
 * about deactivation, which are the same answers the support assistant gives,
 * so a search result and the widget cannot contradict each other.
 */
const HOME_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    organisationJsonLd,
    faqJsonLd([
      {
        question: 'How are the assessment questions generated?',
        answer:
          'From the role itself - job title, seniority and the topics you choose. Questions are generated for '
          + 'that specific role rather than drawn from a fixed puzzle bank, and each assessment produces several '
          + 'parallel question sets so two candidates rarely see the same paper.',
      },
      {
        question: 'Do candidates need to install anything?',
        answer:
          'No. Candidates open one emailed link, verify their email with a one-time code and answer in the '
          + 'browser. Proctoring - webcam snapshots and tab-switch counting - runs in the browser with no plugin.',
      },
      {
        question: 'What happens if a subscription payment is missed?',
        answer:
          'The plan expires at the end of the paid period and a grace period begins, during which everything '
          + 'still works and reminders are sent. If the grace period ends without payment, the account becomes '
          + 'read-only: you can still sign in, read everything and pay, but creating assessments and inviting '
          + 'candidates pause until an administrator reactivates it. Nothing is deleted.',
      },
      {
        question: 'How do I reactivate a deactivated account?',
        answer:
          'Reactivation is done by an administrator. Contact support from the help widget or by email, settle '
          + 'the outstanding invoice, and the account is switched back on with all assessments, candidates and '
          + 'reports intact.',
      },
      {
        question: 'Do I get an invoice for payments?',
        answer:
          'Yes. Every captured payment produces a numbered invoice, emailed immediately with a PDF attached and '
          + 'listed on your billing page for download at any time.',
      },
    ]),
  ],
};

export default function Landing() {
  const signedIn = isLoggedIn();

  // "Start Hiring Smarter" means different things to the two people who click
  // it. A customer already has an account, so it is the way back into their
  // dashboard; a visitor does not, so it is the plans page - signup lives on
  // the other side of choosing one.
  const ctaHref = signedIn ? '/recruiter' : '/pricing';

  useSeo({
    // The home page title carries the brand already, so useSeo leaves it alone
    // rather than appending it twice.
    title: `${brand.name} | AI Skill Assessments & Proctored Hiring Tests`,
    description:
      'Competency-based hiring: create role-specific technical tests from a job description, '
      + 'proctor them in the browser and get evidence-backed, AI-scored reports.',
    path: '/',
    jsonLd: HOME_JSON_LD,
  });

  return (
    <div className="min-h-screen bg-paper">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-cobalt-600 focus:px-4 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>

      {/* ── Header ── */}
      <header className="sticky top-0 z-30 border-b border-ink-100 bg-paper/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Logo />
          <nav className="flex items-center gap-1 sm:gap-2">
            <Link to="/pricing" className="btn-ghost">Plans</Link>
            {!signedIn && <Link to="/login" className="btn-ghost">Log in</Link>}
            <Link to={ctaHref} className="btn-primary btn-sm sm:px-5 sm:py-2.5 sm:text-sm">
              Start Hiring Smarter
            </Link>
          </nav>
        </div>
      </header>

      <main id="main">
        {/* ── Hero ── */}
        <section className="relative overflow-hidden border-b border-ink-100">
          <div className="pointer-events-none absolute inset-0 bg-dots opacity-[0.55]" aria-hidden="true" />
          {/* Soft cobalt glow anchoring the scorecard side, for depth. */}
          <div
            className="pointer-events-none absolute -right-32 top-1/2 hidden h-[34rem] w-[34rem] -translate-y-1/2 rounded-full bg-cobalt-400/10 blur-3xl lg:block"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-full bg-gradient-to-b from-transparent via-paper/60 to-paper"
            aria-hidden="true"
          />

          <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-16 lg:py-24">
            <div className="animate-fade-up">
              <h1 className="font-display text-4xl font-semibold leading-[1.05] tracking-[-0.03em] text-ink-900 text-balance sm:text-5xl lg:text-[3.5rem]">
                Know More.
                <span className="mt-1 block text-cobalt-600">Before You Interview.</span>
              </h1>
              <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-600 text-pretty">
                {brand.name} helps you create role-specific assessments, evaluate candidates online,
                and shortlist the right people with confidence.
              </p>

              <ul className="mt-7 space-y-2.5 text-ink-700">
                {HERO_POINTS.map(item => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckIcon className="mt-1 flex-shrink-0 text-pass-600" />
                    <span className="text-pretty">{item}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <Link to={ctaHref} className="btn-primary btn-lg justify-center">
                  Start Hiring Smarter <ArrowRightIcon />
                </Link>
                <Link to="/pricing" className="btn-secondary btn-lg justify-center">
                  View Plans &amp; Pricing
                </Link>
              </div>

              <div className="mt-8 flex items-center gap-3">
                {/* Four overlapping initials rather than stock headshots: a
                    photo of someone who is not a customer is a lie, and this
                    says the same thing without telling one. */}
                <span className="flex -space-x-2" aria-hidden="true">
                  {['A', 'M', 'S', 'K'].map((letter, i) => (
                    <span
                      key={letter}
                      className={`grid h-8 w-8 place-items-center rounded-full border-2 border-paper font-mono text-2xs font-semibold text-white ${
                        ['bg-cobalt-600', 'bg-ink-500', 'bg-pass-600', 'bg-warn-600'][i]
                      }`}
                    >
                      {letter}
                    </span>
                  ))}
                </span>
                <p className="text-sm leading-snug text-ink-500 text-pretty">
                  Trusted by HR teams and recruiters<br className="hidden sm:inline" /> to make better hiring decisions
                </p>
              </div>
            </div>

            <div className="flex justify-center lg:justify-end">
              <Scorecard />
            </div>
          </div>
        </section>

        {/* ── The problem, named ── */}
        <section className="border-b border-ink-100 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:py-16">
            <div className="grid gap-10 lg:grid-cols-[minmax(0,22rem)_1fr] lg:items-center lg:gap-14">
              <div className="flex items-start gap-4">
                <span className="grid h-14 w-14 flex-shrink-0 place-items-center rounded-full bg-cobalt-50 text-cobalt-600">
                  <UsersIcon className="h-6 w-6" />
                </span>
                <div>
                  <h2 className="font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink-900 text-balance sm:text-[1.75rem]">
                    Hiring Shouldn&rsquo;t<br />Feel Like Guesswork
                  </h2>
                  <p className="mt-3 text-sm leading-relaxed text-ink-600 text-pretty">
                    Resumes don&rsquo;t always reflect real capability. Interviews take too much time.
                    Generic tests don&rsquo;t match the role. Great candidates get missed. Wrong hires
                    are costly.
                  </p>
                </div>
              </div>

              {/* Four costs of the status quo, divided rather than boxed -
                  they are one idea in four parts, not four features. */}
              <ul className="grid grid-cols-2 gap-y-8 lg:grid-cols-4 lg:divide-x lg:divide-ink-100">
                {PAIN_POINTS.map(({ Icon, label }) => (
                  <li key={label} className="flex flex-col items-center px-2 text-center lg:px-4">
                    <Icon className="h-7 w-7 text-cobalt-500" />
                    <p className="mt-3 text-sm leading-snug text-ink-600">
                      {label.split('\n').map((line, i) => (
                        <span key={line} className="block">{line}</span>
                      ))}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ── The turn ── */}
        <section className="border-b border-ink-100 bg-cobalt-50/60">
          <div className="mx-auto max-w-3xl px-4 py-12 text-center sm:px-6">
            <p className="font-display text-xl font-semibold leading-snug tracking-[-0.02em] text-ink-900 text-balance sm:text-2xl">
              {brand.name} adds clarity to your hiring process.
              <span className="mt-1 block text-cobalt-700">
                So you can focus on the right candidates.
              </span>
            </p>
          </div>
        </section>

        {/* ── How it works. Numbered because it is genuinely a sequence. ── */}
        <section className="border-b border-ink-100">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <h2 className="text-center font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900">
              How {brand.name} Works
            </h2>

            <ol className="mt-12 grid gap-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
              {STEPS.map(({ Icon, title, body }, i) => (
                <li key={title} className="relative flex flex-col items-center text-center">
                  {/* The connector belongs between steps, so the last one does
                      not trail a line into nothing. */}
                  {i < STEPS.length - 1 && (
                    <span
                      className="pointer-events-none absolute left-[calc(50%+3.5rem)] right-[calc(-50%+3.5rem)] top-9 hidden border-t border-dashed border-ink-200 lg:block"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative grid h-[4.5rem] w-[4.5rem] place-items-center rounded-full bg-cobalt-50 text-cobalt-600">
                    <Icon className="h-7 w-7" />
                  </span>
                  <span className="mt-4 inline-flex items-center gap-2">
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-cobalt-600 font-mono text-[10px] font-semibold text-white tabular-nums">
                      {i + 1}
                    </span>
                    <h3 className="font-display text-base font-semibold text-ink-900">{title}</h3>
                  </span>
                  <p className="mt-2 max-w-[16rem] text-sm leading-relaxed text-ink-600 text-pretty">
                    {body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Why choose ── */}
        <section className="border-b border-ink-100 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <h2 className="text-center font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900">
              Why Choose <span className="text-cobalt-600">{brand.name}</span>?
            </h2>

            {/* Divided rather than carded: six boxes in a row reads as a
                specification sheet, and these are meant to be scanned. */}
            <div className="mt-12 grid gap-y-10 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-0 lg:divide-x lg:divide-ink-100">
              {DIFFERENTIATORS.map(({ Icon, title, body }) => (
                <div key={title} className="flex flex-col items-center px-6 text-center">
                  <span className="grid h-12 w-12 place-items-center rounded-xl bg-cobalt-50 text-cobalt-600">
                    <Icon className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 font-display text-base font-semibold text-ink-900 text-balance">
                    {title}
                  </h3>
                  <p className="mt-2 max-w-[15rem] text-sm leading-relaxed text-ink-600 text-pretty">
                    {body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Who it is for ── */}
        <section className="border-b border-ink-100">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <h2 className="text-center font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900">
              Built for People Who Hire
            </h2>

            <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {AUDIENCES.map(({ Icon, tone, title, body }) => (
                <div
                  key={title}
                  className="group rounded-card border border-ink-100 bg-white p-6 text-center transition-all duration-200 hover:-translate-y-0.5 hover:border-ink-200 hover:shadow-md"
                >
                  <span className={`mx-auto grid h-12 w-12 place-items-center rounded-xl ${tone}`}>
                    <Icon className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 font-display text-base font-semibold text-ink-900">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-600 text-pretty">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Closing CTA ── */}
        <section className="mx-auto max-w-6xl px-4 py-20 text-center sm:px-6">
          <h2 className="mx-auto max-w-2xl font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900 text-balance sm:text-4xl">
            Run your first assessment this afternoon
          </h2>
          <p className="mx-auto mt-4 max-w-lg text-ink-600 text-pretty">
            Add a role and its topics, and send the link. The Starter plan is free and needs no card.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row sm:flex-wrap">
            <Link to={ctaHref} className="btn-primary btn-lg justify-center">
              {signedIn ? 'Open dashboard' : 'Start Hiring Smarter'} <ArrowRightIcon />
            </Link>
            {!signedIn && (
              <Link to="/signup" className="btn-secondary btn-lg justify-center">
                Create a free account
              </Link>
            )}
          </div>
        </section>
      </main>

      {/* ── Footer ── */}
      <footer className="border-t border-ink-100 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Logo size="sm" />
          <nav className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink-500">
            <Link to="/pricing" className="hover:text-ink-900">Plans</Link>
            {/* Offering "Sign in" to somebody who is already signed in is
                noise at best and confusing at worst. */}
            {signedIn
              ? <Link to="/recruiter" className="hover:text-ink-900">Dashboard</Link>
              : <Link to="/login" className="hover:text-ink-900">Sign in</Link>}
            <Link to="/privacy" className="hover:text-ink-900">Privacy</Link>
            <a href={`mailto:${brand.supportEmail}`} className="hover:text-ink-900">Contact</a>
          </nav>
          <p className="text-xs text-ink-400">© {brand.copyrightYear} {brand.name}</p>
        </div>
      </footer>

      {/* Help, on the page a locked-out customer can still reach. It answers
          activation, billing and plan questions itself, and hands anything else
          to a human. */}
      <SupportWidget />
    </div>
  );
}
