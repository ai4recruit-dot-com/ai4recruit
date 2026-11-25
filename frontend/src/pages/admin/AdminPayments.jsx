import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import Pagination from '../../components/common/Pagination.jsx';
import { adminAPI, billingAPI, errorMessage } from '../../api.js';

/*
 * The payment ledger - every invoice on the platform.
 *
 * Distinct from the MRR figure on the overview, and deliberately so: MRR is a
 * projection from the plan mix, this is what was actually charged and
 * collected. A gap between the two is the single most useful thing an operator
 * can notice, so both are visible rather than one standing in for the other.
 *
 * Filtering, sorting and paging all happen on the server, and the URL holds the
 * state - the same rules as the customer list, so the two tables behave
 * identically and a filtered view can be linked to a colleague.
 */

const STATUS_TONES = {
  paid: 'bg-green-50 text-green-700 border border-green-200',
  pending: 'bg-amber-50 text-amber-700 border border-amber-200',
  failed: 'bg-red-50 text-red-700 border border-red-200',
  refunded: 'bg-ink-100 text-ink-600 border border-ink-200',
};

const PLAN_TONES = {
  free: 'bg-ink-100 text-ink-600',
  growth: 'bg-cobalt-50 text-cobalt-700 border border-cobalt-200',
  scale: 'bg-green-50 text-green-700 border border-green-200',
};

const COLUMNS = [
  { key: 'invoice', label: 'Invoice' },
  { key: 'customer', label: 'Customer', sortable: true },
  { key: 'plan', label: 'Plan' },
  { key: 'period', label: 'Period' },
  { key: 'amount', label: 'Amount', sortable: true, align: 'right' },
  { key: 'issuedAt', label: 'Paid', sortable: true, align: 'right' },
];

function fullDate(iso) {
  return iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
}

function shortDate(iso) {
  return iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '-';
}

