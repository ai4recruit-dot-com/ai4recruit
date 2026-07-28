import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { brand } from '../config/brand.js';
import { isLoggedIn } from '../lib/auth.js';
import {
  Logo, Badge, Meter, ArrowRightIcon, CheckIcon,
  ShieldIcon, CameraIcon, SparkIcon, ClockIcon,
} from '../components/ui.jsx';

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

      {/* The evidence row — the reason this card exists. */}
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
            entirely — the mutex serialises every writer.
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

const STEPS = [
  {
    title: 'Describe the role',
    body: 'Job title, seniority, and the topics that matter. Questions are generated for that specific role, not pulled from a puzzle bank.',
  },
  {
    title: 'Send one link',
    body: 'Candidates verify their email with a code, grant camera access, and answer in the browser. Each question is timed and submits itself.',
  },
  {
    title: 'Read the evidence',
    body: 'Scores per topic, the reasoning behind every wrong answer, integrity flags, and a PDF you can forward to the hiring manager.',
  },
];

const DIFFERENTIATORS = [
  {
    Icon: SparkIcon,
    title: 'Questions about the actual job',
    body: 'You set the seniority and the focus area, and get questions calibrated to them. Nobody inverts a binary tree to prove they can maintain a Rails app.',
  },
  {
    Icon: CameraIcon,
    title: 'Proctoring without a plugin',
    body: 'Email verification, periodic webcam snapshots, and tab-switch tracking, all in the browser. Flags are reported as counts, never as a verdict.',
  },
  {
    Icon: ShieldIcon,
    title: 'A fairness method you can read',
    body: 'The scoring rubric, the bias audit, and its limitations are published in full. Every assessment can export an AI disclosure document.',
  },
];

