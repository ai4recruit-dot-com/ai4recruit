import { Link } from 'react-router-dom';
import ClientAdminShell, { STAGE, day, useLoad } from '../../components/clientAdmin/ClientAdminShell.jsx';
import { clientAdminAPI } from '../../lib/clientAdmin.js';
import { Alert, Badge, EmptyState, Skeleton } from '../../components/ui/index.jsx';

function Stat({ label, value, sub, to }) {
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

export default function ClientAdminOverview() {
  const { data: s, error, loading } = useLoad(clientAdminAPI.stats);

  return (
    <ClientAdminShell title="Overview" description="Students and assessments at a glance">
      {error && <Alert tone="error" title="Could not load">{error}</Alert>}
      {loading && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}
        </div>
      )}
      {!loading && s && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Students" value={s.students.total} sub={`${s.students.activeThisWeek} active this week`} to="/admin/students" />
            <Stat label="Invited" value={s.students.invited} sub="Not started yet" to="/admin/students?stage=invited" />
            <Stat label="Completed" value={s.students.completed} sub={`${s.students.inProgress} in progress`} to="/admin/students?stage=completed" />
            <Stat label="Shortlisted" value={s.students.shortlisted} to="/admin/students?stage=shortlisted" />
            <Stat label="Assessments" value={s.assessments.total} to="/admin/assessments" />
            <Stat label="Job applicants" value={s.jobs.applicants} sub={`${s.jobs.total} job openings`} />
            <Stat label="Interviews" value={s.interviews.total} />
            <Stat label="Offers" value={s.offers.total} sub={`${s.offers.signed} signed`} />
          </div>

          <div className="card">
            <h2 className="text-base font-semibold text-ink-900">Recent students</h2>
            {s.recentStudents.length === 0 ? (
              <EmptyState title="No students yet" description="Students appear here once a recruiter invites them to an assessment." />
            ) : (
              <ul className="mt-3 divide-y divide-ink-100">
                {s.recentStudents.map(r => (
                  <li key={r.email} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-900">{r.name}</p>
                      <p className="truncate text-xs text-ink-500">{[r.position, r.email].filter(Boolean).join(' · ')}</p>
                    </div>
                    <Badge tone={STAGE[r.stage].tone}>{STAGE[r.stage].label}</Badge>
                    <span className="text-xs text-ink-400">{day(r.lastActivityAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </ClientAdminShell>
  );
}
