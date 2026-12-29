import ClientAdminShell, { day, useLoad } from '../../components/clientAdmin/ClientAdminShell.jsx';
import { LicenceCard, LicenceFootnote, LicenceNotice } from '../../components/common/LicenceCard.jsx';
import PrivacyDesk from '../../components/privacy/PrivacyDesk.jsx';
import { clientAdminAPI } from '../../lib/clientAdmin.js';
import { Alert, Badge, EmptyState, Skeleton } from '../../components/ui/index.jsx';

/* The plain pages of the client admin panel: assessments, licence, support, privacy. */

const STATUS_TONE = {
  open: 'yellow', 'in-progress': 'blue', resolved: 'green', completed: 'green', closed: 'neutral', rejected: 'neutral',
};
const words = (s) => {
  const t = String(s || '').replace(/-/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const StatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status] || 'neutral'}>{words(status)}</Badge>;

function ListPage({ title, description, load, emptyTitle, emptyText, children }) {
  const { data, error, loading } = useLoad(load);
  const rows = data?.data || [];
  return (
    <ClientAdminShell title={title} description={description}>
      {error && <Alert tone="error" title="Could not load">{error}</Alert>}
      {loading && <Skeleton className="h-56 w-full" />}
      {!loading && !error && (rows.length
        ? children(rows)
        : <EmptyState title={emptyTitle} description={emptyText} />)}
    </ClientAdminShell>
  );
}

function Table({ head, children }) {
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

export function ClientAdminAssessments() {
  return (
    <ListPage
      title="Assessments"
      description="Created by your recruiters"
      load={clientAdminAPI.assessments}
      emptyTitle="No assessments yet"
      emptyText="Assessments appear here once a recruiter creates one in the recruiter panel."
    >
      {(rows) => (
        <Table head={['Assessment', 'Candidates', 'Started', 'Completed', 'Average score', 'Created']}>
          {rows.map(a => (
            <tr key={a.id}>
              <td className="px-5 py-3.5 font-medium text-ink-900">{a.position}</td>
              <td className="px-5 py-3.5 tabular-nums">{a.students}</td>
              <td className="px-5 py-3.5 tabular-nums">{a.started}</td>
              <td className="px-5 py-3.5 tabular-nums">{a.completed}</td>
              <td className="px-5 py-3.5 tabular-nums">{a.averagePercent === null ? '-' : `${a.averagePercent}%`}</td>
              <td className="px-5 py-3.5 text-ink-500">{day(a.createdAt)}</td>
            </tr>
          ))}
        </Table>
      )}
    </ListPage>
  );
}

export function ClientAdminSupport() {
  return (
    <ListPage
      title="Support"
      description="Questions sent from this site, and the answers"
      load={clientAdminAPI.support}
      emptyTitle="No support questions"
      emptyText="Questions sent with the help button on this site appear here, with our answers."
    >
      {(rows) => (
        <ul className="space-y-4">
          {rows.map(q => (
            <li key={q.id} className="card">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="min-w-0 flex-1 text-sm font-semibold text-ink-900">{q.subject}</h2>
                <StatusBadge status={q.status} />
              </div>
              <p className="mt-1 text-xs text-ink-400">{[q.name, q.email, day(q.createdAt), q.id].filter(Boolean).join(' · ')}</p>
              <p className="mt-3 whitespace-pre-wrap text-sm text-ink-700">{q.message}</p>
              {q.replies.map(r => (
                <div key={r.at} className="mt-3 rounded-lg bg-paper p-3">
                  <p className="text-xs text-ink-400">Reply · {day(r.at)}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink-700">{r.body}</p>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </ListPage>
  );
}

/** Read-only: the super admin sets the dates. The shell already says so when it has lapsed. */
export function ClientAdminLicence() {
  const { data, error, loading } = useLoad(clientAdminAPI.licence);
  return (
    <ClientAdminShell title="Licence" description="When your licence runs">
      {error && <Alert tone="error" title="Could not load">{error}</Alert>}
      {loading && <Skeleton className="h-48 max-w-2xl" />}
      {!loading && data && (
        <div className="max-w-2xl space-y-6">
          {data.licence.active && <LicenceNotice licence={data.licence} />}
          <LicenceCard data={data} />
          <LicenceFootnote />
        </div>
      )}
    </ClientAdminShell>
  );
}

export function ClientAdminPrivacy() {
  return (
    <ClientAdminShell title="Privacy requests" description="Personal data requests made on this site, due within 90 days">
      <PrivacyDesk
        api={clientAdminAPI.privacy}
        emptyText="When someone asks to see, correct or erase their data on this site, it appears here."
      />
    </ClientAdminShell>
  );
}
