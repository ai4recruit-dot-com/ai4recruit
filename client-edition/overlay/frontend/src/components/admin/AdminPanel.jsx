// The admin panel's frame, and helpers its pages share.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AdminShell from './AdminShell.jsx';
import {
  Alert, ListIcon, UsersIcon, SettingsIcon, CardIcon, MailIcon, SparkIcon, ShieldIcon,
} from '../ui/index.jsx';
import { errorMessage } from '../../api.js';
import { getAdmin, signOutAdmin, verifyAdmin } from '../../lib/admin.js';
import { licenceDay, licenceStatus } from '../../lib/licence.js';

const PANEL = {
  role: 'Admin',
  nav: [
    { to: '/admin', label: 'Overview', exact: true, Icon: ListIcon },
    { to: '/admin/candidates', label: 'Candidates', Icon: UsersIcon },
    { to: '/admin/team', label: 'Team', Icon: SettingsIcon },
    { to: '/admin/licence', label: 'Licence', Icon: CardIcon },
    { to: '/admin/support', label: 'Support', Icon: MailIcon },
    { to: '/admin/ai', label: 'AI usage', Icon: SparkIcon },
    { to: '/admin/privacy', label: 'Privacy requests', Icon: ShieldIcon },
  ],
  getAdmin,
  verify: verifyAdmin,
  signOut: signOutAdmin,
};

export default function AdminPanel({ children, ...rest }) {
  return (
    <AdminShell panel={PANEL} {...rest}>
      <LicenceNotice />
      {children}
    </AdminShell>
  );
}

function LicenceNotice() {
  const { readOnly, endingSoon, title, message, endsAt, renewal } = licenceStatus(getAdmin()?.licence);
  if (!readOnly && !endingSoon) return null;
  const contact = renewal && (
    <> To renew, write to <a href={`mailto:${renewal.email}`} className="font-medium underline">{renewal.email}</a>.</>
  );
  return (
    <Alert tone="warn" title={readOnly ? title : `The licence ends on ${licenceDay(endsAt)}`} className="mb-6">
      {readOnly ? `${message} Everything already here stays available.` : 'After that date nothing new can be created.'}
      {contact}
    </Alert>
  );
}

/** One figure in the panel. */
export function Stat({ label, value, sub, to }) {
  const body = (
    <>
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p className="text-2xl font-bold tabular-nums text-ink-900">{Number(value || 0).toLocaleString()}</p>
      {sub && <p className="mt-1 text-xs text-ink-400">{sub}</p>}
    </>
  );
  const base = 'block rounded-xl border border-ink-200 bg-white p-4';
  return to
    ? <Link to={to} className={`${base} transition-all hover:border-cobalt-300 hover:shadow-sm`}>{body}</Link>
    : <div className={base}>{body}</div>;
}

/** Loads a page's data once the session is confirmed. */
export function useLoad(load, deps = []) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  useEffect(() => {
    let cancelled = false;
    setState(s => ({ ...s, error: '', loading: true }));
    verifyAdmin()
      .then(ok => (ok ? load() : new Promise(() => {}))) // signed out: the shell opens the sign-in page
      .then(data => { if (!cancelled) setState({ data, error: '', loading: false }); })
      .catch(err => {
        if (!cancelled) setState(s => ({ ...s, error: errorMessage(err, 'This could not be loaded. Try again.'), loading: false }));
      });
    return () => { cancelled = true; };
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

export function Table({ head, children }) {
  return (
    <div className="card-flush overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="border-b border-ink-100 bg-ink-50/60">
          <tr>{head.map(h => <th key={h} className="table-head px-5 py-3 text-left">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-ink-100">{children}</tbody>
      </table>
    </div>
  );
}
