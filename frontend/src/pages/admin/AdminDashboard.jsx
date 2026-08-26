import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import { adminAPI, billingAPI, errorMessage } from '../../api.js';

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

const PLAN_COLOURS = { free: 'bg-ink-400', growth: 'bg-cobalt-500', scale: 'bg-green-500' };

function PlanBar({ plans, total, catalogue }) {
  // Labels come from the catalogue so a renamed tier reads correctly here; the
  // colours stay local because they are presentation, not data.
  const rows = (catalogue?.length ? catalogue : [{ id: 'free' }, { id: 'growth' }, { id: 'scale' }])
    .map(p => ({ id: p.id, label: p.name || p.id, colour: PLAN_COLOURS[p.id] || 'bg-ink-300' }));

  return (
    <div className="space-y-3">
      {/* A single proportional bar reads faster than three separate numbers. */}
      <div className="flex h-2.5 rounded-full overflow-hidden bg-ink-100">
        {rows.map(row => {
          const count = plans?.[row.id] || 0;
          if (!count) return null;
          return (
            <div
              key={row.id}
              className={row.colour}
              style={{ width: `${(count / Math.max(1, total)) * 100}%` }}
              title={`${row.label}: ${count}`}
            />
          );
        })}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {rows.map(row => {
          const count = plans?.[row.id] || 0;
          const pct = total ? Math.round((count / total) * 100) : 0;
          return (
            <Link
              key={row.id}
              to={`/admin/customers?plan=${row.id}`}
              className="group"
            >
              <div className="flex items-center gap-1.5 mb-0.5">
                <span className={`w-2 h-2 rounded-full ${row.colour}`} />
                <span className="text-xs text-ink-500 group-hover:text-ink-800 transition-colors">{row.label}</span>
              </div>
              <p className="text-sm font-semibold text-ink-900 tabular-nums">
                {count} <span className="text-xs font-normal text-ink-400">({pct}%)</span>
              </p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export default function AdminDashboard() {
  const [stats, setStats] = useState(null);
  const [catalogue, setCatalogue] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    adminAPI.stats()
      .then(data => { if (!cancelled) setStats(data); })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load the overview.')); })
      .finally(() => { if (!cancelled) setLoading(false); });

    // Plan names and prices live in one place on the server; the legend reads
    // them rather than keeping its own copy.
    billingAPI.getPlans()
      .then(data => { if (!cancelled) setCatalogue(data.plans || []); })
      .catch(() => { /* falls back to plan ids */ });

    return () => { cancelled = true; };
  }, []);

  const c = stats?.customers;
  const conversion = c?.total ? Math.round((c.paying / c.total) * 100) : 0;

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
          {/* Headline */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat
              label="Customers"
              value={c.total.toLocaleString()}
              sub={`${stats.companies.total} ${stats.companies.total === 1 ? 'company' : 'companies'}`}
              to="/admin/customers"
            />
            <Stat
              label="Paying"
              value={c.paying.toLocaleString()}
              sub={`${conversion}% of all customers`}
              tone="good"
              to="/admin/customers?plan=growth"
            />
            <Stat
              label="MRR"
              value={stats.revenue.mrrDisplay}
              sub={`₹${(stats.revenue.arpuPaise / 100).toLocaleString('en-IN')} average per customer`}
              tone="accent"
            />
            <Stat
              label="New this week"
              value={c.newThisWeek.toLocaleString()}
              sub={`${c.newThisMonth} in the last 30 days`}
            />
          </div>

          <div className="grid lg:grid-cols-3 gap-6">
            {/* Plan mix */}
            <div className="bg-white border border-ink-200 rounded-xl p-5 lg:col-span-2">
              <h2 className="text-sm font-semibold text-ink-900 mb-4">Plan distribution</h2>
              <PlanBar plans={stats.plans} total={c.total} catalogue={catalogue} />
            </div>

            {/* The one number worth acting on today */}
            <div className="bg-white border border-ink-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-ink-900 mb-1">Ready to upgrade</h2>
              <p className="text-xs text-ink-500 mb-4">
                Free accounts that have used all three assessments
              </p>
              <p className="text-3xl font-bold text-amber-600 tabular-nums">{stats.upgradeReady}</p>
              {stats.upgradeReady > 0 && (
                <Link
                  to="/admin/customers?plan=free&sort=assessments"
                  className="inline-block mt-3 text-xs text-cobalt-600 hover:underline font-medium"
                >
                  See who they are →
                </Link>
              )}
            </div>
          </div>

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
