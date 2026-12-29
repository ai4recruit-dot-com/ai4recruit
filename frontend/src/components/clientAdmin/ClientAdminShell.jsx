import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AdminShell from '../admin/AdminShell.jsx';
import {
  Alert, ListIcon, UsersIcon, ClipboardIcon, CardIcon, MailIcon, SparkIcon, ShieldIcon,
} from '../ui/index.jsx';
import { errorMessage } from '../../api.js';
import { getClientAdmin, signOutClientAdmin, verifyClientAdmin } from '../../lib/clientAdmin.js';

/*
 * The admin panel on a client's own address: the same shell as the super
 * admin's, about this one company: its candidates, its licence (to read; the
 * super admin sets it), its own AI key and the requests made on its address.
 */
const PANEL = {
  role: 'Admin',
  nav: [
    { to: '/admin', label: 'Overview', exact: true, Icon: ListIcon },
    { to: '/admin/candidates', label: 'Candidates', Icon: UsersIcon },
    { to: '/admin/assessments', label: 'Assessments', Icon: ClipboardIcon },
    { to: '/admin/licence', label: 'Licence', Icon: CardIcon },
    { to: '/admin/support', label: 'Support', Icon: MailIcon },
    { to: '/admin/ai', label: 'AI usage', Icon: SparkIcon },
    { to: '/admin/privacy', label: 'Privacy requests', Icon: ShieldIcon },
  ],
  getAdmin: getClientAdmin,
  verify: verifyClientAdmin,
  signOut: signOutClientAdmin,
};

export default function ClientAdminShell({ children, ...rest }) {
  return (
    <AdminShell panel={PANEL} {...rest}>
      <ReadOnlyNotice />
      {children}
    </AdminShell>
  );
}

/** Rendered inside the shell, so it reads the account the check just refreshed. */
function ReadOnlyNotice() {
  const admin = getClientAdmin();
  if (!admin?.readOnly) return null;
  return (
    <Alert tone="warn" title="This account is read-only" className="mb-6">
      {admin.message || 'Everything is still here, and nothing new can be created until it is renewed.'}
    </Alert>
  );
}

/** One figure in the panel. */
export function Stat({ label, value, sub, to }) {
  const body = (
    <>
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p className="text-2xl font-bold tabular-nums text-ink-900">{typeof value === 'string' ? value : Number(value || 0).toLocaleString()}</p>
      {sub && <p className="mt-1 text-xs text-ink-400">{sub}</p>}
    </>
  );
  const base = 'block rounded-xl border border-ink-200 bg-white p-4';
  return to
    ? <Link to={to} className={`${base} transition-all hover:border-cobalt-300 hover:shadow-sm`}>{body}</Link>
    : <div className={base}>{body}</div>;
}

/** Loads once per `deps` change. { data, error, loading } */
export function useLoad(load, deps = []) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  useEffect(() => {
    let cancelled = false;
    setState(s => ({ ...s, error: '', loading: true }));
    // Signed out: the shell is already sending this visitor to the sign-in page.
    verifyClientAdmin()
      .then(ok => (ok ? load() : new Promise(() => {})))
      .then(data => { if (!cancelled) setState({ data, error: '', loading: false }); })
      .catch(err => {
        if (!cancelled) setState(s => ({ ...s, error: errorMessage(err, 'This could not be loaded. Try again.'), loading: false }));
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export const day = (iso) => (iso
  ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  : '-');

export const STAGE = {
  invited: { label: 'Invited', tone: 'neutral' },
  'in-progress': { label: 'In progress', tone: 'yellow' },
  completed: { label: 'Completed', tone: 'green' },
};
