import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { clearAuth, getUser } from '../lib/auth.js';
import { brand } from '../config/brand.js';
import {
  Logo, Button, ClipboardIcon, VideoIcon, FileTextIcon, SettingsIcon,
  LogOutIcon, MenuIcon, XIcon, PlusIcon,
} from './ui.jsx';

// Every recruiter screen previously carried its own bespoke header, so there
// was no persistent navigation at all — no way to reach pricing, interviews or
// account settings without typing a URL.
const NAV = [
  { to: '/recruiter', label: 'Assessments', Icon: ClipboardIcon, end: true },
  { to: '/recruiter/interviews', label: 'Interviews', Icon: VideoIcon },
  { to: '/recruiter/offers', label: 'Offers', Icon: FileTextIcon },
  { to: '/recruiter/settings', label: 'Settings', Icon: SettingsIcon },
];

export default function AppShell({ title, description, actions, children, wide = false }) {
  const navigate = useNavigate();
  const user = getUser();
  const [menuOpen, setMenuOpen] = useState(false);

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
      {/* Skip link — the first tab stop on every page. */}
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
          <Link to="/recruiter/new" className="btn-primary w-full">
            <PlusIcon /> New assessment
          </Link>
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
              <Link to="/recruiter/new" onClick={() => setMenuOpen(false)} className="btn-primary mb-2 w-full">
                <PlusIcon /> New assessment
              </Link>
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
      <div className="lg:pl-60">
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

        <main id="main" className={`mx-auto px-4 py-6 sm:px-6 sm:py-8 ${wide ? 'max-w-none' : 'max-w-6xl'}`}>
          {children}
        </main>

        <footer className={`mx-auto px-4 pb-8 sm:px-6 ${wide ? 'max-w-none' : 'max-w-6xl'}`}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink-100 pt-5 text-xs text-ink-400">
            <span>© {brand.copyrightYear} {brand.name}</span>
            <Link to="/transparency" className="hover:text-ink-700">AI transparency</Link>
            <Link to="/pricing" className="hover:text-ink-700">Plans</Link>
          </div>
        </footer>
      </div>
    </div>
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
