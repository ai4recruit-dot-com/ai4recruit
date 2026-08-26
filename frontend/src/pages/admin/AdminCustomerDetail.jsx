import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import { adminAPI, errorMessage } from '../../api.js';

/*
 * One customer in full.
 *
 * Everything here is about the recruiter and their company. Their assessments
 * appear as titles and counts, and candidates only as numbers — the people a
 * customer is interviewing are the customer's data, not ours to browse.
 */

const PLAN_TONES = {
  free: 'bg-ink-100 text-ink-700',
  growth: 'bg-cobalt-100 text-cobalt-800',
  scale: 'bg-green-100 text-green-800',
};

function Row({ label, value, href }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-ink-100 last:border-0">
      <span className="text-xs text-ink-500 flex-shrink-0 pt-0.5">{label}</span>
      {value ? (
        href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-sm text-cobalt-600 hover:underline text-right break-all"
          >
            {value}
          </a>
        ) : (
          <span className="text-sm text-ink-800 text-right break-words">{value}</span>
        )
      ) : (
        <span className="text-sm text-ink-300 italic">Not provided</span>
      )}
    </div>
  );
}

function Metric({ label, value, sub }) {
  return (
    <div className="bg-white border border-ink-200 rounded-xl p-4">
      <p className="text-xs text-ink-500 uppercase tracking-wide mb-1">{label}</p>
      <p className="text-xl font-bold text-ink-900 tabular-nums">{value}</p>
      {sub && <p className="text-xs text-ink-400 mt-0.5">{sub}</p>}
    </div>
  );
}

const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;

