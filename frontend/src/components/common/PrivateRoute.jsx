import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { isLoggedIn, getToken, clearAuth, saveUser } from '../../lib/auth.js';
import { authAPI } from '../../api.js';
import { LoadingScreen } from '../ui/index.jsx';

/**
 * Gates recruiter routes.
 *
 * `isLoggedIn()` only reads the `exp` claim out of the stored token - it cannot
 * check the signature, because the signing key lives on the server. On its own
 * that is enough to skip a doomed request, but not enough to gate a route: a
 * hand-written token with a distant `exp` passed the check and the whole
 * dashboard rendered. Every API call then failed, but the shell, the navigation
 * and the page structure were all visible first.
 *
 * So the token is confirmed with the API once per page load. The result is
 * cached in a module-level promise, so moving between guarded routes does not
 * re-verify, and a token that has been revoked server-side stops working here
 * rather than only at the next data fetch.
 */

let verification = null;      // Promise<boolean> for the token below
let verifiedToken = null;

function verifySession() {
  const token = getToken();
  if (!token) return Promise.resolve(false);

  // A different token (fresh sign-in, profile rename re-issue) needs its own check.
  if (verifiedToken !== token) {
    verifiedToken = token;
    verification = authAPI.me()
      .then(({ user }) => {
        // The server's view of the account wins - plan changes made elsewhere
        // land here without a sign-out.
        if (user) saveUser(user);
        return true;
      })
      .catch((err) => {
        // Only an authentication failure means "not signed in". A network blip
        // or a 500 must not sign the user out mid-session.
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          clearAuth();
          verifiedToken = null;
          verification = null;
          return false;
        }
        return true;
      });
  }

  return verification;
}

export default function PrivateRoute({ children }) {
  const location = useLocation();
  const [state, setState] = useState(() => (isLoggedIn() ? 'checking' : 'anonymous'));

  useEffect(() => {
    if (state !== 'checking') return;
    let cancelled = false;
    verifySession().then((ok) => {
      if (!cancelled) setState(ok ? 'signed-in' : 'anonymous');
    });
    return () => { cancelled = true; };
  }, [state]);

  if (state === 'anonymous') {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  // Nothing of the application renders until the token has been confirmed.
  if (state === 'checking') return <LoadingScreen label="Checking your session" />;

  return children;
}