export default function Landing() {
  const signedIn = isLoggedIn();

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
            <Link to="/transparency" className="btn-ghost hidden sm:inline-flex">Transparency</Link>
            {signedIn ? (
              <Link to="/recruiter" className="btn-primary btn-sm sm:px-5 sm:py-2.5 sm:text-sm">
                Open dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className="btn-ghost">Sign in</Link>
                <Link to="/signup" className="btn-primary btn-sm sm:px-5 sm:py-2.5 sm:text-sm">
                  Start free
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main id="main">
        {/* ── Hero ── */}
        <section className="relative overflow-hidden border-b border-ink-100">
          <div className="pointer-events-none absolute inset-0 bg-dots opacity-[0.55]" aria-hidden="true" />
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-full bg-gradient-to-b from-transparent via-paper/60 to-paper"
            aria-hidden="true"
          />

          <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-16 lg:py-24">
            <div className="animate-fade-up">
              <p className="eyebrow">Technical hiring assessments</p>
              <h1 className="mt-4 font-display text-4xl font-semibold leading-[1.05] tracking-[-0.03em] text-ink-900 text-balance sm:text-5xl lg:text-[3.5rem]">
                A technical score you can defend.
              </h1>
              <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-600 text-pretty">
                {brand.name} generates assessments for the role you are actually hiring for, runs
                them proctored in the browser, and returns a score with the reasoning behind every
                answer attached.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link to={signedIn ? '/recruiter' : '/signup'} className="btn-primary btn-lg">
                  {signedIn ? 'Open dashboard' : 'Start free'} <ArrowRightIcon />
                </Link>
                <Link to="/pricing" className="btn-secondary btn-lg">See plans</Link>
              </div>

              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-500">
                {['No card required', 'Pricing published', 'Candidate data exportable'].map(item => (
                  <li key={item} className="flex items-center gap-1.5">
                    <CheckIcon className="text-pass-600" /> {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex justify-center lg:justify-end">
              <Scorecard />
            </div>
          </div>
        </section>

        {/* ── How it works. Numbered because it is genuinely a sequence. ── */}
        <section className="border-b border-ink-100">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <div className="max-w-2xl">
              <p className="eyebrow">How it works</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900">
                Three steps, one link
              </h2>
            </div>

            <ol className="mt-10 grid gap-8 sm:grid-cols-3 sm:gap-6">
              {STEPS.map((step, i) => (
                <li key={step.title} className="relative">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm font-medium text-cobalt-600 tabular-nums">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="h-px flex-1 bg-ink-100" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-semibold text-ink-900">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-600 text-pretty">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Differentiators ── */}
        <section className="border-b border-ink-100 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <div className="max-w-2xl">
              <p className="eyebrow">Why this instead</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900 text-balance">
                Built for the part of hiring that has to hold up later
              </h2>
              <p className="mt-4 text-ink-600 text-pretty">
                A rejected candidate can ask why. A hiring manager can disagree with a score. Both
                conversations go better when the assessment kept its receipts.
              </p>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {DIFFERENTIATORS.map(({ Icon, title, body }) => (
                <div key={title} className="rounded-card border border-ink-100 bg-paper p-6">
                  <span className="grid h-9 w-9 place-items-center rounded-lg bg-cobalt-50 text-cobalt-600">
                    <Icon />
                  </span>
                  <h3 className="mt-4 font-display text-base font-semibold text-ink-900">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-600 text-pretty">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Transparency band ── */}
        <section className="border-b border-ink-100">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <div className="rounded-card border border-ink-100 bg-white p-8 sm:p-10">
              <div className="grid items-center gap-8 lg:grid-cols-[1.4fr_1fr]">
                <div>
                  <p className="eyebrow">Transparency</p>
                  <h2 className="mt-3 font-display text-2xl font-semibold tracking-[-0.02em] text-ink-900 text-balance">
                    We publish the method, including where it falls short
                  </h2>
                  <p className="mt-4 text-ink-600 text-pretty">
                    Automated hiring tools sit under the EU AI Act as high-risk systems. Ours documents
                    what the model sees, how the bias audit works, the sample size it needs before it
                    will report anything, and the cases where a flag means nothing at all.
                  </p>
                  <Link to="/transparency" className="btn-secondary mt-6">
                    Read the method <ArrowRightIcon />
                  </Link>
                </div>

                <ul className="space-y-3 text-sm">
                  {[
                    'No candidate name or email reaches the model during scoring',
                    'Identical questions and rubric for every candidate on an assessment',
                    'Per-assessment AI disclosure document, exportable as PDF',
                    'Scores are advisory — a person makes the decision',
                  ].map(item => (
                    <li key={item} className="flex gap-2.5 rounded-lg bg-ink-50 px-3.5 py-3 text-ink-700">
                      <CheckIcon className="mt-0.5 flex-shrink-0 text-pass-600" />
                      <span className="text-pretty">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ── Closing CTA ── */}
        <section className="mx-auto max-w-6xl px-4 py-20 text-center sm:px-6">
          <h2 className="mx-auto max-w-2xl font-display text-3xl font-semibold tracking-[-0.02em] text-ink-900 text-balance sm:text-4xl">
            Run your first assessment this afternoon
          </h2>
          <p className="mx-auto mt-4 max-w-lg text-ink-600 text-pretty">
            Create an account, add a role and its topics, and send the link. The free plan needs no
            card and no call.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link to={signedIn ? '/recruiter' : '/signup'} className="btn-primary btn-lg">
              {signedIn ? 'Open dashboard' : 'Start free'} <ArrowRightIcon />
            </Link>
            <Link to="/pricing" className="btn-secondary btn-lg">Compare plans</Link>
          </div>
        </section>
      </main>

      {/* ── Footer ── */}
      <footer className="border-t border-ink-100 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Logo size="sm" />
          <nav className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink-500">
            <Link to="/pricing" className="hover:text-ink-900">Plans</Link>
            <Link to="/transparency" className="hover:text-ink-900">AI transparency</Link>
            <Link to="/login" className="hover:text-ink-900">Sign in</Link>
            <a href={`mailto:${brand.supportEmail}`} className="hover:text-ink-900">Contact</a>
          </nav>
          <p className="text-xs text-ink-400">© {brand.copyrightYear} {brand.name}</p>
        </div>
      </footer>
    </div>
  );
}
