import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import DailyTrends from '../../components/admin/DailyTrends.jsx';
import { adminAPI, errorMessage } from '../../api.js';

/** One headline number. `tone` is reserved for figures that need attention. */
function Stat({ label, value, sub, tone = 'neutral', to }) {
  const tones = {
    neutral: 'text-ink-900',
    good: 'text-green-600',
    warn: 'text-amber-600',
    accent: 'text-cobalt-600',
  };

  const body = (
    <>
      <p className="text-xs font-medium text-ink-500 uppercase tracking-wide mb-1.5">{label}</p>
      <p className={`text-2xl font-bold tabular-nums ${tones[tone]}`}>{value}</p>
      {sub && <p className="text-xs text-ink-400 mt-1">{sub}</p>}
    </>
  );

  const base = 'bg-white border border-ink-200 rounded-xl p-4';
  return to
    ? <Link to={to} className={`${base} block hover:border-cobalt-300 hover:shadow-sm transition-all`}>{body}</Link>
    : <div className={base}>{body}</div>;
}

export default function AdminDashboard() {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    adminAPI.stats()
      .then(data => { if (!cancelled) setStats(data); })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load the overview.')); })
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, []);

  const c = stats?.customers;
  const l = stats?.licences;

  return (
    <AdminShell
      title="Overview"
      description="Recruiters and the companies they hire for"
      actions={
        stats && (
          <p className="text-xs text-ink-400">
            Updated {new Date(stats.generatedAt).toLocaleTimeString()}
          </p>
        )
      }
    >
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-6">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="bg-white border border-ink-200 rounded-xl h-24 animate-pulse" />
          ))}
        </div>
      ) : stats ? (
        <div className="space-y-6">
          {/* Headline: the licence book. */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat
              label="Customers"
              value={c.total.toLocaleString()}
              sub={`${stats.companies.total} ${stats.companies.total === 1 ? 'company' : 'companies'}`}
              to="/admin/customers"
            />
            <Stat
              label="Active licences"
              value={(l?.active ?? 0).toLocaleString()}
              sub="12-month licences running now"
              tone="good"
              to="/admin/licences?filter=licensed"
            />
            <Stat
              label="On trial"
              value={(l?.trialsRunning ?? 0).toLocaleString()}
              sub={`${l?.trialHours || 48}-hour trials running now`}
              to="/admin/licences?filter=trial"
            />
            <Stat
              label="New this week"
              value={c.newThisWeek.toLocaleString()}
              sub={`${c.newThisMonth} in the last 30 days`}
            />
          </div>

          {/* Renewals coming up: the one thing on this page that is a task. */}
          {l?.expiring30 > 0 && (
            <Link
              to="/admin/licences?filter=expiring"
              className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 transition-colors hover:bg-amber-100 sm:flex-row sm:items-center"
            >
              <span
                className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-full bg-amber-200 text-lg font-bold text-amber-900"
                aria-hidden="true"
              >
                {l.expiring30}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-amber-900">
                  {l.expiring30 === 1 ? 'A 12-month licence is due for renewal this month' : `${l.expiring30} licences are due for renewal this month`}
                  {l.expiring7 > 0 && ` - ${l.expiring7} within a week`}
                </span>
                <span className="mt-0.5 block text-sm text-amber-800">
                  Reminders go out automatically. A personal renewal notice from the Licences page usually closes it faster.
                </span>
              </span>
              <span className="flex-shrink-0 text-sm font-semibold text-amber-900">Open renewals →</span>
            </Link>
          )}

          {/* Day by day, for a chosen range: the tiles above are all-time. */}
          <DailyTrends />

          {/* Where every account stands. Read-only is never locked out. */}
          {l && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Stat
                label="Renewals due"
                value={l.expiring30.toLocaleString()}
                sub={`12-month licences ending soon · ${l.expiring7} within 7 days`}
                tone={l.expiring30 > 0 ? 'warn' : 'neutral'}
                to="/admin/licences?filter=expiring"
              />
              <Stat
                label="Expired licences"
                value={l.expired.toLocaleString()}
                sub="Read-only until renewed"
                tone={l.expired > 0 ? 'warn' : 'neutral'}
                to="/admin/licences?filter=expired"
              />
              <Stat
                label="Trials ended"
                value={l.trialsEnded.toLocaleString()}
                sub="Read-only - follow up for a licence"
                tone={l.trialsEnded > 0 ? 'warn' : 'neutral'}
                to="/admin/licences?filter=trial-ended"
              />
              <Stat
                label="Paused / old plan"
                value={`${l.suspended} / ${l.legacy}`}
                sub="Paused by an operator · on an old monthly plan"
                to="/admin/licences?filter=legacy"
              />
            </div>
          )}

          {/* Engagement + data quality */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat
              label="Active this week"
              value={c.activeThisWeek.toLocaleString()}
              sub="Signed in within 7 days"
            />
            <Stat
              label="Never signed in"
              value={c.neverLoggedIn.toLocaleString()}
              sub="Signed up but never returned"
              tone={c.neverLoggedIn > 0 ? 'warn' : 'neutral'}
              to="/admin/customers?sort=createdAt"
            />
            <Stat
              label="Assessments created"
              value={stats.usage.assessmentsCreated.toLocaleString()}
              sub="All time, across all customers"
            />
            <Stat
              label="Company details on file"
              value={`${c.withCompanyDetails}/${c.total}`}
              sub={
                c.total
                  ? `${Math.round((c.withCompanyDetails / c.total) * 100)}% complete`
                  : 'No customers yet'
              }
              tone={c.total && c.withCompanyDetails < c.total ? 'warn' : 'good'}
              to="/admin/customers?hasCompany=false"
            />
          </div>

          {c.total === 0 && (
            <div className="bg-white border border-ink-200 rounded-xl p-10 text-center">
              <p className="text-sm font-medium text-ink-700">No customers yet</p>
              <p className="text-xs text-ink-500 mt-1">
                Recruiter accounts appear here as soon as they sign up.
              </p>
            </div>
          )}
        </div>
      ) : null}
    </AdminShell>
  );
}
