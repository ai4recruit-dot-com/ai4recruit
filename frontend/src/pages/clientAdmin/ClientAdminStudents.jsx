import { Fragment, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import ClientAdminShell, { STAGE, day, useLoad } from '../../components/clientAdmin/ClientAdminShell.jsx';
import Pagination from '../../components/common/Pagination.jsx';
import { clientAdminAPI } from '../../lib/clientAdmin.js';
import { Alert, Badge, EmptyState, Input, Skeleton } from '../../components/ui/index.jsx';

const TABS = [
  { value: '', count: 'all', label: 'All' },
  { value: 'invited', count: 'invited', label: 'Invited' },
  { value: 'in-progress', count: 'in-progress', label: 'In progress' },
  { value: 'completed', count: 'completed', label: 'Completed' },
  { value: 'shortlisted', count: 'shortlisted', label: 'Shortlisted' },
];

const percent = (p) => (p === null || p === undefined ? '-' : `${p}%`);

/** Every person invited to, or sitting, one of this client's assessments. */
export default function ClientAdminStudents() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page')) || 1;
  const pageSize = Number(params.get('pageSize')) || 20;
  const q = params.get('q') || '';
  const stage = params.get('stage') || '';
  const [search, setSearch] = useState(q);
  const [open, setOpen] = useState('');

  const patch = useCallback((changes) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (!('page' in changes)) next.delete('page');
      for (const [k, v] of Object.entries(changes)) {
        if (v) next.set(k, String(v));
        else next.delete(k);
      }
      return next;
    }, { replace: true });
  }, [setParams]);

  useEffect(() => { setSearch(q); }, [q]);
  useEffect(() => {
    if (search === q) return undefined;
    const timer = setTimeout(() => patch({ q: search }), 350);
    return () => clearTimeout(timer);
  }, [search, q, patch]);

  const { data, error, loading } = useLoad(
    () => clientAdminAPI.students({ page, pageSize, q: q || undefined, stage: stage || undefined }),
    [page, pageSize, q, stage],
  );
  const rows = data?.data || [];

  return (
    <ClientAdminShell title="Candidates" description="Everyone invited to your assessments">
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {TABS.map(t => (
          <button
            key={t.label}
            type="button"
            aria-pressed={stage === t.value}
            onClick={() => patch({ stage: t.value })}
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              stage === t.value
                ? 'bg-cobalt-600 font-medium text-white'
                : 'border border-ink-200 bg-white text-ink-600 hover:border-cobalt-300'
            }`}
          >
            {t.label}
            {data && <span className="ml-1.5 text-xs tabular-nums opacity-70">{data.counts[t.count]}</span>}
          </button>
        ))}
      </div>
      <Input
        value={search}
        onChange={e => setSearch(e.target.value)}
        placeholder="Search name, email or assessment"
        aria-label="Search candidates"
        className="mb-4 max-w-md"
      />
      {error && <Alert tone="error" title="Could not load">{error}</Alert>}
      {!data && loading && <Skeleton className="h-64 w-full" />}
      {data && rows.length === 0 && (
        <EmptyState
          title={q || stage ? 'No candidates match' : 'No candidates yet'}
          description={q || stage ? 'Try another search or tab.' : 'Candidates appear here once a recruiter invites them to an assessment.'}
        />
      )}
      {rows.length > 0 && (
        <div className={`card-flush ${loading ? 'opacity-60' : ''}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-ink-100 bg-ink-50/60">
                <tr>
                  {['Candidate', 'Assessments', 'Status', 'Best score', 'Last activity'].map(h => (
                    <th key={h} className="table-head px-5 py-3 text-left">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {rows.map(r => (
                  <Fragment key={r.email}>
                    <tr>
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-ink-900">{r.name}</p>
                        <p className="text-xs text-ink-500">{r.email}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <button
                          type="button"
                          aria-expanded={open === r.email}
                          onClick={() => setOpen(open === r.email ? '' : r.email)}
                          className="text-cobalt-700 hover:underline"
                        >
                          {r.attempts.length} {open === r.email ? '(hide)' : '(show)'}
                        </button>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="flex flex-wrap gap-1.5">
                          <Badge tone={STAGE[r.stage].tone}>{STAGE[r.stage].label}</Badge>
                          {r.shortlisted && <Badge tone="blue">Shortlisted</Badge>}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 tabular-nums">{percent(r.bestPercent)}</td>
                      <td className="px-5 py-3.5 text-ink-500">{day(r.lastActivityAt)}</td>
                    </tr>
                    {open === r.email && (
                      <tr className="bg-paper">
                        <td colSpan={5} className="px-5 py-3">
                          <ul className="space-y-2">
                            {r.attempts.map(a => (
                              <li key={`${a.assessmentId}-${a.startedAt || 'invite'}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                                <span className="min-w-0 flex-1 truncate text-ink-800">{a.position}</span>
                                <Badge tone={STAGE[a.stage].tone}>{STAGE[a.stage].label}</Badge>
                                <span className="w-12 text-right tabular-nums">{percent(a.percent)}</span>
                                <span className="text-xs text-ink-500">{day(a.completedAt || a.startedAt || a.invitedAt)}</span>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            pagination={data.pagination}
            busy={loading}
            onPageChange={p => patch({ page: p })}
            onPageSizeChange={n => patch({ pageSize: n })}
          />
        </div>
      )}
    </ClientAdminShell>
  );
}
