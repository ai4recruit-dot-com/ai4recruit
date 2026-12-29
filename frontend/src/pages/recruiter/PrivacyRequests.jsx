import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AppShell from '../../components/recruiter/AppShell.jsx';
import PrivacyDesk, { PrivacyStatus } from '../../components/privacy/PrivacyDesk.jsx';
import { errorMessage, recruiterPrivacyAPI } from '../../api.js';
import { getDeployment } from '../../lib/deployment.js';
import { Alert, EmptyState, PlusIcon, Skeleton } from '../../components/ui/index.jsx';

/*
 * On a client's address: the requests people made there, to answer.
 * On our own site: the requests this recruiter made about their own data, which
 * the platform answers.
 */

const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-');

const NewRequest = () => <Link to="/privacy/request" className="btn-primary btn-sm"><PlusIcon /> New request</Link>;

function OwnRequests() {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    let cancelled = false;
    recruiterPrivacyAPI.list()
      .then(data => { if (!cancelled) setState({ data, error: '' }); })
      .catch(err => { if (!cancelled) setState({ data: null, error: errorMessage(err, 'Could not load your requests.') }); });
    return () => { cancelled = true; };
  }, []);

  if (state.error) return <Alert tone="error" title="Could not load">{state.error}</Alert>;
  if (!state.data) return <Skeleton className="h-24 w-full" />;
  const { data: rows, types } = state.data;
  if (!rows.length) {
    return (
      <EmptyState
        title="No privacy requests"
        description="Ask for a summary of your personal data, or have it corrected or erased. We reply within 90 days."
        action={<NewRequest />}
      />
    );
  }
  return (
    <ul className="card-flush divide-y divide-ink-100">
      {rows.map(r => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-ink-900">{types[r.type] || r.type}</p>
            <p className="text-xs text-ink-500"><span className="font-mono">{r.id}</span> · made {day(r.createdAt)} · reply due by {day(r.dueBy)}</p>
          </div>
          <PrivacyStatus status={r.status} />
        </li>
      ))}
    </ul>
  );
}

export default function PrivacyRequests() {
  const onClientDomain = !!getDeployment();
  return (
    <AppShell
      title="Privacy requests"
      description={onClientDomain ? 'Personal data requests made on this site, due within 90 days' : 'Requests you made about your own personal data'}
      actions={<NewRequest />}
    >
      {onClientDomain
        ? <PrivacyDesk api={recruiterPrivacyAPI} emptyText="When someone asks to see, correct or erase their data on this site, it appears here." />
        : <OwnRequests />}
    </AppShell>
  );
}
