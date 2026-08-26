import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getAdmin, getAdminToken, clearAdminAuth, isAdminSignedIn } from '../../lib/adminAuth.js';
import { adminAPI } from '../../api.js';
import { LoadingScreen } from '../ui.jsx';

/**
 * Admin panel chrome and route guard in one.
 *
 * Visually distinct from the recruiter app on purpose — a dark rail and a
 * different accent — because an operator with both open should never have to
 * check the URL to know which one they are typing into.
 *
 * Like the recruiter guard, the session is confirmed with the API before
 * anything renders. Reading `exp` out of the stored token cannot verify a
 * signature, so a hand-written token would otherwise paint the whole customer
 * list before the first request failed.
 */

const NAV = [
  { to: '/admin', label: 'Overview', exact: true, icon: '▦' },
  { to: '/admin/customers', label: 'Customers', icon: '▤' },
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

export default function AdminShell({ title, description, actions, children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const admin = getAdmin();
  const [state, setState] = useState(() => (isAdminSignedIn() ? 'checking' : 'anonymous'));

  useEffect(() => {
    if (state !== 'checking') return;
    let cancelled = false;
    verifyAdminSession().then((ok) => {
      if (cancelled) return;
      if (!ok) {
        navigate(`/admin/login?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
        setState('anonymous');
      } else {
        setState('signed-in');
      }
    });
    return () => { cancelled = true; };
  }, [state, navigate, location.pathname, location.search]);

  if (state !== 'signed-in') return <LoadingScreen label="Checking your admin session" />;

  function signOut() {
    clearAdminAuth();
    verifiedToken = null;
    verification = null;
    navigate('/admin/login', { replace: true });
  }

  const isActive = (item) =>
    item.exact ? location.pathname === item.to : location.pathname.startsWith(item.to);

  const initials = (admin?.name || 'A')
    .split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');

  return (
    <div className="min-h-screen bg-ink-50 flex">
      {/* Rail */}
      <aside className="hidden md:flex w-60 flex-shrink-0 bg-ink-900 text-white flex-col">
        <div className="px-5 py-5 border-b border-ink-800">
          <Link to="/admin" className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-cobalt-600 rounded-lg flex items-center justify-center font-bold text-sm">A</div>
            <div className="leading-tight">
              <p className="font-semibold text-sm">AI4RECRUIT</p>
              <p className="text-[10px] uppercase tracking-wider text-cobalt-400 font-semibold">Admin</p>
            </div>
          </Link>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV.map(item => (
            <Link
              key={item.to}
              to={item.to}
              className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive(item) ? 'bg-cobalt-600 text-white font-medium' : 'text-ink-300 hover:bg-ink-800 hover:text-white'
              }`}
            >
              <span className="text-xs opacity-70">{item.icon}</span>
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="px-3 py-4 border-t border-ink-800">
          <div className="flex items-center gap-2.5 px-2 mb-2">
            <div className="w-8 h-8 rounded-full bg-ink-700 flex items-center justify-center text-xs font-semibold flex-shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium truncate">{admin?.name || 'Admin'}</p>
              <p className="text-[10px] text-ink-500 truncate">{admin?.email}</p>
            </div>
          </div>
          <button
            onClick={signOut}
            className="w-full text-left px-3 py-2 rounded-lg text-xs text-ink-400 hover:bg-ink-800 hover:text-white transition-colors"
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile bar — the rail is hidden below md */}
        <div className="md:hidden bg-ink-900 text-white px-4 py-3 flex items-center justify-between">
          <Link to="/admin" className="flex items-center gap-2">
            <div className="w-7 h-7 bg-cobalt-600 rounded-lg flex items-center justify-center font-bold text-xs">A</div>
            <span className="text-sm font-semibold">Admin</span>
          </Link>
          <div className="flex items-center gap-3">
            {NAV.map(item => (
              <Link
                key={item.to}
                to={item.to}
                className={`text-xs ${isActive(item) ? 'text-white font-semibold' : 'text-ink-400'}`}
              >
                {item.label}
              </Link>
            ))}
            <button onClick={signOut} className="text-xs text-ink-400">Sign out</button>
          </div>
        </div>

        <header className="bg-white border-b border-ink-200 px-6 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-ink-900">{title}</h1>
              {description && <p className="text-sm text-ink-500 mt-0.5">{description}</p>}
            </div>
            {actions}
          </div>
        </header>

        <main className="flex-1 p-6 overflow-x-hidden">{children}</main>
      </div>
    </div>
  );
}
