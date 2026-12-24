import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getAdmin, getAdminToken, clearAdminAuth, isAdminSignedIn } from '../../lib/adminAuth.js';
import { adminAPI } from '../../api.js';
import {
  LoadingScreen, LogoMark, ListIcon, UsersIcon, CardIcon, MailIcon,
  LogOutIcon, MenuIcon, XIcon, SparkIcon, ShieldIcon, WindowIcon,
} from '../ui/index.jsx';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';

/**
 * Admin panel chrome and route guard in one.
 *
 * The rail is white, matching the recruiter shell. It used to be near-black on
 * the theory that an operator with both apps open should be able to tell them
 * apart at a glance - which is true, but a dark rail was not the way to say it:
 * it made the panel look like a different product built by someone else. The
 * "SUPER ADMIN" badge beside the mark does that job, and now the two shells read as
 * one system.
 *
 * Below `lg` the rail becomes a drawer rather than a row of shrinking links.
 * The previous mobile bar tried to fit four labels and a sign-out control onto
 * one line, so on anything narrow they collided.
 *
 * Like the recruiter guard, the session is confirmed with the API before
 * anything renders. Reading `exp` out of the stored token cannot verify a
 * signature, so a hand-written token would otherwise paint the whole customer
 * list before the first request failed.
 */

const NAV = [
  { to: '/admin', label: 'Overview', exact: true, Icon: ListIcon },
  { to: '/admin/customers', label: 'Customers', Icon: UsersIcon },
  { to: '/admin/licences', label: 'Licences', Icon: CardIcon },
  { to: '/admin/deployments', label: 'Client domains', Icon: WindowIcon },
  { to: '/admin/support', label: 'Support', Icon: MailIcon },
  { to: '/admin/ai', label: 'AI usage', Icon: SparkIcon },
  { to: '/admin/privacy', label: 'Privacy requests', Icon: ShieldIcon },
];

let verification = null;
let verifiedToken = null;

function verifyAdminSession() {
  const token = isAdminSignedIn() ? getAdminToken() : null;
  if (!token) return Promise.resolve(false);

  if (verifiedToken !== token) {
    verifiedToken = token;
    verification = adminAPI.me()
      .then(() => true)
      .catch((err) => {
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          clearAdminAuth();
          verifiedToken = null;
          verification = null;
          return false;
        }
        // A network blip or a 500 must not sign an operator out mid-task.
        return true;
      });
  }
  return verification;
}

/** The super admin's panel. A client's own panel passes another; see ClientAdminShell. */
const SUPER_ADMIN = {
  role: 'Super admin',
  nav: NAV,
  getAdmin,
  verify: verifyAdminSession,
  signOut() {
    clearAdminAuth();
    verifiedToken = null;
    verification = null;
  },
};

