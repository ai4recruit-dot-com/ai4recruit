import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import LicencePanel, {
  trialUse,
  KIND_LABEL, licenceTone, licenceStatusText, licenceTerm,
} from '../../components/admin/LicencePanel.jsx';
import { adminAPI, errorMessage } from '../../api.js';
import { Button } from '../../components/ui/index.jsx';
import { useToast } from '../../lib/toast.jsx';

/*
 * Licences, company by company.
 *
 * AI4RECRUIT is licensed directly, a year at a time, so this is the operator's
 * licence desk: who holds a licence and from when to when, who is on a trial,
 * and whose licence is about to end. Every action - set the licence dates,
 * renew for a year, send a renewal notice, set a trial's limit - happens
 * on the row, without leaving the page.
 */

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'licensed', label: 'Licensed' },
  { id: 'expiring', label: 'Renewal due' },
  { id: 'expired', label: 'Expired' },
  { id: 'suspended', label: 'Paused' },
  { id: 'trial', label: 'On trial' },
  { id: 'trial-ended', label: 'Trial ended' },
  { id: 'legacy', label: 'Old plan' },
];

const shortDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-';

function Stat({ label, value, sub, tone = 'text-ink-900' }) {
  return (
    <div className="rounded-xl border border-ink-200 bg-white p-4">
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p className={`text-2xl font-bold tabular-nums ${tone}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-ink-400">{sub}</p>}
    </div>
  );
}

function timeLeft(view) {
  if (!view.endsAt) return '-';
  if (!view.active) return 'Read-only';
  if (view.kind === 'trial') return `${view.hoursRemaining}h`;
  return view.daysRemaining === 1 ? '1 day' : `${view.daysRemaining} days`;
}

export default function AdminLicences() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = searchParams.get('filter') || 'all';
  const q = searchParams.get('q') || '';

  const [query, setQuery] = useState(q);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const [sweeping, setSweeping] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    return adminAPI.licences({ filter, q })
      .then((d) => { setData(d); setError(''); })
      .catch(err => setError(errorMessage(err, 'Could not load licences.')))
      .finally(() => setLoading(false));
  }, [filter, q]);

  useEffect(() => { load(); }, [load]);

  // Typing filters after a short pause, and the URL keeps the view linkable.
  useEffect(() => {
    const t = setTimeout(() => {
      if (query === q) return;
      const next = new URLSearchParams(searchParams);
      if (query) next.set('q', query); else next.delete('q');
      setSearchParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  function setFilter(id) {
    const next = new URLSearchParams(searchParams);
    if (id === 'all') next.delete('filter'); else next.set('filter', id);
    setSearchParams(next);
  }

  async function sweep() {
    setSweeping(true);
    try {
      const { summary } = await adminAPI.runLicenceSweep();
      const sent = (summary?.licenceReminded || 0) + (summary?.trialReminded || 0);
      toast.success(sent ? `${sent} reminder${sent === 1 ? '' : 's'} sent` : 'No reminders were due');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not run the reminder check.'));
    } finally {
      setSweeping(false);
    }
  }

  const rows = data?.data || [];
  const counts = data?.counts || {};

  return (
    <AdminShell
      title="Licences"
      description="Company-wise licences: who holds one, from when to when, and what is due for renewal."
      actions={(
        <Button variant="secondary" size="sm" onClick={sweep} loading={sweeping}>
          Send due reminders
        </Button>
      )}
    >
      {/* Headline numbers */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Stat label="Active licences" value={counts.licensed ?? '-'} tone="text-green-600" sub="Each runs 12 months" />
        <Stat
          label="Renewal due"
          value={counts.expiring ?? '-'}
          tone={counts.expiring ? 'text-amber-600' : 'text-ink-900'}
          sub="12-month licences in their last 30 days"
        />
        <Stat label="On trial" value={counts.trial ?? '-'} sub={`${data?.defaults?.trialHours || 48}h · up to ${data?.defaults?.trialRoleLimit || 5} assessments + ${data?.defaults?.trialRoleLimit || 5} jobs`} />
      </div>

      {/* Filters + search */}
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map(f => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                filter === f.id
                  ? 'bg-ink-900 text-white'
                  : 'border border-ink-200 bg-white text-ink-600 hover:border-ink-300 hover:text-ink-900'
              }`}
            >
              {f.label}
              {counts[f.id] !== undefined && (
                <span className={`ml-1.5 tabular-nums ${filter === f.id ? 'text-white/70' : 'text-ink-400'}`}>{counts[f.id]}</span>
              )}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search company, name or email"
          className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm lg:w-72"
          aria-label="Search licences"
        />
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="overflow-hidden rounded-xl border border-ink-200 bg-white">
        {loading && !data ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-10 animate-pulse rounded-lg bg-ink-50" />)}
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-ink-500">
            {q ? 'No company matches that search.' : 'Nothing in this view.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead>
                <tr className="border-b border-ink-200 bg-ink-50/60">
                  {['Company', 'Status', 'Licence period', 'Time left'].map(h => (
                    <th key={h} className="px-4 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-ink-500">{h}</th>
                  ))}
                  <th className="px-4 py-2.5"><span className="sr-only">Manage</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(view => {
                  const isOpen = open === view.email;
                  return (
                    <FragmentRow
                      key={view.email}
                      view={view}
                      isOpen={isOpen}
                      onToggle={() => setOpen(isOpen ? null : view.email)}
                      onChanged={() => load()}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="mt-4 text-xs text-ink-400">
        Every licence runs 12 months. Renewal reminders go out automatically 30, 7 and 1 days before it ends, and when a trial has about a day left.
        A licence that ends or is paused leaves the account read-only - nothing is deleted.
      </p>
    </AdminShell>
  );
}

function FragmentRow({ view, isOpen, onToggle, onChanged }) {
  return (
    <>
      <tr className={`border-b border-ink-100 ${isOpen ? 'bg-cobalt-50/40' : 'hover:bg-ink-50/50'}`}>
        <td className="px-4 py-3">
          <Link to={`/admin/customers/${encodeURIComponent(view.email)}`} className="font-medium text-ink-900 hover:text-cobalt-700">
            {view.companyName || view.name || view.email}
          </Link>
          <p className="text-xs text-ink-500">{view.email}</p>
        </td>
        <td className="px-4 py-3">
          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${licenceTone(view)}`}>
            {licenceStatusText(view)}
          </span>
          <p className="mt-1 text-2xs text-ink-400">{KIND_LABEL[view.kind] || view.kind}</p>
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-600">
          {view.kind === 'legacy'
            ? <span className="text-ink-400">Old monthly plan - set a 12-month licence</span>
            : view.endsAt ? `${shortDate(view.startsAt)} – ${shortDate(view.endsAt)}` : '-'}
          {view.kind === 'licensed' && licenceTerm(view) && (
            <span className="block text-2xs font-medium text-ink-400">{licenceTerm(view)}</span>
          )}
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-700">
          {timeLeft(view)}
          {view.roles && <span className="block text-2xs text-ink-400">{trialUse(view.roles)}</span>}
        </td>
        <td className="px-4 py-3 text-right">
          <button
            onClick={onToggle}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              isOpen ? 'bg-ink-900 text-white' : 'border border-ink-200 text-ink-700 hover:border-cobalt-300 hover:text-cobalt-700'
            }`}
            aria-expanded={isOpen}
          >
            {isOpen ? 'Close' : 'Manage'}
          </button>
        </td>
      </tr>
      {isOpen && (
        <tr className="border-b border-ink-200 bg-ink-50/40">
          <td colSpan={5} className="px-4 py-4">
            <LicencePanel view={view} onChanged={onChanged} />
          </td>
        </tr>
      )}
    </>
  );
}
