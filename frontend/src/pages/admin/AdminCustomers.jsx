import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import Pagination from '../../components/common/Pagination.jsx';
import { adminAPI, billingAPI, errorMessage } from '../../api.js';

/*
 * Customer list.
 *
 * The URL is the source of truth for page, search, sort and filters - so a
 * filtered view can be linked, bookmarked and reloaded, and the browser's back
 * button steps through what the operator actually did. Holding that state only
 * in React would make every one of those silently reset the table.
 *
 * All filtering, sorting and paging happen server-side. Filtering a
 * server-supplied page in the browser looks fine until a match falls on
 * another page and vanishes with no indication it existed.
 */

const PLAN_TONES = {
  free: 'bg-ink-100 text-ink-600',
  growth: 'bg-cobalt-50 text-cobalt-700 border border-cobalt-200',
  scale: 'bg-green-50 text-green-700 border border-green-200',
};

const COLUMNS = [
  { key: 'name', label: 'Customer', sortable: true },
  { key: 'company', label: 'Company', sortable: true },
  { key: 'plan', label: 'Plan', sortable: true },
  // Whether they can sign in at all. Ahead of usage, because an operator
  // scanning this table is looking for the ones who cannot get in.
  { key: 'status', label: 'Status', sortable: true },
  { key: 'assessments', label: 'Usage', sortable: true, align: 'right' },
  { key: 'lastLoginAt', label: 'Last seen', sortable: true },
  { key: 'createdAt', label: 'Joined', sortable: true },
];