export default function AdminShell({ title, description, actions, children, panel = SUPER_ADMIN }) {
  const { role } = panel;
  const location = useLocation();
  const navigate = useNavigate();
  // Always start in 'checking': with no stored session verifyAdminSession()
  // resolves false at once and the effect below sends the visitor to
  // /admin/login. Starting in 'anonymous' skipped that effect, so /admin with
  // no session sat on the loading screen forever instead of redirecting.
  const [state, setState] = useState('checking');
  const [menuOpen, setMenuOpen] = useState(false);

  // Declared before the early return below, because hooks cannot be
  // conditional. The panel reads every customer record, so nothing in it is
  // ever indexable - set once here rather than remembered on each new screen.
  useSeo({
    title: title ? `${title} · ${role}` : role,
    description: `${brand.name} admin panel`,
    noindex: true,
  });

  useEffect(() => {
    if (state !== 'checking') return;
    let cancelled = false;
    panel.verify().then((ok) => {
      if (cancelled) return;
      if (!ok) {
        navigate(`/admin/login?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
        setState('anonymous');
      } else {
        setState('signed-in');
      }
    });
    return () => { cancelled = true; };
  }, [state, navigate, location.pathname, location.search, panel]);

  // The drawer closes on Escape and whenever the route changes, so a tap that
  // navigates does not leave it hanging open over the new screen.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  if (state !== 'signed-in') return <LoadingScreen label="Checking your admin session" />;

  // Read after the check, which may have refreshed it.
  const admin = panel.getAdmin();

  function signOut() {
    panel.signOut();
    navigate('/admin/login', { replace: true });
  }

  const isActive = (item) =>
    item.exact ? location.pathname === item.to : location.pathname.startsWith(item.to);

  // An account simply named "Admin" reads as the role it has in this panel.
  const accountName = !admin?.name || /^admin$/i.test(admin.name.trim()) ? role : admin.name;
  const initials = accountName
    .split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');

  const brandBlock = (
    <Link to="/admin" className="flex min-w-0 items-center gap-2.5">
      {/* The same AI4RECRUIT logo as the product and the favicon. */}
      <LogoMark className="h-8 flex-shrink-0" alt="" />
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-display text-sm font-semibold text-ink-900">{brand.name}</span>
        <span className="block font-mono text-2xs font-semibold uppercase tracking-eyebrow text-cobalt-600">
          {role}
        </span>
      </span>
    </Link>
  );

  const navLinks = panel.nav.map(({ to, label, Icon, exact }) => (
    <Link
      key={to}
      to={to}
      aria-current={isActive({ to, exact }) ? 'page' : undefined}
      className={`nav-item ${isActive({ to, exact }) ? 'nav-item-active' : ''}`}
    >
      <Icon /> {label}
    </Link>
  ));

  const accountBlock = (
    <>
      <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
        <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-ink-100 font-mono text-2xs font-semibold text-ink-600">
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ink-900">{accountName}</p>
          <p className="truncate text-xs text-ink-400">{admin?.email}</p>
        </div>
      </div>
      <button onClick={signOut} className="nav-item mt-0.5 w-full">
        <LogOutIcon /> Sign out
      </button>
    </>
  );

  return (
    <div className="min-h-screen bg-paper">
      <a
        href="#admin-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-cobalt-600 focus:px-4 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>

      {/* ── Rail (desktop) ── */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-ink-100 bg-white lg:flex">
        <div className="flex h-16 items-center px-5">{brandBlock}</div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">{navLinks}</nav>
        <div className="border-t border-ink-100 p-3">{accountBlock}</div>
      </aside>

      {/* ── Drawer (mobile) ── */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-900/40" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <div className="relative flex h-full w-64 animate-fade-in flex-col bg-white shadow-lg">
            <div className="flex h-16 items-center justify-between gap-2 px-4">
              {brandBlock}
              <button
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="flex-shrink-0 rounded-lg p-2 text-ink-400 hover:bg-ink-50"
              >
                <XIcon />
              </button>
            </div>
            <nav className="flex-1 space-y-0.5 px-3 py-2">{navLinks}</nav>
            <div className="border-t border-ink-100 p-3">{accountBlock}</div>
          </div>
        </div>
      )}

      {/* ── Content ── */}
      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 border-b border-ink-100 bg-paper/85 backdrop-blur">
          <div className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6">
            <button
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              className="-ml-1 flex-shrink-0 rounded-lg p-2 text-ink-500 hover:bg-ink-50 lg:hidden"
            >
              <MenuIcon />
            </button>

            <div className="min-w-0 flex-1">
              {title && (
                <h1 className="truncate font-display text-lg font-semibold text-ink-900">{title}</h1>
              )}
              {description && <p className="truncate text-sm text-ink-500">{description}</p>}
            </div>

            {/* Wraps to its own line on a narrow screen rather than squeezing
                the title - some of these actions are filters and search boxes. */}
            {actions && (
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
                {actions}
              </div>
            )}
          </div>
        </header>

        <main id="admin-main" className="overflow-x-hidden p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
