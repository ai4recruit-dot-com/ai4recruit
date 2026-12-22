import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { Logo, CheckIcon, SparkIcon, ShieldIcon, CameraIcon } from '../ui/index.jsx';

/* ────────────────────────────────────────────────────────────────────────────
   The frame shared by sign-in, sign-up and the password pages.

   Form on the left, on white, where the eye starts; the brand on the right,
   in the same deep navy and logo blues as the home page hero, so moving from
   the landing page into an account feels like one product. On small screens
   the panel collapses to a short branded band above the form.

   The panel is decoration and reassurance only. Everything a person needs to
   act on lives in the form column.
   ──────────────────────────────────────────────────────────────────────────── */

/* The primary action on the auth pages, in the home page's logo gradient. */
export const AUTH_SUBMIT_CLASS =
  'w-full border-0 bg-gradient-to-r from-[#00A8FF] to-cobalt-600 py-3 shadow-[0_10px_24px_-10px_rgba(0,140,255,0.8)] hover:brightness-110';

const DEFAULT_POINTS = [
  { Icon: SparkIcon, text: 'Role-specific assessments drafted from a job description' },
  { Icon: CameraIcon, text: 'Proctored in the browser, nothing for candidates to install' },
  { Icon: ShieldIcon, text: 'DPDP-ready consent, data rights and erasure' },
];

function ProductCard() {
  const rows = [
    { initials: 'AD', name: 'Ananya D.', score: 86, tone: 'bg-cobalt-600' },
    { initials: 'RK', name: 'Rohan K.', score: 79, tone: 'bg-pass-600' },
    { initials: 'MN', name: 'Meera N.', score: 71, tone: 'bg-violet-600' },
  ];
  return (
    <div className="relative">
      <div className="pointer-events-none absolute -inset-4 rounded-3xl bg-gradient-to-tr from-[#00C2FF]/25 to-violet-500/20 blur-2xl" aria-hidden="true" />
      <div className="relative rounded-2xl border border-white/10 bg-white/[0.06] p-5 backdrop-blur-md">
        <div className="flex items-center justify-between">
          <p className="font-mono text-2xs font-semibold uppercase tracking-eyebrow text-[#7FD8FF]">Shortlist</p>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-2xs text-[#C9D6F5]">
            <SparkIcon className="h-3 w-3" /> Ranked by evidence
          </span>
        </div>
        <ul className="mt-4 space-y-3">
          {rows.map((r, i) => (
            <li key={r.name} className="flex items-center gap-3 animate-fade-up" style={{ animationDelay: `${200 + i * 140}ms` }}>
              <span className={`grid h-8 w-8 flex-shrink-0 place-items-center rounded-full font-mono text-2xs font-semibold text-white ${r.tone}`}>
                {r.initials}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-white">{r.name}</span>
                  <span className="font-display font-semibold tabular-nums text-[#7CE3B0]">{r.score}%</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-gradient-to-r from-[#00B4FF] to-cobalt-500" style={{ width: `${r.score}%` }} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function AuthLayout({
  title,
  subtitle,
  children,
  footer,
  wide = false,
  panel = {},
}) {
  const {
    eyebrow = brand.name,
    heading = 'Hire on evidence, not on instinct.',
    body = 'Turn a job description into a proctored, AI-scored assessment and shortlist with the reasoning behind every mark.',
    points = DEFAULT_POINTS,
  } = panel;

  return (
    <div className="min-h-screen bg-paper lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
      {/* ── Mobile brand band ── */}
      <div className="relative overflow-hidden bg-[#050B2E] px-5 pb-8 pt-6 lg:hidden">
        <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-cobalt-600/40 blur-3xl" aria-hidden="true" />
        <div className="relative">
          <Logo tone="light" />
          <p className="mt-5 font-display text-xl font-semibold leading-snug text-white text-balance">{heading}</p>
        </div>
      </div>

      {/* ── Form column ── */}
      <main className="relative flex flex-col px-5 py-10 sm:px-10 lg:min-h-screen lg:px-14 xl:px-20">
        <div className="hidden lg:block">
          <Logo />
        </div>

        <div className={`mx-auto flex w-full flex-1 flex-col justify-center lg:py-12 ${wide ? 'max-w-[34rem]' : 'max-w-[26rem]'}`}>
          <h1 className="font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] text-ink-900 sm:text-3xl">
            {title}
          </h1>
          {subtitle && <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-500 text-pretty">{subtitle}</p>}

          <div className="mt-8">{children}</div>

          {footer && <div className="mt-8 border-t border-ink-100 pt-6 text-sm text-ink-500">{footer}</div>}
        </div>

        <p className="mx-auto mt-8 flex w-full max-w-[34rem] flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-ink-400 lg:justify-start">
          <span>© {brand.copyrightYear} {brand.name}</span>
          <Link to="/privacy" className="hover:text-ink-600">Privacy</Link>
          <a href={`mailto:${brand.supportEmail}`} className="hover:text-ink-600">{brand.supportEmail}</a>
        </p>
      </main>

      {/* ── Brand panel (desktop) ── */}
      <aside className="relative hidden overflow-hidden bg-[#050B2E] lg:block">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.16]"
          style={{
            backgroundImage: 'linear-gradient(rgba(127,216,255,0.3) 1px, transparent 1px), linear-gradient(90deg, rgba(127,216,255,0.3) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
            maskImage: 'radial-gradient(ellipse at 40% 40%, #000 15%, transparent 70%)',
            WebkitMaskImage: 'radial-gradient(ellipse at 40% 40%, #000 15%, transparent 70%)',
          }}
          aria-hidden="true"
        />
        <div className="pointer-events-none absolute -left-32 -top-32 h-[30rem] w-[30rem] rounded-full bg-[#00B4FF]/20 blur-3xl" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-40 -right-24 h-[34rem] w-[34rem] rounded-full bg-cobalt-600/35 blur-3xl" aria-hidden="true" />

        <div className="sticky top-0 flex h-screen flex-col justify-center px-12 xl:px-20">
          <div className="relative max-w-md">
            <p className="font-mono text-2xs font-semibold uppercase tracking-eyebrow text-[#7FD8FF]">{eyebrow}</p>
            <p className="mt-4 font-display text-[2.1rem] font-semibold leading-[1.1] tracking-[-0.03em] text-white text-balance">
              {heading}
            </p>
            <p className="mt-4 leading-relaxed text-[#B9C6E8] text-pretty">{body}</p>

            <div className="mt-10">
              <ProductCard />
            </div>

            <ul className="mt-10 space-y-3.5">
              {points.map(({ Icon = CheckIcon, text }) => (
                <li key={text} className="flex items-start gap-3 text-sm text-[#C9D6F5]">
                  <span className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-lg bg-white/10 text-[#3FD0FF]">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="pt-1 text-pretty">{text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </aside>
    </div>
  );
}
