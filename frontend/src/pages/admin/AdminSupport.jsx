import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AdminShell from '../../components/admin/AdminShell.jsx';
import { adminAPI, errorMessage } from '../../api.js';

/*
 * The support queue.
 *
 * Everything the help widget collected, from visitors and signed-in customers
 * alike. Licence questions are sales conversations: the reply goes from here,
 * and the licence itself is set on the customer page or under Licences.
 */

const STATUS_TONES = {
  open: 'bg-amber-50 text-amber-700 border border-amber-200',
  'in-progress': 'bg-cobalt-50 text-cobalt-700 border border-cobalt-200',
  resolved: 'bg-green-50 text-green-700 border border-green-200',
  closed: 'bg-ink-100 text-ink-600 border border-ink-200',
};

// Older queries keep the category they were filed under; every one of these
// is a licence question now.
const LICENCE_CATEGORIES = ['licence', 'invoice', 'account-activation', 'billing', 'payment'];

const CATEGORY_LABELS = {
  ...Object.fromEntries(LICENCE_CATEGORIES.map(id => [id, 'Licence'])),
  assessment: 'Assessment',
  interview: 'Interview',
  application: 'Application',
  'sign-in': 'Sign-in',
  technical: 'Technical',
  other: 'Other',
};

function when(iso) {
  if (!iso) return '-';
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** One thread, expanded in place - a queue reads better than a master/detail. */
function QueryCard({ query, onChanged }) {
  const [expanded, setExpanded] = useState(false);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function send(e) {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await adminAPI.replyToSupportQuery(query.id, reply.trim());
      setReply('');
      setNotice(result.emailSent
        ? 'Reply sent by email.'
        : `Saved, but the email was not delivered: ${result.emailReason || 'unknown reason'}`);
      onChanged(result.query);
    } catch (err) {
      setError(errorMessage(err, 'Could not send that reply.'));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status) {
    setBusy(true);
    setError('');
    try {
      const result = await adminAPI.updateSupportQuery(query.id, { status });
      onChanged(result.query);
    } catch (err) {
      setError(errorMessage(err, 'Could not update the status.'));
    } finally {
      setBusy(false);
    }
  }

  const isLicence = LICENCE_CATEGORIES.includes(query.category);

  return (
    <div className="rounded-xl border border-ink-200 bg-white">
      <button
        onClick={() => setExpanded(e => !e)}
        className="flex w-full items-start justify-between gap-4 px-5 py-4 text-left"
        aria-expanded={expanded}
      >
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-medium text-ink-900">{query.id}</span>
            <span className={`rounded-full px-2 py-0.5 text-2xs font-medium ${STATUS_TONES[query.status] || STATUS_TONES.closed}`}>
              {query.status}
            </span>
            <span className="rounded-full bg-ink-100 px-2 py-0.5 text-2xs text-ink-600">
              {CATEGORY_LABELS[query.category] || query.category}
            </span>
            {/* A licence question is a sales conversation - worth seeing first. */}
            {isLicence && (
              <span className="rounded-full border border-cobalt-200 bg-cobalt-50 px-2 py-0.5 text-2xs font-medium text-cobalt-700">
                Licence
              </span>
            )}
          </div>
          <p className="truncate text-sm font-medium text-ink-900">{query.subject}</p>
          <p className="mt-0.5 truncate text-xs text-ink-500">
            {query.name} · {query.email}{query.site ? ` · on ${query.site}'s site` : ''} · {when(query.createdAt)}
            {query.replies?.length ? ` · ${query.replies.length} repl${query.replies.length === 1 ? 'y' : 'ies'}` : ''}
          </p>
        </div>
        <span className="flex-shrink-0 pt-1 text-ink-400" aria-hidden="true">{expanded ? '▴' : '▾'}</span>
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-ink-100 px-5 py-4">
          <p className="whitespace-pre-wrap rounded-lg border border-ink-100 bg-ink-50/60 px-3.5 py-3 text-sm text-ink-800">
            {query.message}
          </p>

          {/* The account this came from, when they happened to be signed in.
              A direct route to the switch that resolves most of these. */}
          {query.fromAccount && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-ink-500">Signed in as</span>
              <Link
                to={`/admin/customers/${encodeURIComponent(query.fromAccount)}`}
                className="font-medium text-cobalt-600 hover:underline"
              >
                {query.fromAccount}
              </Link>
              {query.accountStatusAtSubmit && (
                <span className={`rounded-full px-2 py-0.5 text-2xs ${
                  query.accountStatusAtSubmit === 'inactive'
                    ? 'border border-red-200 bg-red-50 text-red-700'
                    : 'bg-ink-100 text-ink-600'
                }`}>
                  {query.accountStatusAtSubmit} at the time
                </span>
              )}
            </div>
          )}

          {!query.fromAccount && (
            <p className="text-xs text-ink-400">
              Sent while signed out.{' '}
              <Link
                to={`/admin/customers?q=${encodeURIComponent(query.email)}`}
                className="text-cobalt-600 hover:underline"
              >
                Find {query.email} in customers →
              </Link>
            </p>
          )}

          {query.transcript?.length > 0 && (
            <details className="rounded-lg border border-ink-100">
              <summary className="cursor-pointer px-3.5 py-2 text-xs font-medium text-ink-600">
                Assistant transcript ({query.transcript.length} messages)
              </summary>
              <div className="space-y-2 border-t border-ink-100 px-3.5 py-3">
                {query.transcript.map((message, i) => (
                  <p key={i} className="text-xs text-ink-600">
                    <span className="font-semibold text-ink-800">{message.role}:</span> {message.content}
                  </p>
                ))}
              </div>
            </details>
          )}

          {query.replies?.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-ink-500">Replies</p>
              {query.replies.map((r, i) => (
                <div key={i} className="rounded-lg border border-cobalt-100 bg-cobalt-50/50 px-3.5 py-2.5">
                  <p className="whitespace-pre-wrap text-sm text-ink-800">{r.body}</p>
                  <p className="mt-1 text-2xs text-ink-400">
                    {r.by} · {when(r.at)}{r.emailSent === false ? ' · email failed' : ''}
                  </p>
                </div>
              ))}
            </div>
          )}

          {error && <p className="text-xs text-red-600">{error}</p>}
          {notice && <p className="text-xs text-green-700">{notice}</p>}

          <form onSubmit={send} className="space-y-2">
            <textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={3}
              placeholder={isLicence
                ? 'e.g. Thanks - your licence has been renewed and now runs to next year.'
                : 'Write a reply…'}
              aria-label="Reply"
              className="w-full resize-y rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 placeholder:text-ink-300 focus:border-cobalt-500 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={busy || !reply.trim()}
                className="rounded-lg bg-cobalt-600 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-cobalt-700 disabled:opacity-50"
              >
                {busy ? 'Sending…' : 'Reply by email'}
              </button>
              <div className="ml-auto flex items-center gap-1.5">
                {['in-progress', 'resolved', 'closed']
                  .filter(status => status !== query.status)
                  .map(status => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setStatus(status)}
                      disabled={busy}
                      className="rounded-lg border border-ink-200 px-2.5 py-1.5 text-xs text-ink-600 transition-colors hover:border-cobalt-300 hover:text-cobalt-700 disabled:opacity-50"
                    >
                      Mark {status}
                    </button>
                  ))}
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function AdminSupport() {
  const [searchParams, setSearchParams] = useSearchParams();
  const status = searchParams.get('status') || '';
  const q = searchParams.get('q') || '';

  const [searchInput, setSearchInput] = useState(q);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const patchParams = useCallback((changes) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (!value) next.delete(key);
        else next.set(key, String(value));
      }
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  useEffect(() => {
    if (searchInput === q) return;
    const timer = setTimeout(() => patchParams({ q: searchInput }), 350);
    return () => clearTimeout(timer);
  }, [searchInput, q, patchParams]);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    adminAPI.supportQueries({ status, q })
      .then(setResult)
      .catch(err => setError(errorMessage(err, 'Could not load the support queue.')))
      .finally(() => setLoading(false));
  }, [status, q]);

  useEffect(load, [load]);

  /** Replaces one row in place, so answering does not reload the whole queue. */
  function replaceQuery(updated) {
    setResult(current => current && {
      ...current,
      data: current.data.map(item => (item.id === updated.id ? updated : item)),
    });
  }

  const queries = result?.data || [];
  const counts = result?.counts || {};

  return (
    <AdminShell
      title="Support"
      description="Questions left with the help widget"
      actions={
        <button onClick={load} className="text-sm text-cobalt-600 hover:underline">Refresh</button>
      }
    >
      {error && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { value: '', label: 'All' },
            { value: 'open', label: 'Open' },
            { value: 'in-progress', label: 'In progress' },
            { value: 'resolved', label: 'Resolved' },
            { value: 'closed', label: 'Closed' },
          ].map(tab => (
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
              {tab.value && counts[tab.value] != null && (
                <span className="ml-1.5 text-xs tabular-nums opacity-70">{counts[tab.value]}</span>
              )}
            </button>
          ))}
        </div>

        <input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search reference, email, message…"
          aria-label="Search support queries"
          className="min-w-[14rem] flex-1 rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 placeholder:text-ink-300 focus:border-cobalt-500 focus:outline-none"
        />
      </div>

      {loading && !result ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-ink-200 bg-white" />
          ))}
        </div>
      ) : queries.length === 0 ? (
        <div className="rounded-xl border border-ink-200 bg-white px-5 py-16 text-center">
          <p className="text-sm font-medium text-ink-700">Nothing in the queue</p>
          <p className="mt-1 text-xs text-ink-500">
            {q || status ? 'No query matches this view.' : 'Messages from the help widget arrive here.'}
          </p>
        </div>
      ) : (
        <div className={`space-y-3 ${loading ? 'opacity-60' : ''}`}>
          {queries.map(query => (
            <QueryCard key={query.id} query={query} onChanged={replaceQuery} />
          ))}
        </div>
      )}
    </AdminShell>
  );
}
