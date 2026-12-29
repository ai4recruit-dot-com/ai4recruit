import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../api.js';
import ConfirmDialog from '../common/ConfirmDialog.jsx';

/*
 * Personal data requests under the DPDP Act: summaries, corrections,
 * erasure, consent withdrawal, nominations and complaints, each due within
 * 90 days. Opening one shows where the email appears; from there the data can
 * be emailed to the requester as a summary, or erased.
 *
 * One desk for three panels. `api` says whose: the super admin's, a client
 * admin's, or a recruiter's on a client's address. The server only gives each
 * the requests made on its own site.
 *
 *   api: { list(), get(id), update(id, patch), erase(id), sendSummary(id) }
 */

const STATUS_TONES = {
  open: 'bg-amber-50 text-amber-700 border border-amber-200',
  'in-progress': 'bg-cobalt-50 text-cobalt-700 border border-cobalt-200',
  completed: 'bg-green-50 text-green-700 border border-green-200',
  rejected: 'bg-ink-100 text-ink-600 border border-ink-200',
};

export const PrivacyStatus = ({ status }) => (
  <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_TONES[status] || ''}`}>{String(status).replace('-', ' ')}</span>
);

const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-');

function daysLeft(iso) {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

function FoundData({ data }) {
  const none = !data.assessments.length && !data.applications.length && !data.offers.length
    && !data.interviews.length && !data.supportQueries.length && !data.recruiterAccount;
  if (none) return <p className="text-sm text-ink-500">Nothing is held on this email.</p>;
  return (
    <ul className="space-y-1 text-sm text-ink-700">
      {data.assessments.map(a => (
        <li key={a.assessmentId}>
          Assessment: <strong className="font-medium">{a.position || a.assessmentId}</strong>
          {a.companyName ? ` (${a.companyName})` : ''}: {a.attempts.length
            ? a.attempts.map(s => `${s.status}, ${s.snapshots} snapshots, consent ${s.consent ? day(s.consent.at) : 'not recorded'}`).join('; ')
            : 'invited, not started'}
        </li>
      ))}
      {data.applications.map(app => <li key={app.applicantId}>Job application: {app.title || app.openingId}</li>)}
      {data.offers.map(o => <li key={o.id}>Offer letter{o.signedAt ? `, signed ${day(o.signedAt)}` : ''} (kept: a contract)</li>)}
      {data.interviews.map(i => <li key={i.id}>Interview invitation (kept: name and email only)</li>)}
      {data.supportQueries.map(q => <li key={q.id}>Support message {q.id}</li>)}
      {data.recruiterAccount && <li>Recruiter account{data.recruiterAccount.company ? ` (${data.recruiterAccount.company})` : ''}: close it from Customers</li>}
    </ul>
  );
}

function RequestCard({ api, request, types, onChanged }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);

  const loadDetail = useCallback(() => {
    api.get(request.id)
      .then(setDetail)
      .catch(err => setError(errorMessage(err, 'Could not load this request.')));
  }, [api, request.id]);

  useEffect(() => { if (open && !detail) loadDetail(); }, [open, detail, loadDetail]);

  async function run(kind, fn, done) {
    setBusy(kind);
    setError('');
    setMessage('');
    try {
      const res = await fn();
      if (res?.request) onChanged(res.request);
      if (done) setMessage(done(res));
      if (kind === 'erase') { setDetail(null); loadDetail(); }
    } catch (err) {
      setError(errorMessage(err, 'That did not work.'));
    } finally {
      setBusy('');
    }
  }

  async function erase() {
    await run('erase', () => api.erase(request.id),
      res => `Erased ${res.result.attempts} attempts, ${res.result.files} files, ${res.result.applications} applications.`);
    setConfirming(false);
  }

  const left = daysLeft(request.dueBy);
  const closed = request.status === 'completed' || request.status === 'rejected';

  return (
    <div className="rounded-xl border border-ink-200 bg-white">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="flex w-full flex-wrap items-center gap-3 px-5 py-4 text-left">
        <span className="font-mono text-xs text-ink-500">{request.id}</span>
        <span className="font-medium text-ink-900">{types[request.type] || request.type}</span>
        <span className="text-sm text-ink-600">{request.email}</span>
        <PrivacyStatus status={request.status} />
        <span className={`ml-auto text-xs ${!closed && left <= 14 ? 'font-medium text-red-600' : 'text-ink-500'}`}>
          {closed ? `Closed ${day(request.closedAt)}` : left >= 0 ? `Due in ${left} days` : `Overdue by ${-left} days`}
        </span>
      </button>

      {open && (
        <div className="space-y-4 border-t border-ink-100 px-5 py-4">
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <p><span className="text-ink-500">Name: </span>{request.name || '-'}</p>
            <p><span className="text-ink-500">Filed: </span>{day(request.createdAt)}</p>
            {request.nominee && <p><span className="text-ink-500">Nominee: </span>{request.nominee.name} ({request.nominee.email})</p>}
          </div>
          {request.details && <p className="whitespace-pre-wrap rounded-lg bg-ink-50 p-3 text-sm text-ink-700">{request.details}</p>}

          <div>
            <p className="mb-1 text-xs uppercase tracking-wide text-ink-500">Held on this email</p>
            {detail ? <FoundData data={detail.data} /> : <p className="text-sm text-ink-400">Looking…</p>}
          </div>

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          {message && <p role="status" className="text-sm text-green-700">{message}</p>}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!!busy}
              onClick={() => run('summary', () => api.sendSummary(request.id), () => 'Summary emailed.')}
              className="btn-secondary btn-sm"
            >
              {busy === 'summary' ? 'Sending…' : 'Email them a data summary'}
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => setConfirming(true)}
              className="btn-sm rounded-lg border border-red-200 bg-red-50 px-3 text-red-700 hover:bg-red-100"
            >
              Erase their data
            </button>
            {['in-progress', 'completed', 'rejected'].filter(s => s !== request.status).map(s => (
              <button
                key={s}
                type="button"
                disabled={!!busy}
                onClick={() => run(s, () => api.update(request.id, { status: s, note: note.trim() || undefined }), () => { setNote(''); return 'Saved.'; })}
                className="btn-secondary btn-sm"
              >
                Mark {s.replace('-', ' ')}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="Note for the record (what was done, reply sent…)"
              aria-label="Note for the record"
              className="min-w-0 flex-1 rounded-lg border border-ink-200 px-3 py-2 text-sm"
              maxLength={2000}
            />
            <button
              type="button"
              disabled={!!busy || !note.trim()}
              onClick={() => run('note', () => api.update(request.id, { note: note.trim() }), () => { setNote(''); return 'Note added.'; })}
              className="btn-secondary btn-sm"
            >
              Add note
            </button>
          </div>

          {(request.notes || []).length > 0 && (
            <ul className="space-y-1 border-t border-ink-100 pt-3 text-xs text-ink-600">
              {request.notes.map((n, i) => (
                <li key={i}><span className="text-ink-400">{day(n.at)} · {n.by}:</span> {n.note}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title="Erase their data?"
          description={request.email}
          confirmLabel="Erase"
          loading={busy === 'erase'}
          onConfirm={erase}
          onCancel={() => setConfirming(false)}
        >
          <p className="text-sm text-ink-600">
            Every assessment attempt, snapshot, application and support message listed on this request is deleted. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

export default function PrivacyDesk({ api, emptyText = 'No requests yet.' }) {
  const [result, setResult] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    api.list()
      .then(setResult)
      .catch(err => setError(errorMessage(err, 'Could not load the requests.')));
  }, [api]);
  useEffect(load, [load]);

  function replace(updated) {
    setResult((current) => {
      if (!current) return current;
      const data = current.data.map(r => (r.id === updated.id ? updated : r));
      const counts = Object.fromEntries(Object.keys(current.counts || {}).map(s => [s, data.filter(r => r.status === s).length]));
      return { ...current, data, counts };
    });
  }

  const all = result?.data || [];
  const list = status ? all.filter(r => r.status === status) : all;

  return (
    <>
      {error && <div role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {['', 'open', 'in-progress', 'completed', 'rejected'].map(s => (
          <button
            key={s || 'all'}
            type="button"
            aria-pressed={status === s}
            onClick={() => setStatus(s)}
            className={`rounded-lg px-3 py-1.5 text-sm ${status === s ? 'bg-cobalt-600 font-medium text-white' : 'border border-ink-200 bg-white text-ink-600 hover:border-cobalt-300'}`}
          >
            {s ? s.charAt(0).toUpperCase() + s.slice(1).replace('-', ' ') : 'All'}
            {s && result?.counts?.[s] != null && <span className="ml-1.5 text-xs opacity-70">{result.counts[s]}</span>}
          </button>
        ))}
        <button type="button" onClick={load} className="ml-auto text-sm text-cobalt-600 hover:underline">Refresh</button>
      </div>

      {!result ? (
        !error && <div className="h-24 animate-pulse rounded-xl border border-ink-200 bg-white" />
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-ink-200 bg-white px-5 py-16 text-center text-sm text-ink-500">
          {status ? 'No requests in this view.' : emptyText}
        </div>
      ) : (
        <div className="space-y-3">
          {list.map(r => <RequestCard key={r.id} api={api} request={r} types={result.types || {}} onChanged={replace} />)}
        </div>
      )}
    </>
  );
}
