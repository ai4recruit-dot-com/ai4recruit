import { Navigate, useLocation } from 'react-router-dom';
import { isLoggedIn } from '../lib/auth.js';

/**
 * Gates recruiter routes. Remembers where the user was heading so signing in
 * returns them there instead of dumping them on the dashboard.
 */
export default function PrivateRoute({ children }) {
  const location = useLocation();

  if (!isLoggedIn()) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return children;
}
