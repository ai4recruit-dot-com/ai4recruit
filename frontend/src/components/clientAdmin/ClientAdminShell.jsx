import { useEffect, useState } from 'react';
import AdminShell from '../admin/AdminShell.jsx';
import { Alert, ListIcon, UsersIcon, ClipboardIcon, MailIcon, ShieldIcon } from '../ui/index.jsx';
import { errorMessage } from '../../api.js';
import { getClientAdmin, signOutClientAdmin, verifyClientAdmin } from '../../lib/clientAdmin.js';

/*
 * The admin panel on a client's own address: the same shell as the super
 * admin's, with this client's students where customers would be, and no
 * licences or client domains. Those belong to the super admin.
 */
const PANEL = {
  role: 'Admin',
  nav: [
    { to: '/admin', label: 'Overview', exact: true, Icon: ListIcon },
    { to: '/admin/students', label: 'Students', Icon: UsersIcon },
    { to: '/admin/assessments', label: 'Assessments', Icon: ClipboardIcon },
    { to: '/admin/support', label: 'Support', Icon: MailIcon },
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