/** The account-state tabs. Counts come from the server, before its own filter. */
const STATUS_TABS = [
  { value: '', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Deactivated' },
  { value: 'overdue', label: 'In grace' },
  { value: 'expiring', label: 'Renewing soon' },
];

function relativeDate(iso) {
  if (!iso) return null;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days < 0) return 'just now';
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function fullDate(iso) {
  return iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

export default function AdminCustomers() {
  const [searchParams, setSearchParams] = useSearchParams();

  const page = Number(searchParams.get('page')) || 1;
  const pageSize = Number(searchParams.get('pageSize')) || 20;
  const q = searchParams.get('q') || '';
  const plan = searchParams.get('plan') || '';
  const sort = searchParams.get('sort') || 'createdAt';
  const order = searchParams.get('order') || 'desc';
  const hasCompany = searchParams.get('hasCompany') || '';
  const status = searchParams.get('status') || '';

  // The input is local so typing stays responsive; the URL is updated on a
  // debounce, which is also what triggers the fetch.
  const [searchInput, setSearchInput] = useState(q);
  const [result, setResult] = useState(null);
  // Plan names come from the catalogue, so renaming a tier on the server does
  // not leave a stale label in this dropdown.
  const [planOptions, setPlanOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const firstLoad = useRef(true);

  const patchParams = useCallback((changes, { resetPage = true } = {}) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value === '' || value === null || value === undefined) next.delete(key);
        else next.set(key, String(value));
      }
      // Any change to what is being listed invalidates the page number: page 7
      // of an unfiltered list is rarely page 7 of a filtered one.
      if (resetPage && !('page' in changes)) next.delete('page');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  // Debounce the search box into the URL.
  useEffect(() => {
    if (searchInput === q) return;
    const timer = setTimeout(() => patchParams({ q: searchInput }), 350);
    return () => clearTimeout(timer);
  }, [searchInput, q, patchParams]);

  // Keep the box in step when the URL changes from elsewhere (back button, a
  // link from the dashboard).
  useEffect(() => { setSearchInput(q); }, [q]);

  useEffect(() => {
    billingAPI.getPlans()
      .then(data => setPlanOptions(data.plans || []))
      .catch(() => { /* the filter falls back to ids below */ });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    adminAPI.customers({ page, pageSize, q, plan, status, sort, order, hasCompany })
      .then(data => {
        if (cancelled) return;
        setResult(data);
        // The server clamps an out-of-range page; reflect that in the URL so a
        // reload does not ask for the same impossible page again.
        if (data.pagination.page !== page && page > 1) {
          patchParams({ page: data.pagination.page }, { resetPage: false });
        }
      })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load customers.')); })
      .finally(() => {
        if (!cancelled) { setLoading(false); firstLoad.current = false; }
      });

    return () => { cancelled = true; };
  }, [page, pageSize, q, plan, status, sort, order, hasCompany, patchParams]);

  function toggleSort(key) {
    if (sort === key) patchParams({ order: order === 'desc' ? 'asc' : 'desc' });
    else patchParams({ sort: key, order: 'desc' });
  }

  const rows = result?.data || [];
  const activeFilters = [plan, hasCompany, status, q].filter(Boolean).length;

  return (
    <AdminShell
      title="Customers"
      description="Every recruiter account and the company they hire for"
      actions={
        result && (
          <div className="text-xs text-ink-500">
            <span className="font-semibold text-ink-800 tabular-nums">
              {result.pagination.total.toLocaleString()}
            </span>{' '}
            {result.pagination.total === 1 ? 'customer' : 'customers'}
            {activeFilters > 0 && ' matching'}
          </div>
        )
      }
    >
      {/* Account state, as tabs rather than another dropdown: "who is locked
          out right now" is the question this page gets asked most, so it is one
          click and the count is visible before clicking. */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {STATUS_TABS.map(tab => {
          const count = tab.value ? result?.statusCounts?.[tab.value] : result?.pagination?.total;
          return (
            <button
              key={tab.value}
              onClick={() => patchParams({ status: tab.value })}
              className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
                status === tab.value
                  ? 'bg-cobalt-600 font-medium text-white'
                  : 'border border-ink-200 bg-white text-ink-600 hover:border-cobalt-300'
              }`}
            >
              {tab.label}
              {count != null && (
                <span className="ml-1.5 text-xs tabular-nums opacity-70">{count}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Controls */}
      <div className="bg-white border border-ink-200 rounded-t-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search name, email, company, industry, country…"
            className="w-full border border-ink-200 rounded-lg pl-8 pr-8 py-2 text-sm text-ink-800 placeholder-ink-400 focus:outline-none focus:border-cobalt-500 transition-colors"
          />
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-400 text-sm">⌕</span>
          {searchInput && (
            <button
              onClick={() => setSearchInput('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-700 text-sm"
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>

        <select
          value={plan}
          onChange={(e) => patchParams({ plan: e.target.value })}
          className="border border-ink-200 rounded-lg px-2.5 py-2 text-sm text-ink-700 focus:outline-none focus:border-cobalt-500"
        >
          <option value="">All plans</option>
          {(planOptions.length ? planOptions : [{ id: 'free', name: 'free' }, { id: 'growth', name: 'growth' }, { id: 'scale', name: 'scale' }])
            .map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>

        <select
          value={hasCompany}
          onChange={(e) => patchParams({ hasCompany: e.target.value })}
          className="border border-ink-200 rounded-lg px-2.5 py-2 text-sm text-ink-700 focus:outline-none focus:border-cobalt-500"
        >
          <option value="">Any details</option>
          <option value="true">Company on file</option>
          <option value="false">Missing company</option>
        </select>

        {activeFilters > 0 && (
          <button
            onClick={() => setSearchParams({}, { replace: true })}
            className="text-xs text-ink-500 hover:text-ink-800 underline"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-white border-x border-ink-200 overflow-x-auto">
        <table className="w-full min-w-[56rem] text-sm">
          <thead>
            <tr className="border-y border-ink-200 bg-ink-50/60">
              {COLUMNS.map(col => (
                <th
                  key={col.key}
                  className={`px-4 py-2.5 font-medium text-xs text-ink-500 uppercase tracking-wide whitespace-nowrap ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  }`}
                >
                  {col.sortable ? (
                    <button
                      onClick={() => toggleSort(col.key)}
                      className={`inline-flex items-center gap-1 hover:text-ink-800 transition-colors ${
                        sort === col.key ? 'text-cobalt-700' : ''
                      }`}
                    >
                      {col.label}
                      <span className="text-[9px]">
                        {sort === col.key ? (order === 'desc' ? '▼' : '▲') : '↕'}
                      </span>
                    </button>
                  ) : col.label}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {loading && (
              [...Array(Math.min(pageSize, 8))].map((_, i) => (
                <tr key={i} className="border-b border-ink-100">
                  {COLUMNS.map(col => (
                    <td key={col.key} className="px-4 py-3">
                      <div className="h-4 bg-ink-100 rounded animate-pulse" />
                    </td>
                  ))}
                </tr>
              ))
            )}

            {!loading && rows.map(row => (
              <tr key={row.email} className="border-b border-ink-100 hover:bg-cobalt-50/40 transition-colors">
                <td className="px-4 py-3">
                  <Link to={`/admin/customers/${encodeURIComponent(row.email)}`} className="block group">
                    <p className="font-medium text-ink-900 group-hover:text-cobalt-700 transition-colors">
                      {row.name}
                    </p>
                    <p className="text-xs text-ink-500">{row.email}</p>
                  </Link>
                </td>

                <td className="px-4 py-3">
                  {row.companyName ? (
                    <>
                      <p className="text-ink-800">{row.companyName}</p>
                      <p className="text-xs text-ink-400">
                        {[row.industry, row.country].filter(Boolean).join(' · ') || row.domain || ''}
                      </p>
                    </>
                  ) : (
                    // The email domain is the only company signal we have when
                    // the recruiter has not filled the profile in.
                    <>
                      <p className="text-ink-400 italic">{row.domain || 'Not provided'}</p>
                      <p className="text-xs text-ink-400">from email domain</p>
                    </>
                  )}
                </td>

                <td className="px-4 py-3">
                  <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full ${PLAN_TONES[row.plan] || PLAN_TONES.free}`}>
                    {row.planName}
                  </span>
                </td>

                <td className="px-4 py-3 whitespace-nowrap">
                  {/* Absent reads as active: an API one version behind sends
                      no status at all, and marking every customer deactivated
                      because of that would be worse than showing nothing. */}
                  {row.accountActive !== false ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 text-xs text-ink-700">
                        <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                        Active
                      </span>
                      {row.renewsAt && (
                        <p className={`text-xs mt-0.5 ${
                          row.inGrace ? 'text-red-600'
                            : row.daysRemaining !== null && row.daysRemaining <= 7 ? 'text-amber-600'
                              : 'text-ink-400'
                        }`}>
                          {row.inGrace
                            ? 'in grace period'
                            : row.daysRemaining !== null && row.daysRemaining >= 0
                              ? `renews in ${row.daysRemaining}d`
                              : 'renewal due'}
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
                        <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                        Deactivated
                      </span>
                      <p className="text-xs text-ink-400 mt-0.5">
                        {row.statusReason === 'payment_overdue' ? 'payment overdue' : 'by admin'}
                      </p>
                    </>
                  )}
                </td>

                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <p className="text-ink-800 tabular-nums">{row.usage.assessmentsCreated}</p>
                  <p className="text-xs text-ink-400">
                    {row.usage.freeAssessmentsRemaining === null
                      ? 'unlimited'
                      : `${row.usage.freeAssessmentsRemaining} free left`}
                  </p>
                </td>

                <td className="px-4 py-3 whitespace-nowrap">
                  {row.lastLoginAt ? (
                    <span className="text-ink-600" title={fullDate(row.lastLoginAt)}>
                      {relativeDate(row.lastLoginAt)}
                    </span>
                  ) : (
                    <span className="text-amber-600 text-xs">never</span>
                  )}
                </td>

                <td className="px-4 py-3 text-ink-500 whitespace-nowrap" title={fullDate(row.createdAt)}>
                  {relativeDate(row.createdAt) || '-'}
                </td>
              </tr>
            ))}

            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length} className="px-4 py-14 text-center">
                  <p className="text-sm font-medium text-ink-700">No customers match these filters</p>
                  <p className="text-xs text-ink-500 mt-1">
                    {activeFilters > 0
                      ? 'Try widening the search or clearing the filters.'
                      : 'Recruiter accounts appear here as soon as they sign up.'}
                  </p>
                  {activeFilters > 0 && (
                    <button
                      onClick={() => setSearchParams({}, { replace: true })}
                      className="mt-3 text-xs text-cobalt-600 hover:underline font-medium"
                    >
                      Clear filters
                    </button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="bg-white border-x border-b border-ink-200 rounded-b-xl">
        <Pagination
          pagination={result?.pagination}
          busy={loading}
          label="customers"
          onPageChange={(next) => patchParams({ page: next }, { resetPage: false })}
          onPageSizeChange={(size) => patchParams({ pageSize: size })}
        />
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 mt-4">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}
    </AdminShell>
  );
}
