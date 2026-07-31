import { useNavigate, useLocation, Link } from 'react-router-dom';
import { ArrowLeftIcon, HomeIcon } from './ui.jsx';

// Routes where a Back / Home bar makes no sense:
//  - the landing page is itself "home"
//  - auth screens are entry points (nothing to go "back" to, and the user
//    is not yet logged in so a dashboard "Home" would bounce to /login)
//  - candidate- and interview-facing routes are for external participants,
//    not recruiters, so sending them to the auth-gated dashboard would break
const EXCLUDED_EXACT = new Set([
  '/', '/login', '/signup', '/forgot-password', '/reset-password',
]);
const EXCLUDED_PREFIXES = ['/assess/', '/offer/', '/interview/'];

function isHidden(pathname) {
  if (EXCLUDED_EXACT.has(pathname)) return true;
  return EXCLUDED_PREFIXES.some(p => pathname.startsWith(p));
}

export default function TopNav() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  if (isHidden(pathname)) return null;

  // Home already? Then Back is the only useful control.
  const atHome = pathname === '/recruiter';

  return (
    <div className="sticky top-0 z-40 border-b border-ink-100 bg-paper/80 backdrop-blur">
      <div className="mx-auto flex h-12 max-w-6xl items-center gap-2 px-4 sm:px-6">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Go back"
          className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-white px-3 py-1.5 text-sm font-medium text-ink-700 shadow-sm transition hover:border-ink-300 hover:text-ink-900 active:scale-[0.97]"
        >
          <ArrowLeftIcon size={16} />
          <span className="hidden sm:inline">Back</span>
        </button>

        {!atHome && (
          <Link
            to="/recruiter"
            aria-label="Go to dashboard"
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-ink-500 transition hover:bg-ink-50 hover:text-ink-900 active:scale-[0.97]"
          >
            <HomeIcon size={16} />
            <span className="hidden sm:inline">Home</span>
          </Link>
        )}
      </div>
    </div>
  );
}