export default function AdminCustomerDetail() {
  const { email } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    adminAPI.customer(email)
      .then(d => { if (!cancelled) setData(d); })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load this customer.')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [email]);

  const customer = data?.customer;

  return (
    <AdminShell
      title={customer?.name || 'Customer'}
      description={customer?.email || email}
      actions={
        <Link to="/admin/customers" className="text-sm text-cobalt-600 hover:underline">
          ← All customers
        </Link>
      }
    >
      {loading && (
        <div className="space-y-4">
          <div className="h-28 bg-white border border-ink-200 rounded-xl animate-pulse" />
          <div className="h-64 bg-white border border-ink-200 rounded-xl animate-pulse" />
        </div>
      )}

      {error && !loading && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-5">
          <p className="text-sm text-red-700">{error}</p>
          <Link to="/admin/customers" className="text-xs text-cobalt-600 hover:underline mt-2 inline-block">
            Back to customers
          </Link>
        </div>
      )}

      {customer && !loading && (
        <div className="space-y-6">
          {/* Identity */}
          <div className="bg-white border border-ink-200 rounded-xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 mb-1">
                  <h2 className="text-lg font-bold text-ink-900">{customer.name}</h2>
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${PLAN_TONES[customer.plan]}`}>
                    {customer.planName}
                  </span>
                </div>
                <a href={`mailto:${customer.email}`} className="text-sm text-cobalt-600 hover:underline">
                  {customer.email}
                </a>
                <p className="text-xs text-ink-400 mt-1.5">
                  Joined {dateTime(customer.createdAt) || 'unknown'}
                  {customer.lastLoginAt
                    ? ` · last seen ${dateTime(customer.lastLoginAt)}`
                    : ' · never signed in'}
                </p>
              </div>

              <div className="text-right">
                <p className="text-xs text-ink-500 mb-1">Profile completeness</p>
                <div className="flex items-center gap-2">
                  <div className="w-24 h-1.5 bg-ink-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${customer.profileCompleteness === 100 ? 'bg-green-500' : customer.profileCompleteness >= 50 ? 'bg-amber-500' : 'bg-red-400'}`}
                      style={{ width: `${customer.profileCompleteness}%` }}
                    />
                  </div>
                  <span className="text-xs font-semibold text-ink-700 tabular-nums">
                    {customer.profileCompleteness}%
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Usage */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Metric
              label="Assessments"
              value={data.activity.assessments}
              sub={`${customer.usage.assessmentsCreated} created all time`}
            />
            <Metric
              label="Free allowance"
              value={
                customer.usage.freeAssessmentsRemaining === null
                  ? 'Unlimited'
                  : `${customer.usage.freeAssessmentsUsed}/3 used`
              }
              sub={
                customer.usage.freeAssessmentsRemaining === null
                  ? 'On a paid plan'
                  : `${customer.usage.freeAssessmentsRemaining} remaining`
              }
            />
            <Metric
              label="Candidates"
              value={data.activity.candidateSessions}
              sub={`${data.activity.completedSessions} completed`}
            />
            <Metric
              label="Interviews"
              value={data.activity.interviews}
              sub={
                customer.usage.candidateLimit === null
                  ? 'Unlimited invites'
                  : `${customer.usage.candidatesThisMonth}/${customer.usage.candidateLimit} invites this month`
              }
            />
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Company */}
            <div className="bg-white border border-ink-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-ink-900 mb-3">Company</h3>
              <Row label="Company name" value={customer.companyName} />
              <Row
                label="Website"
                value={customer.companyWebsite?.replace(/^https?:\/\//, '')}
                href={customer.companyWebsite}
              />
              <Row label="Industry" value={customer.industry} />
              <Row label="Company size" value={customer.companySize ? `${customer.companySize} employees` : null} />
              <Row label="Country" value={customer.country} />
              <Row label="Email domain" value={customer.domain} />
            </div>

            {/* Contact + billing */}
            <div className="space-y-6">
              <div className="bg-white border border-ink-200 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-ink-900 mb-3">Contact</h3>
                <Row label="Full name" value={customer.name} />
                <Row label="Job title" value={customer.jobTitle} />
                <Row label="Email" value={customer.email} href={`mailto:${customer.email}`} />
                <Row label="Phone" value={customer.phone} href={customer.phone ? `tel:${customer.phone}` : null} />
              </div>

              <div className="bg-white border border-ink-200 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-ink-900 mb-3">Billing</h3>
                <Row label="Current plan" value={customer.planName} />
                <Row label="Active since" value={dateTime(customer.planActivatedAt)} />
                <Row label="Paid via" value={customer.planProvider} />

                {data.planHistory.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-ink-100">
                    <p className="text-xs text-ink-500 mb-2">Plan history</p>
                    <ul className="space-y-1.5">
                      {[...data.planHistory].reverse().slice(0, 6).map((h, i) => (
                        <li key={i} className="text-xs text-ink-600 flex items-baseline justify-between gap-3">
                          <span>
                            <span className="text-ink-400">{h.from}</span>
                            {' → '}
                            <span className="font-medium text-ink-800">{h.to}</span>
                          </span>
                          <span className="text-ink-400 flex-shrink-0">
                            {new Date(h.at).toLocaleDateString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* What they have built. Counts only — no candidate identities. */}
          <div className="bg-white border border-ink-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-ink-200">
              <h3 className="text-sm font-semibold text-ink-900">Recent assessments</h3>
              <p className="text-xs text-ink-500 mt-0.5">
                Titles and counts only — candidate details belong to the customer
              </p>
            </div>

            {data.recentAssessments.length === 0 ? (
              <p className="px-5 py-8 text-sm text-ink-500 text-center">
                This customer has not created an assessment yet.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-ink-50/60 border-b border-ink-200">
                    <th className="px-5 py-2 text-left text-xs font-medium text-ink-500 uppercase tracking-wide">Position</th>
                    <th className="px-5 py-2 text-right text-xs font-medium text-ink-500 uppercase tracking-wide">Skills</th>
                    <th className="px-5 py-2 text-right text-xs font-medium text-ink-500 uppercase tracking-wide">Candidates</th>
                    <th className="px-5 py-2 text-right text-xs font-medium text-ink-500 uppercase tracking-wide">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentAssessments.map(a => (
                    <tr key={a.id} className="border-b border-ink-100 last:border-0">
                      <td className="px-5 py-2.5 text-ink-800">{a.position}</td>
                      <td className="px-5 py-2.5 text-right text-ink-600 tabular-nums">{a.topicCount}</td>
                      <td className="px-5 py-2.5 text-right text-ink-600 tabular-nums">
                        {a.completedCount}/{a.sessionCount}
                      </td>
                      <td className="px-5 py-2.5 text-right text-ink-500 whitespace-nowrap">
                        {new Date(a.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </AdminShell>
  );
}
