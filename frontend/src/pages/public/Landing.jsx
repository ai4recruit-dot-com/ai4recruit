import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { isLoggedIn } from '../../lib/auth.js';
import { useSeo, organisationJsonLd, faqJsonLd } from '../../lib/seo.js';
import SupportWidget from '../../components/support/SupportWidget.jsx';
import {
  Logo, Badge, Meter, ArrowRightIcon, CheckIcon,
  ShieldIcon, CameraIcon, SparkIcon, ClockIcon, CodeIcon, VideoIcon,
  FileTextIcon, UsersIcon, MailIcon, ListIcon, BriefcaseIcon,
  EyeIcon, MicIcon,
} from '../../components/ui/index.jsx';

/* ────────────────────────────────────────────────────────────────────────────
   The public home page.

   AI4RECRUIT is licensed directly, a year at a time, so the page has one job:
   show what the product does, concretely enough that a hiring team wants to
   see it on their own roles. There is no plans page to send anyone to - a
   visitor either signs in, creates an account, or talks to us.

   Everything described here is something the product does today. The visuals
   are illustrations of real screens with sample data, never customer data.
   ──────────────────────────────────────────────────────────────────────────── */

const SALES_MAILTO =
  `mailto:${brand.supportEmail}?subject=${encodeURIComponent(`${brand.name} demo request`)}`;

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/* Small line icons this page needs that the shared set does not have. */
function GlobeIcon({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </svg>
  );
}
function LockIcon({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
function LayersIcon({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 13 9 5 9-5" />
    </svg>
  );
}
function ChartIcon({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 20V4M4 20h16" />
      <path d="M8 16v-4M12 16V8M16 16v-6" />
    </svg>
  );
}

/* ─── Hero visual: a ranked pipeline, the screen a hiring manager lives in ── */

const PIPELINE = [
  { name: 'Ananya Deshpande', initials: 'AD', score: 86, tone: 'bg-cobalt-600', flag: null, status: 'Shortlisted' },
  { name: 'Rohan Kulkarni', initials: 'RK', score: 79, tone: 'bg-pass-600', flag: null, status: 'Shortlisted' },
  { name: 'Meera Nair', initials: 'MN', score: 71, tone: 'bg-violet-600', flag: '1 tab switch', status: 'Review' },
  { name: 'Vikram Joshi', initials: 'VJ', score: 54, tone: 'bg-ink-500', flag: null, status: 'Below pass' },
];

function PipelineMock() {
  const [shown, setShown] = useState(prefersReducedMotion() ? PIPELINE.length : 0);

  useEffect(() => {
    if (prefersReducedMotion()) return undefined;
    const timers = PIPELINE.map((_, i) => setTimeout(() => setShown(i + 1), 500 + i * 260));
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    <div className="relative w-full max-w-[34rem]">
      {/* Glow behind the window, in the logo's blues. */}
      <div className="pointer-events-none absolute -inset-6 rounded-[2rem] bg-gradient-to-tr from-[#00C2FF]/25 via-cobalt-500/20 to-violet-500/25 blur-2xl" aria-hidden="true" />

      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-white shadow-[0_30px_80px_-20px_rgba(4,10,40,0.65)]">
        {/* Window chrome */}
        <div className="flex items-center gap-2 border-b border-ink-100 bg-ink-50/80 px-4 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
          <span className="ml-3 flex-1 truncate rounded-md bg-white px-3 py-1 font-mono text-2xs text-ink-400 ring-1 ring-ink-100">
            careers.yourcompany.com/campus-recruit
          </span>
        </div>

        <div className="px-5 pb-10 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="eyebrow">Pipeline · Round 2 of 3</p>
              <p className="mt-1 font-display text-base font-semibold text-ink-900">Forward Deployment Engineer</p>
            </div>
            <Badge tone="ai"><SparkIcon /> Ranked by evidence</Badge>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            {[['248', 'Invited'], ['191', 'Completed'], ['37', 'Shortlisted']].map(([n, l]) => (
              <div key={l} className="rounded-lg bg-ink-50 px-2 py-2">
                <p className="font-display text-lg font-semibold tabular-nums text-ink-900">{n}</p>
                <p className="text-2xs text-ink-500">{l}</p>
              </div>
            ))}
          </div>

          <ul className="mt-4 space-y-2">
            {PIPELINE.map((c, i) => (
              <li
                key={c.name}
                className="flex items-center gap-3 rounded-xl border border-ink-100 px-3 py-2.5 transition-all duration-500"
                style={{ opacity: i < shown ? 1 : 0, transform: i < shown ? 'none' : 'translateY(6px)' }}
              >
                <span className="font-mono text-2xs text-ink-300 tabular-nums">{i + 1}</span>
                <span className={`grid h-8 w-8 flex-shrink-0 place-items-center rounded-full font-mono text-2xs font-semibold text-white ${c.tone}`}>
                  {c.initials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">{c.name}</p>
                  <div className="mt-1 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-100">
                      <div
                        className={`h-full rounded-full transition-[width] duration-700 ${c.score >= 70 ? 'bg-cobalt-600' : 'bg-ink-300'}`}
                        style={{ width: i < shown ? `${c.score}%` : '0%' }}
                      />
                    </div>
                    {c.flag && (
                      <span className="hidden items-center gap-1 text-2xs text-warn-700 sm:inline-flex">
                        <EyeIcon className="h-3 w-3" /> {c.flag}
                      </span>
                    )}
                  </div>
                </div>
                <span className={`w-10 text-right font-display text-sm font-semibold tabular-nums ${c.score >= 70 ? 'text-pass-600' : 'text-ink-400'}`}>
                  {c.score}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Floating proof card: the reason behind a score. It hangs off the
          window's bottom edge, below the last row, so it never covers data. */}
      <div
        className="relative z-10 -mt-6 ml-4 hidden w-72 rounded-xl border border-ink-100 bg-white p-4 shadow-lg transition-all duration-700 sm:block lg:-ml-10"
        style={{ opacity: shown >= PIPELINE.length ? 1 : 0, transform: shown >= PIPELINE.length ? 'none' : 'translateY(8px)' }}
      >
        <p className="eyebrow">Why 4 points were lost</p>
        <p className="mt-1.5 text-xs leading-relaxed text-ink-700">
          Used a mutex where a buffered channel bounds memory and removes the lock.
        </p>
        <p className="mt-2 flex items-center gap-1.5 font-mono text-2xs text-ink-400">
          <ClockIcon className="h-3 w-3" /> answered in 41s of 90s
        </p>
      </div>
    </div>
  );
}

/* ─── The animated scorecard, kept from the original page ─────────────────── */

const TOPICS = [
  { name: 'PostgreSQL', score: 9, total: 10 },
  { name: 'System design', score: 7, total: 10 },
  { name: 'Node.js', score: 8, total: 10 },
  { name: 'Go concurrency', score: 6, total: 10 },
];
const PASS_MARK = 70;
const FINAL_SCORE = 30;
const FINAL_TOTAL = 40;
const FINAL_PCT = Math.round((FINAL_SCORE / FINAL_TOTAL) * 100);

function Scorecard() {
  // step 0 header · 1 bars · 2 count-up · 3 pass mark · 4 evidence
  const [step, setStep] = useState(-1);
  const [displayPct, setDisplayPct] = useState(0);
  const [visible, setVisible] = useState(false);
  const [node, setNode] = useState(null);

  // Start the sequence when the card scrolls into view, not on page load,
  // since it now sits below the fold.
  useEffect(() => {
    if (!node) return undefined;
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); io.disconnect(); }
    }, { threshold: 0.35 });
    io.observe(node);
    return () => io.disconnect();
  }, [node]);

  useEffect(() => {
    if (!visible) return undefined;
    if (prefersReducedMotion()) {
      setStep(4);
      setDisplayPct(FINAL_PCT);
      return undefined;
    }
    const timers = [
      setTimeout(() => setStep(0), 100),
      setTimeout(() => setStep(1), 400),
      setTimeout(() => setStep(2), 1200),
      setTimeout(() => setStep(3), 2050),
      setTimeout(() => setStep(4), 2450),
    ];
    return () => timers.forEach(clearTimeout);
  }, [visible]);

  useEffect(() => {
    if (step < 2) return undefined;
    if (prefersReducedMotion()) { setDisplayPct(FINAL_PCT); return undefined; }
    let frame;
    const start = performance.now();
    function tick(now) {
      const t = Math.min(1, (now - start) / 700);
      setDisplayPct(Math.round(FINAL_PCT * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [step]);

  return (
    <div ref={setNode} className="w-full max-w-md rounded-card border border-ink-100 bg-white shadow-lg">
      <div
        className="flex items-start justify-between gap-4 border-b border-ink-100 px-5 py-4 transition-opacity duration-500"
        style={{ opacity: step >= 0 ? 1 : 0 }}
      >
        <div>
          <p className="eyebrow">Candidate report</p>
          <p className="mt-1 font-display text-base font-semibold text-ink-900">Kavya Menon</p>
          <p className="text-xs text-ink-400">Senior Backend Engineer</p>
        </div>
        <Badge tone="ai"><SparkIcon /> AI scored</Badge>
      </div>

      <div className="px-5 py-5">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Overall</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-5xl font-semibold tabular-nums text-pass-600">
                {displayPct}<span className="text-2xl">%</span>
              </span>
              <span className="transition-opacity duration-300" style={{ opacity: step >= 3 ? 1 : 0 }}>
                <Badge tone="green">Above pass mark</Badge>
              </span>
            </div>
          </div>
          <p className="pb-1.5 font-mono text-xs text-ink-400 tabular-nums">{FINAL_SCORE}/{FINAL_TOTAL} pts</p>
        </div>
        <div className="mt-3">
          <Meter percent={step >= 1 ? FINAL_PCT : 0} tone="green" threshold={step >= 3 ? PASS_MARK : undefined} />
          <div className="mt-1.5 flex justify-between font-mono text-2xs text-ink-300 tabular-nums">
            <span>0</span>
            <span className="transition-opacity duration-300" style={{ opacity: step >= 3 ? 1 : 0 }}>pass {PASS_MARK}%</span>
            <span>100</span>
          </div>
        </div>
      </div>

      <div className="space-y-3 border-t border-ink-100 px-5 py-4">
        <p className="eyebrow">By topic</p>
        {TOPICS.map((topic, i) => {
          const pct = Math.round((topic.score / topic.total) * 100);
          const revealed = step >= 1;
          return (
            <div key={topic.name}>
              <div className="mb-1 flex items-baseline justify-between text-sm">
                <span className="text-ink-700">{topic.name}</span>
                <span className="font-mono text-xs text-ink-500 tabular-nums">{topic.score}/{topic.total}</span>
              </div>
              <div className="transition-opacity" style={{ transitionDelay: `${i * 120}ms`, opacity: revealed ? 1 : 0.25 }}>
                <Meter percent={revealed ? pct : 0} showTicks={false} />
              </div>
            </div>
          );
        })}
      </div>

      <div
        className="overflow-hidden border-t border-ink-100 transition-all duration-500"
        style={{ maxHeight: step >= 4 ? '13rem' : '0rem', opacity: step >= 4 ? 1 : 0 }}
      >
        <div className="bg-ink-50/60 px-5 py-4">
          <p className="eyebrow">Why she lost 4 points</p>
          <p className="mt-2 text-sm text-ink-800">Chose a mutex over a buffered channel for the fan-in step.</p>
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

/* ─── Content ──────────────────────────────────────────────────────────────── */

const HERO_POINTS = [
  { Icon: ShieldIcon, text: 'DPDP-ready consent & data rights' },
  { Icon: CameraIcon, text: 'Proctored in the browser' },
  { Icon: GlobeIcon, text: 'Runs on your own domain' },
];

/* The hiring lifecycle, end to end, as the product actually runs it. */
const LIFECYCLE = [
  {
    key: 'jd',
    Icon: FileTextIcon,
    label: 'Job description',
    title: 'Paste a JD. Get a role-specific assessment.',
    body: 'The job description is read into a draft: role, seniority, the skills that matter and their weights. You review and adjust before anything is published.',
    points: ['Skills and weights drafted from the JD', 'You approve every topic', 'Parallel question sets per assessment'],
  },
  {
    key: 'formats',
    Icon: LayersIcon,
    label: 'Four formats',
    title: 'Test the way the job is actually done.',
    body: 'Mix formats inside one assessment so each skill is tested in the shape it is used: quick recall, working code, judgement on a real scenario, or a written answer.',
    points: ['Multiple choice', 'Coding challenges, run and tested', 'Case studies and written answers'],
  },
  {
    key: 'proctor',
    Icon: CameraIcon,
    label: 'Proctoring',
    title: 'Integrity without installs.',
    body: 'Candidates open one link and verify their email with a code. Proctoring runs in the browser: camera presence checks, periodic snapshots, tab and window switches, and microphone activity levels.',
    points: ['No plugin, no account for candidates', 'Face presence and snapshots', 'Tab-switch and noise signals'],
  },
  {
    key: 'score',
    Icon: SparkIcon,
    label: 'AI scoring',
    title: 'Every mark comes with its reason.',
    body: 'Answers are scored against weighted skills, with feedback per answer and per criterion for case studies. A reviewer can override any mark, and the override is recorded.',
    points: ['Weighted, skill-level scores', 'Rationale for every answer', 'Human override on any mark'],
  },
  {
    key: 'rounds',
    Icon: ListIcon,
    label: 'Rounds & pipeline',
    title: 'Shortlist on evidence, then move them on.',
    body: 'Rank candidates by score, select the top N or everyone above a bar, and advance the shortlist straight into the next round with fresh invites sent for you.',
    points: ['Ranked pipeline with filters', 'Multi-round progression', 'Bulk invites from a spreadsheet'],
  },
  {
    key: 'interview',
    Icon: VideoIcon,
    label: 'Interview & offer',
    title: 'Close the loop in the same place.',
    body: 'Schedule live video interviews in the browser for the people who earned them, then issue the offer letter from the same record.',
    points: ['Browser video interviews', 'Offer letters with your logo', 'One record per candidate'],
  },
];

const FEATURES = [
  { Icon: BriefcaseIcon, title: 'Openings & apply links', body: 'Publish an opening, share one apply link on job boards and campus portals, and track which source each applicant came from.' },
  { Icon: CodeIcon, title: 'Real coding challenges', body: 'Candidates write and run code against test cases in the browser. Scored on correctness, not keyword matching.' },
  { Icon: ChartIcon, title: 'Reports you can forward', body: 'A PDF report per candidate with skill-level scores and the reasoning, ready for a hiring panel.' },
  { Icon: MailIcon, title: 'Invites at scale', body: 'Upload a sheet of candidates and send personalised invites, with your company name on them, in one go.' },
  { Icon: MicIcon, title: 'Signals, not surveillance', body: 'Proctoring raises flags for a human to review. Nothing is auto-rejected, and audio is never recorded.' },
  { Icon: UsersIcon, title: 'Fair by design', body: 'Every candidate for a role answers to the same rubric, with a published fairness disclosure for each assessment.' },
];

const COMPLIANCE = [
  { title: 'Consent before data', body: 'A standalone notice and consent step comes before any answer, photo or upload is collected.' },
  { title: 'Data-principal rights', body: 'A self-service page for access, correction, consent withdrawal, erasure, nomination and grievances, with a 90-day response clock.' },
  { title: 'Erasure that reaches files', body: 'Erasing a candidate removes their attempts, answers and proctoring images, not just the database row.' },
  { title: 'Retention you control', body: 'Configurable retention windows purge candidate and proctoring data automatically when they are no longer needed.' },
];

const AUDIENCES = [
  { title: 'Campus & graduate hiring', body: 'Screen thousands of applicants fairly in days, then interview the few who proved it.' },
  { title: 'HR & talent teams', body: 'One consistent, defensible bar for every role and every recruiter.' },
  { title: 'Recruitment agencies', body: 'Send clients shortlists backed by evidence, not just CVs.' },
  { title: 'Hiring managers', body: 'Spend interview time only with candidates who have already shown the skill.' },
];

const FAQS = [
  {
    question: 'How are the assessment questions generated?',
    answer:
      'From the role itself - the job description, seniority and the skills you choose. Questions are generated for '
      + 'that specific role rather than drawn from a fixed puzzle bank, and each assessment produces several '
      + 'parallel question sets so two candidates rarely see the same paper.',
  },
  {
    question: 'Do candidates need to install anything or create an account?',
    answer:
      'No. Candidates open one emailed link, verify their email with a one-time code and answer in the browser. '
      + 'Proctoring runs in the browser with no plugin.',
  },
  {
    question: 'Can it run on our own website?',
    answer:
      `Yes. ${brand.name} can be deployed as a dedicated instance for your organisation and served from your own `
      + 'domain, for example yourcompany.com/campus-recruit, with your branding and a separate data store.',
  },
  {
    question: 'How is it licensed?',
    answer:
      `${brand.name} is licensed directly to each organisation, a year at a time, with every feature included. `
      + 'Talk to us for a trial on your own roles.',
  },
  {
    question: 'Is it compliant with India\'s DPDP Act?',
    answer:
      'It is built for it: a standalone consent step before any data is collected, a self-service page for data '
      + 'requests with a 90-day response clock, erasure that reaches stored files, and configurable retention. '
      + 'Your organisation remains the Data Fiduciary for its hiring data.',
  },
];

/*
 * Declared at module scope: useSeo compares JSON-LD by identity, so a fresh
 * object on every render would rewrite the block on every render.
 */
const HOME_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [organisationJsonLd, faqJsonLd(FAQS)],
};

/* ─── Page ─────────────────────────────────────────────────────────────────── */

function SectionHeading({ eyebrow, title, body, light = false, center = true }) {
  return (
    <div className={center ? 'mx-auto max-w-2xl text-center' : 'max-w-xl'}>
      <p className={`font-mono text-2xs font-semibold uppercase tracking-eyebrow ${light ? 'text-[#7FD8FF]' : 'text-cobalt-600'}`}>
        {eyebrow}
      </p>
      <h2 className={`mt-3 font-display text-3xl font-semibold leading-tight tracking-[-0.02em] text-balance sm:text-4xl ${light ? 'text-white' : 'text-ink-900'}`}>
        {title}
      </h2>
      {body && (
        <p className={`mt-4 text-base leading-relaxed text-pretty sm:text-lg ${light ? 'text-[#B9C6E8]' : 'text-ink-600'}`}>
          {body}
        </p>
      )}
    </div>
  );
}

function Lifecycle() {
  const [active, setActive] = useState(0);
  const step = LIFECYCLE[active];

  return (
    <div className="mt-12 grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-10">
      <div role="tablist" aria-label="How hiring runs in AI4RECRUIT" className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {LIFECYCLE.map(({ key, Icon, label }, i) => {
          const on = i === active;
          return (
            <button
              key={key}
              role="tab"
              aria-selected={on}
              onClick={() => setActive(i)}
              className={`flex flex-shrink-0 items-center gap-3 rounded-xl border px-4 py-3 text-left transition-all duration-200 ${
                on
                  ? 'border-cobalt-200 bg-white shadow-md ring-1 ring-cobalt-100'
                  : 'border-transparent hover:border-ink-100 hover:bg-white/70'
              }`}
            >
              <span className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-lg ${on ? 'bg-gradient-to-br from-[#00B4FF] to-cobalt-600 text-white' : 'bg-ink-50 text-ink-500'}`}>
                <Icon className="h-4 w-4" />
              </span>
              <span>
                <span className="block font-mono text-2xs text-ink-400 tabular-nums">0{i + 1}</span>
                <span className={`block whitespace-nowrap text-sm font-semibold ${on ? 'text-ink-900' : 'text-ink-600'}`}>{label}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div key={step.key} role="tabpanel" className="animate-fade-up rounded-2xl border border-ink-100 bg-white p-6 shadow-sm sm:p-8">
        <h3 className="font-display text-2xl font-semibold tracking-[-0.02em] text-ink-900 text-balance">{step.title}</h3>
        <p className="mt-3 max-w-2xl leading-relaxed text-ink-600 text-pretty">{step.body}</p>
        <ul className="mt-6 grid gap-3 sm:grid-cols-3">
          {step.points.map(point => (
            <li key={point} className="flex items-start gap-2.5 rounded-xl bg-cobalt-50/60 px-4 py-3 text-sm text-ink-800">
              <CheckIcon className="mt-0.5 flex-shrink-0 text-cobalt-600" />
              <span className="text-pretty">{point}</span>
            </li>
          ))}
        </ul>
        <div className="mt-6 flex items-center justify-between border-t border-ink-100 pt-4">
          <span className="font-mono text-2xs text-ink-400 tabular-nums">Step {active + 1} of {LIFECYCLE.length}</span>
          <button
            onClick={() => setActive((active + 1) % LIFECYCLE.length)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-cobalt-600 hover:text-cobalt-700"
          >
            {active === LIFECYCLE.length - 1 ? 'Start again' : `Next: ${LIFECYCLE[active + 1].label}`} <ArrowRightIcon />
          </button>
        </div>
      </div>
    </div>
  );
}

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <div className="mx-auto mt-10 max-w-3xl divide-y divide-ink-100 rounded-2xl border border-ink-100 bg-white">
      {FAQS.map((f, i) => {
        const on = open === i;
        return (
          <div key={f.question}>
            <button
              onClick={() => setOpen(on ? -1 : i)}
              aria-expanded={on}
              className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left sm:px-6"
            >
              <span className="font-medium text-ink-900">{f.question}</span>
              <span className={`grid h-7 w-7 flex-shrink-0 place-items-center rounded-full border border-ink-200 text-ink-500 transition-transform duration-200 ${on ? 'rotate-45' : ''}`} aria-hidden="true">
                +
              </span>
            </button>
            {on && <p className="animate-fade-in px-5 pb-5 text-sm leading-relaxed text-ink-600 text-pretty sm:px-6">{f.answer}</p>}
          </div>
        );
      })}
    </div>
  );
}

export default function Landing() {
  const signedIn = isLoggedIn();

  useSeo({
    title: `${brand.name} | AI Skill Assessments & Proctored Hiring Tests`,
    description:
      'Competency-based hiring: role-specific assessments from a job description, proctored in the browser, '
      + 'AI-scored with the reasoning behind every mark. DPDP-ready, and deployable on your own domain.',
    path: '/',
    jsonLd: HOME_JSON_LD,
  });

  const primaryCta = signedIn
    ? { to: '/recruiter', label: 'Open dashboard' }
    : { to: '/signup', label: 'Create your account' };

  return (
    <div className="min-h-screen bg-paper">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-cobalt-600 focus:px-4 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>

      {/* ── Header: the brand, and one way in. ── */}
      <header className="absolute inset-x-0 top-0 z-30">
        <div className="mx-auto flex h-20 max-w-6xl 2xl:max-w-7xl items-center justify-between px-4 sm:px-6">
          <Logo tone="light" size="lg" />
          <nav>
            {signedIn ? (
              <Link to="/recruiter" className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-ink-900 shadow-sm transition hover:bg-cobalt-50">
                Dashboard <ArrowRightIcon />
              </Link>
            ) : (
              <Link to="/login" className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white backdrop-blur transition hover:bg-white/20">
                Log in
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main id="main">
        {/* ── Hero ── */}
        <section className="relative overflow-hidden bg-[#050B2E] pb-24 pt-32 sm:pt-36 lg:pb-32">
          {/* Layered background: grid, two glows in the logo's blues, a fade. */}
          <div
            className="pointer-events-none absolute inset-0 opacity-[0.18]"
            style={{
              backgroundImage: 'linear-gradient(rgba(127,216,255,0.25) 1px, transparent 1px), linear-gradient(90deg, rgba(127,216,255,0.25) 1px, transparent 1px)',
              backgroundSize: '56px 56px',
              maskImage: 'radial-gradient(ellipse at 50% 30%, #000 20%, transparent 70%)',
              WebkitMaskImage: 'radial-gradient(ellipse at 50% 30%, #000 20%, transparent 70%)',
            }}
            aria-hidden="true"
          />
          <div className="pointer-events-none absolute -left-40 -top-40 h-[36rem] w-[36rem] rounded-full bg-[#00B4FF]/25 blur-3xl" aria-hidden="true" />
          <div className="pointer-events-none absolute -right-40 top-20 h-[40rem] w-[40rem] rounded-full bg-cobalt-600/35 blur-3xl" aria-hidden="true" />

          <div className="relative mx-auto grid max-w-6xl 2xl:max-w-7xl grid-cols-[minmax(0,1fr)] items-center gap-16 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)] lg:gap-12">
            <div className="animate-fade-up">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#B9C6E8] backdrop-blur">
                <span className="h-1.5 w-1.5 rounded-full bg-[#00D1FF] shadow-[0_0_10px_#00D1FF]" />
                AI-powered competency-based hiring
              </span>

              <h1 className="mt-6 font-display text-4xl font-semibold leading-[1.04] tracking-[-0.035em] text-white text-balance sm:text-5xl lg:text-[4rem]">
                Hire on evidence,
                <span className="block bg-gradient-to-r from-[#3FD0FF] via-[#5B8CFF] to-[#8E9EF5] bg-clip-text text-transparent">
                  not on instinct.
                </span>
              </h1>

              <p className="mt-6 max-w-xl text-lg leading-relaxed text-[#B9C6E8] text-pretty">
                {brand.name} turns a job description into a role-specific assessment, runs it proctored in the
                browser, and ranks every candidate with the reasoning behind each mark - from first screen to offer.
              </p>

              <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
                <Link
                  to={primaryCta.to}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00A8FF] to-cobalt-600 px-6 py-3.5 text-base font-semibold text-white shadow-[0_10px_30px_-8px_rgba(0,168,255,0.7)] transition hover:brightness-110"
                >
                  {primaryCta.label} <ArrowRightIcon />
                </Link>
                <a
                  href={SALES_MAILTO}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/5 px-6 py-3.5 text-base font-semibold text-white backdrop-blur transition hover:bg-white/10"
                >
                  Book a demo
                </a>
              </div>

              <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-3">
                {HERO_POINTS.map(({ Icon, text }) => (
                  <li key={text} className="flex items-center gap-2 text-sm text-[#B9C6E8]">
                    <Icon className="h-4 w-4 text-[#3FD0FF]" /> {text}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex justify-center lg:justify-end">
              <PipelineMock />
            </div>
          </div>
        </section>

        {/* ── Who it is for ── */}
        <section className="border-b border-ink-100 bg-white">
          <div className="mx-auto grid max-w-6xl 2xl:max-w-7xl grid-cols-[minmax(0,1fr)] gap-px px-4 py-2 sm:px-6 md:grid-cols-4">
            {AUDIENCES.map(a => (
              <div key={a.title} className="px-2 py-8 md:px-6">
                <p className="font-display text-base font-semibold text-ink-900">{a.title}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-500 text-pretty">{a.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── The lifecycle ── */}
        <section className="relative border-b border-ink-100 bg-gradient-to-b from-cobalt-50/70 to-paper">
          <div className="mx-auto max-w-6xl 2xl:max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
            <SectionHeading
              eyebrow="One platform, JD to offer"
              title="Everything between the job description and the offer letter."
              body="Six steps that usually live in six tools. Click through each one."
            />
            <Lifecycle />
          </div>
        </section>

        {/* ── A score you can defend ── */}
        <section className="border-b border-ink-100">
          <div className="mx-auto grid max-w-6xl 2xl:max-w-7xl items-center gap-14 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
            <div>
              <SectionHeading
                center={false}
                eyebrow="Explainable scoring"
                title="A score you can defend in the room."
                body="Every number on a report traces back to an answer, and every answer to the reason it gained or lost marks. When a hiring panel asks why, the answer is already written down."
              />
              <ul className="mt-8 space-y-4">
                {[
                  ['Weighted by what the role needs', 'Each skill carries a weight you set, so the headline score reflects the job, not the test.'],
                  ['Reasoning on every answer', 'Written and case answers are graded against criteria, with strengths and gaps spelled out.'],
                  ['Humans make the decision', 'Reviewers can override any mark. Proctoring raises flags for review; it never rejects anyone.'],
                ].map(([t, b]) => (
                  <li key={t} className="flex gap-4">
                    <span className="mt-0.5 grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg bg-cobalt-50 text-cobalt-600">
                      <CheckIcon />
                    </span>
                    <div>
                      <p className="font-semibold text-ink-900">{t}</p>
                      <p className="mt-1 text-sm leading-relaxed text-ink-600 text-pretty">{b}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex justify-center lg:justify-end">
              <Scorecard />
            </div>
          </div>
        </section>

        {/* ── Feature grid ── */}
        <section className="border-b border-ink-100 bg-white">
          <div className="mx-auto max-w-6xl 2xl:max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
            <SectionHeading
              eyebrow="Built for volume and rigour"
              title="The details that make a hiring process hold up."
            />
            <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ Icon, title, body }) => (
                <div
                  key={title}
                  className="group relative overflow-hidden rounded-2xl border border-ink-100 bg-paper p-6 transition-all duration-300 hover:-translate-y-1 hover:border-cobalt-200 hover:bg-white hover:shadow-lg"
                >
                  <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-cobalt-400/0 blur-2xl transition-all duration-500 group-hover:bg-cobalt-400/15" aria-hidden="true" />
                  <span className="relative grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-[#00B4FF]/15 to-cobalt-600/15 text-cobalt-600">
                    <Icon className="h-5 w-5" />
                  </span>
                  <h3 className="relative mt-5 font-display text-lg font-semibold text-ink-900">{title}</h3>
                  <p className="relative mt-2 text-sm leading-relaxed text-ink-600 text-pretty">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Compliance, on dark ── */}
        <section className="relative overflow-hidden bg-[#050B2E]">
          <div className="pointer-events-none absolute -right-32 -top-32 h-[30rem] w-[30rem] rounded-full bg-cobalt-600/30 blur-3xl" aria-hidden="true" />
          <div className="relative mx-auto grid max-w-6xl 2xl:max-w-7xl gap-14 px-4 py-20 sm:px-6 lg:grid-cols-[minmax(0,26rem)_1fr] lg:py-28">
            <div>
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-white/10 text-[#3FD0FF]">
                <LockIcon className="h-6 w-6" />
              </span>
              <div className="mt-6">
                <SectionHeading
                  light
                  center={false}
                  eyebrow="DPDP Act 2023 ready"
                  title="Candidate data, handled the way the law expects."
                  body="Collect only what a hiring decision needs, with consent recorded first and every right a candidate has one click away."
                />
              </div>
              <Link to="/privacy" className="mt-8 inline-flex items-center gap-2 text-sm font-semibold text-[#7FD8FF] hover:text-white">
                Read our privacy notice <ArrowRightIcon />
              </Link>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {COMPLIANCE.map(c => (
                <div key={c.title} className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur">
                  <ShieldIcon className="h-5 w-5 text-[#3FD0FF]" />
                  <p className="mt-4 font-display text-lg font-semibold text-white">{c.title}</p>
                  <p className="mt-2 text-sm leading-relaxed text-[#B9C6E8] text-pretty">{c.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Your brand, your domain ── */}
        <section className="border-b border-ink-100">
          <div className="mx-auto grid max-w-6xl 2xl:max-w-7xl items-center gap-14 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
            <div className="order-2 lg:order-1">
              <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-lg">
                <p className="eyebrow">How candidates see it</p>
                <div className="mt-4 space-y-3">
                  {[
                    ['yourcompany.com', 'campus-recruit'],
                    ['yourcompany.com', 'careers', 'assessment'],
                  ].map(parts => (
                    <div key={parts.join('/')} className="flex items-center gap-2 rounded-xl bg-ink-50 px-4 py-3">
                      <GlobeIcon className="h-4 w-4 flex-shrink-0 text-ink-400" />
                      <span className="truncate font-mono text-sm text-ink-700">
                        {parts.map((p, i) => (
                          <span key={p}>
                            {i > 0 && <span className="mx-1.5 text-ink-300">›</span>}
                            <span className={i === 0 ? 'font-semibold text-ink-900' : ''}>{p}</span>
                          </span>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="mt-5 grid grid-cols-3 gap-3 border-t border-ink-100 pt-5 text-center">
                  {[['Your', 'domain'], ['Your', 'branding'], ['Your', 'data store']].map(([a, b]) => (
                    <div key={b}>
                      <p className="text-2xs uppercase tracking-eyebrow text-ink-400">{a}</p>
                      <p className="mt-1 font-display text-sm font-semibold text-ink-900">{b}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="order-1 lg:order-2">
              <SectionHeading
                center={false}
                eyebrow="Licensed, dedicated, yours"
                title="Your brand. Your domain. Your instance."
                body={`${brand.name} is licensed directly to your organisation and can be deployed as a dedicated instance on your own website - so candidates, and search engines, see your name, not ours.`}
              />
              <ul className="mt-8 grid gap-3 sm:grid-cols-2">
                {[
                  'Served from your domain or a path on it',
                  'Separate data store per organisation',
                  'Yearly licence, every feature included',
                  'Hands-on setup with our team',
                ].map(item => (
                  <li key={item} className="flex items-start gap-2.5 text-sm text-ink-700">
                    <CheckIcon className="mt-0.5 flex-shrink-0 text-pass-600" />
                    <span className="text-pretty">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ── FAQ ── */}
        <section className="border-b border-ink-100 bg-cobalt-50/40">
          <div className="mx-auto max-w-6xl 2xl:max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
            <SectionHeading eyebrow="Questions" title="What hiring teams ask us first." />
            <Faq />
          </div>
        </section>

        {/* ── Closing CTA ── */}
        <section className="px-4 py-20 sm:px-6">
          <div className="relative mx-auto max-w-6xl 2xl:max-w-7xl overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-[#06103F] via-[#0B1F7A] to-cobalt-600 px-6 py-16 text-center shadow-[0_30px_80px_-30px_rgba(31,58,224,0.6)] sm:px-12">
            <div className="pointer-events-none absolute -left-20 -top-20 h-72 w-72 rounded-full bg-[#00B4FF]/30 blur-3xl" aria-hidden="true" />
            <div className="relative">
              <h2 className="mx-auto max-w-2xl font-display text-3xl font-semibold leading-tight tracking-[-0.02em] text-white text-balance sm:text-4xl">
                See it on your own roles.
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-[#C9D6F5] text-pretty">
                Bring a real job description. We will set up an assessment with you and show you the
                ranked pipeline your candidates would produce.
              </p>
              <div className="mt-9 flex flex-col justify-center gap-3 sm:flex-row">
                <a href={SALES_MAILTO} className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-6 py-3.5 text-base font-semibold text-ink-900 transition hover:bg-cobalt-50">
                  Book a demo <ArrowRightIcon />
                </a>
                <Link to={primaryCta.to} className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/25 px-6 py-3.5 text-base font-semibold text-white transition hover:bg-white/10">
                  {primaryCta.label}
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ── Footer ── */}
      <footer className="border-t border-ink-100 bg-white">
        <div className="mx-auto grid max-w-6xl 2xl:max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1fr_auto]">
          <div>
            <Logo size="sm" />
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-ink-500 text-pretty">
              AI-powered, competency-based candidate assessment and recruitment.
            </p>
          </div>
          <nav className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-500 md:justify-end">
            {signedIn
              ? <Link to="/recruiter" className="hover:text-ink-900">Dashboard</Link>
              : <Link to="/login" className="hover:text-ink-900">Log in</Link>}
            {!signedIn && <Link to="/signup" className="hover:text-ink-900">Create account</Link>}
            <Link to="/privacy" className="hover:text-ink-900">Privacy</Link>
            <Link to="/privacy/request" className="hover:text-ink-900">Data requests</Link>
            <a href={`mailto:${brand.supportEmail}`} className="hover:text-ink-900">Contact</a>
          </nav>
        </div>
        <div className="border-t border-ink-100">
          <p className="mx-auto max-w-6xl 2xl:max-w-7xl px-4 py-5 text-xs text-ink-400 sm:px-6">
            © {brand.copyrightYear} {brand.name}. All rights reserved.
          </p>
        </div>
      </footer>

      <SupportWidget />
    </div>
  );
}