/** A headline figure over the filtered set, not the visible page. */
function Total({ label, value, sub, tone = 'neutral' }) {
  const tones = { neutral: 'text-ink-900', good: 'text-green-600', accent: 'text-cobalt-600' };
  return (
    <div className="rounded-xl border border-ink-200 bg-white p-4">
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p className={`text-2xl font-bold tabular-nums ${tones[tone]}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-ink-400">{sub}</p>}
    </div>
  );
}

export default function AdminPayments() {
  const [searchParams, setSearchParams] = useSearchParams();

  const page = Number(searchParams.get('page')) || 1;
  const pageSize = Number(searchParams.get('pageSize')) || 25;
  const q = searchParams.get('q') || '';
  const plan = searchParams.get('plan') || '';
  const status = searchParams.get('status') || '';
  const sort = searchParams.get('sort') || 'issuedAt';
  const order = searchParams.get('order') || 'desc';

  const [searchInput, setSearchInput] = useState(q);
  const [result, setResult] = useState(null);
  const [planOptions, setPlanOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(null);

  const patchParams = useCallback((changes, { resetPage = true } = {}) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value === '' || value === null || value === undefined) next.delete(key);
        else next.set(key, String(value));
      }
      if (resetPage && !('page' in changes)) next.delete('page');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  useEffect(() => {
    if (searchInput === q) return;
    const timer = setTimeout(() => patchParams({ q: searchInput }), 350);
    return () => clearTimeout(timer);
  }, [searchInput, q, patchParams]);

  useEffect(() => { setSearchInput(q); }, [q]);

  useEffect(() => {
    billingAPI.getPlans()
      .then(data => setPlanOptions(data.plans || []))
      .catch(() => { /* the filter falls back to plan ids */ });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    adminAPI.payments({ page, pageSize, q, plan, status, sort, order })
      .then(data => {
        if (cancelled) return;
        setResult(data);
        if (data.pagination.page !== page && page > 1) {
          patchParams({ page: data.pagination.page }, { resetPage: false });
        }
      })
      .catch(err => { if (!cancelled) setError(errorMessage(err, 'Could not load payments.')); })
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, [page, pageSize, q, plan, status, sort, order, patchParams]);

  function toggleSort(key) {
    if (sort === key) patchParams({ order: order === 'desc' ? 'asc' : 'desc' });
    else patchParams({ sort: key, order: 'desc' });
  }

  async function download(id) {
    setDownloading(id);
    try {
      await adminAPI.downloadInvoice(id);
    } catch (err) {
      setError(errorMessage(err, 'Could not download that invoice.'));
    } finally {
      setDownloading(null);
    }
  }

  const rows = result?.data || [];
  const totals = result?.totals;

  return (
    <AdminShell
      title="Payments"
      description="Every invoice raised on the platform"
      actions={
        totals && (
          <p className="text-xs text-ink-400">
            {totals.paidPayments.toLocaleString()} paid across {totals.customers.toLocaleString()} customers
          </p>
        )
      }
    >
      {error && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

      {/* Customers who have paid and are still switched off. Nothing in the
          product does this for them: reactivation is deliberately an operator
          action, so this is the queue for it. */}
      {totals?.awaitingReactivation > 0 && (
        <div className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-amber-900">
              {totals.awaitingReactivation} paid {totals.awaitingReactivation === 1 ? 'account is' : 'accounts are'} still deactivated
            </p>
            <p className="mt-0.5 text-sm text-amber-800">
              The payment went through but the account stays read-only until someone reactivates it. Look
              for the <strong>Reactivate</strong> flag in the table below.
            </p>
          </div>
        </div>
      )}

      {/* Totals describe the whole filtered set, so narrowing a filter
          re-totals rather than showing the page's own sum. */}
      {totals && (
        <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Total label="Collected" value={totals.collectedDisplay} sub="Across the current filter" tone="good" />
          <Total label="Payments" value={totals.payments.toLocaleString()} sub={`${totals.paidPayments.toLocaleString()} marked paid`} />
          <Total label="Paying customers" value={totals.customers.toLocaleString()} sub="Distinct accounts" tone="accent" />
          <Total
            label="Average payment"
            value={totals.paidPayments
              ? `₹${Math.round(totals.collectedPaise / totals.paidPayments / 100).toLocaleString('en-IN')}`
              : '-'}
            sub="Per invoice"
          />
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-ink-200 bg-white">
        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-200 px-4 py-3">
          <div className="min-w-[16rem] flex-1">
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search invoice number, payment id, customer…"
              aria-label="Search payments"
              className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 placeholder:text-ink-300 focus:border-cobalt-500 focus:outline-none"
            />
          </div>

          <select
            value={plan}
            onChange={(e) => patchParams({ plan: e.target.value })}
            aria-label="Filter by plan"
            className="rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-700 focus:border-cobalt-500 focus:outline-none"
          >
            <option value="">All plans</option>
            {(planOptions.length ? planOptions : [{ id: 'growth', name: 'Growth' }, { id: 'scale', name: 'Enterprise' }])
              .filter(p => p.id !== 'free')
              .map(p => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}
          </select>

          <select
            value={status}
            onChange={(e) => patchParams({ status: e.target.value })}
            aria-label="Filter by status"
            className="rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-700 focus:border-cobalt-500 focus:outline-none"
          >
            <option value="">Any status</option>
            <option value="paid">Paid</option>
            <option value="refunded">Refunded</option>
          </select>

          {(q || plan || status) && (
            <button
              onClick={() => patchParams({ q: '', plan: '', status: '' })}
              className="text-xs text-ink-500 hover:text-ink-800"
            >
              Clear filters
            </button>
          )}
        </div>

        {/* Table */}
        {loading && !result ? (
          <div className="space-y-2 p-4">
            {[...Array(6)].map((_, i) => <div key={i} className="h-11 animate-pulse rounded-lg bg-ink-50" />)}
          </div>
        ) : rows.length === 0 ? (
          <div className="px-5 py-16 text-center">
            <p className="text-sm font-medium text-ink-700">No payments match this view</p>
            <p className="mt-1 text-xs text-ink-500">
              {q || plan || status
                ? 'Try widening the filters.'
                : 'An invoice appears here the moment a payment is captured.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-sm">
              <thead>
                <tr className="border-b border-ink-200 bg-ink-50/60">
                  {COLUMNS.map(column => (
                    <th
                      key={column.key}
                      className={`px-4 py-2.5 text-xs font-medium uppercase tracking-wide text-ink-500 ${
                        column.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {column.sortable ? (
                        <button
                          onClick={() => toggleSort(column.key === 'customer' ? 'customer' : column.key)}
                          className="inline-flex items-center gap-1 hover:text-ink-800"
                        >
                          {column.label}
                          {sort === column.key && <span aria-hidden="true">{order === 'desc' ? '↓' : '↑'}</span>}
                        </button>
                      ) : column.label}
                    </th>
                  ))}
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className={loading ? 'opacity-60' : ''}>
                {rows.map(row => (
                  <tr key={row.id} className="border-b border-ink-100 last:border-0 hover:bg-ink-50/40">
                    <td className="px-4 py-3">
                      <p className="font-mono text-xs font-medium text-ink-900">{row.id}</p>
                      {row.paymentId && (
                        <p className="mt-0.5 truncate font-mono text-2xs text-ink-400" title={row.paymentId}>
                          {row.paymentId}
                        </p>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      {row.customerEmail ? (
                        <Link
                          to={`/admin/customers/${encodeURIComponent(row.customerEmail)}`}
                          className="font-medium text-ink-900 hover:text-cobalt-700"
                        >
                          {row.customerName || row.customerEmail}
                        </Link>
                      ) : <span className="text-ink-400">Unknown</span>}
                      {row.needsReactivation && (
                        <Link
                          to={`/admin/customers/${encodeURIComponent(row.customerEmail)}`}
                          title={
                            row.statusReason === 'payment_overdue'
                              ? 'Paid, but the account is still deactivated for non-payment'
                              : 'Paid, but the account is still deactivated'
                          }
                          className="ml-2 inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 align-middle text-2xs font-semibold text-amber-800 hover:bg-amber-100"
                        >
                          Reactivate
                        </Link>
                      )}
                      <p className="truncate text-xs text-ink-400">{row.company || row.customerEmail}</p>
                    </td>

                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PLAN_TONES[row.plan] || PLAN_TONES.free}`}>
                        {row.planName || row.plan}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-500">
                      {shortDate(row.periodStart)} – {shortDate(row.periodEnd)}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <p className="font-semibold tabular-nums text-ink-900">{row.amountDisplay}</p>
                      <span className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-2xs font-medium ${STATUS_TONES[row.status] || STATUS_TONES.refunded}`}>
                        {row.status}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-4 py-3 text-right text-xs text-ink-500">
                      {fullDate(row.issuedAt)}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => download(row.id)}
                        disabled={downloading === row.id}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-xs text-ink-600 transition-colors hover:border-cobalt-300 hover:text-cobalt-700 disabled:opacity-50"
                      >
                        {downloading === row.id ? 'Preparing…' : 'PDF'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          pagination={result?.pagination}
          onPageChange={(next) => patchParams({ page: next }, { resetPage: false })}
          onPageSizeChange={(size) => patchParams({ pageSize: size })}
          label="payments"
          busy={loading}
        />
      </div>
    </AdminShell>
  );
}
