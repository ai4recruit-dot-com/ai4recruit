import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { clearAuth, getUser } from '../../lib/auth.js';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';
import SupportWidget from '../support/SupportWidget.jsx';
import AccountStatusBanner from './AccountStatusBanner.jsx';
import TrialBanner from './TrialBanner.jsx';
import { useAccountStatus } from '../../lib/accountStatus.js';
import {
  Logo, Button, ClipboardIcon, VideoIcon, FileTextIcon, SettingsIcon,
  LogOutIcon, MenuIcon, XIcon, PlusIcon, CardIcon, BriefcaseIcon,
} from '../ui/index.jsx';

// Every recruiter screen previously carried its own bespoke header, so there
// was no persistent navigation at all - no way to reach pricing, interviews or
// account settings without typing a URL.
const NAV = [
  { to: '/recruiter', label: 'Assessments', Icon: ClipboardIcon, end: true },
  // Job openings: resumes in, ranked against the job description, shortlist out.
  { to: '/recruiter/jobs', label: 'Jobs', Icon: BriefcaseIcon },
  { to: '/recruiter/interviews', label: 'Interviews', Icon: VideoIcon },
  { to: '/recruiter/offers', label: 'Offer Letters', Icon: FileTextIcon },
  // Invoices and the renewal date. Previously there was nowhere to find either,
  // which matters more now that a lapsed plan ends in a deactivated account.
  { to: '/recruiter/billing', label: 'Billing', Icon: CardIcon },
  { to: '/recruiter/settings', label: 'Settings', Icon: SettingsIcon },
];

export default function AppShell({ title, description, actions, children, wide = false }) {
  const navigate = useNavigate();
  const user = getUser();
  const [menuOpen, setMenuOpen] = useState(false);
  // A deactivated account keeps every screen in this shell - it just cannot
  // start anything new, so the one creating control here stops offering.
  const { readOnly } = useAccountStatus();

  // Every screen inside this shell is behind a login and shows one customer's
  // hiring data. Setting noindex here covers all of them at once, and covers
  // any page added later without anyone having to remember.
  useSeo({
    title: title || 'Dashboard',
    description: `${brand.name} - ${brand.tagline}`,
    noindex: true,
  });

  // Close the mobile drawer on Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  function signOut() {
    clearAuth();
    navigate('/login', { replace: true });
  }

  const initials = (user?.name || '?')
    .split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();

  return (
    <div className="min-h-screen bg-paper">
      {/* Skip link - the first tab stop on every page. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-cobalt-600 focus:px-4 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>

      {/* ── Sidebar (desktop) ── */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-ink-100 bg-white lg:flex">
        <div className="flex h-16 items-center px-5">
          <Logo to="/recruiter" />
        </div>

        <div className="px-3 pb-3">
          <NewAssessmentAction readOnly={readOnly} />
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">
          {NAV.map(({ to, label, Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `nav-item ${isActive ? 'nav-item-active' : ''}`}
            >
              <Icon /> {label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-ink-100 p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
            <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-ink-100 font-mono text-2xs font-semibold text-ink-600">
              {initials}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink-900">{user?.name || 'Account'}</p>
              <p className="truncate text-xs text-ink-400">{user?.email}</p>
            </div>
          </div>
          <button onClick={signOut} className="nav-item mt-0.5 w-full">
            <LogOutIcon /> Sign out
          </button>
        </div>
      </aside>

      {/* ── Mobile drawer ── */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-900/40" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <div className="relative flex h-full w-64 flex-col bg-white shadow-lg animate-fade-in">
            <div className="flex h-16 items-center justify-between px-4">
              <Logo to="/recruiter" />
              <button onClick={() => setMenuOpen(false)} aria-label="Close menu" className="rounded-lg p-2 text-ink-400 hover:bg-ink-50">
                <XIcon />
              </button>
            </div>
            <nav className="flex-1 space-y-0.5 px-3 py-2">
              <NewAssessmentAction
                readOnly={readOnly}
                className="mb-2"
                onNavigate={() => setMenuOpen(false)}
              />
              {NAV.map(({ to, label, Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  onClick={() => setMenuOpen(false)}
                  className={({ isActive }) => `nav-item ${isActive ? 'nav-item-active' : ''}`}
                >
                  <Icon /> {label}
                </NavLink>
              ))}
            </nav>
            <div className="border-t border-ink-100 p-3">
              <button onClick={signOut} className="nav-item w-full"><LogOutIcon /> Sign out</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Content ── */}
      <div className="flex min-h-screen flex-col lg:pl-60">
        <header className="sticky top-0 z-20 border-b border-ink-100 bg-paper/85 backdrop-blur">
          <div className={`mx-auto flex min-h-16 items-center gap-3 px-4 py-3 sm:px-6 ${wide ? 'max-w-none' : 'max-w-6xl'}`}>
            <button
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              className="-ml-1 rounded-lg p-2 text-ink-500 hover:bg-ink-50 lg:hidden"
            >
              <MenuIcon />
            </button>

            <div className="min-w-0 flex-1">
              {title && <h1 className="truncate font-display text-lg font-semibold text-ink-900">{title}</h1>}
              {description && <p className="truncate text-sm text-ink-500">{description}</p>}
            </div>

            {actions && <div className="flex flex-shrink-0 items-center gap-2">{actions}</div>}
          </div>
        </header>

        <main id="main" className={`mx-auto w-full flex-1 px-4 py-6 sm:px-6 sm:py-8 ${wide ? 'max-w-none' : 'max-w-6xl'}`}>
          {/* Renders nothing for a healthy account, so it costs the common
              case one hook and no layout. */}
          <AccountStatusBanner className="mb-6" />
          {/* Below the account-status strip: a deactivated account is a
              bigger fact than a trial counting down, and should be read
              first. Renders nothing for paying accounts. */}
          <TrialBanner />
          {children}
        </main>

        <footer className={`mx-auto w-full px-4 pb-8 sm:px-6 ${wide ? 'max-w-none' : 'max-w-6xl'}`}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink-100 pt-5 text-xs text-ink-400">
            <span>© {brand.copyrightYear} {brand.name}</span>
            <Link to="/pricing" className="hover:text-ink-700">Plans</Link>
            <Link to="/recruiter/billing" className="hover:text-ink-700">Billing</Link>
            <Link to="/privacy" className="hover:text-ink-700">Privacy</Link>
          </div>
        </footer>
      </div>

      {/* Help inside the product too, not only in front of it. A signed-in
          recruiter in a grace period is exactly the person with a billing
          question, and here the assistant can see their own plan and status. */}
      <SupportWidget />
    </div>
  );
}

/**
 * The "New assessment" control.
 *
 * A deactivated account gets a disabled button rather than a hidden one: the
 * action still exists, it is only paused, and removing it would leave someone
 * hunting for a button that used to be there. The API refuses the POST either
 * way - this is the explanation, not the enforcement.
 */
function NewAssessmentAction({ readOnly, className = '', onNavigate }) {
  if (readOnly) {
    return (
      <button
        type="button"
        disabled
        title="Creating assessments is paused while this account is deactivated"
        className={`btn-primary w-full cursor-not-allowed opacity-50 ${className}`}
      >
        <PlusIcon /> New assessment
      </button>
    );
  }

  return (
    <Link to="/recruiter/new" onClick={onNavigate} className={`btn-primary w-full ${className}`}>
      <PlusIcon /> New assessment
    </Link>
  );
}

/** Back link + heading used at the top of detail pages inside the shell. */
export function PageBack({ to, label }) {
  return (
    <Link to={to} className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
      <span aria-hidden="true">←</span> {label}
    </Link>
  );
}
