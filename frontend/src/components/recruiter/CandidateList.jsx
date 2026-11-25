// The list of people about to be invited, with the last word left to the
// recruiter.
//
// A spreadsheet is never quite the list you want to send. Someone has left,
// someone was added by hand at the last minute, one row is a colleague who
// should not be tested. Re-exporting the file to fix that is not a reasonable
// thing to ask, so the parsed list is editable here: remove a row, or add a
// person the file did not have.
//
// Shared by both upload panels - the one on the create form and the one on the
// assessment page - so the list behaves the same in both, and there is one
// place to fix when it does not.

import { useState } from 'react';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

function Row({ row, onRemove, disabled }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-ink-100 bg-white px-3 py-1.5 text-sm">
      <div className="min-w-0 truncate">
        <span className="font-medium text-ink-800">{row.name}</span>
        <span className="text-ink-400"> · {row.email}</span>
      </div>
      <div className="flex flex-shrink-0 items-center gap-2">
        {/* Only rows that came from a file have a line number. One typed in
            here has nothing to point at, so it says where it came from. */}
        <span className="text-xs text-ink-400">
          {Number.isInteger(row.row) ? `row ${row.row}` : 'added by hand'}
        </span>
        <button
          type="button"
          onClick={() => onRemove(row.email)}
          disabled={disabled}
          aria-label={`Remove ${row.email}`}
          title={`Remove ${row.email}`}
          className="rounded p-0.5 leading-none text-ink-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
        >
          ×
        </button>
      </div>
    </div>
  );
}

/** "98 name is missing · 2 not a valid email address" - why, at a glance. */
function reasonSummary(problems) {
  const counts = new Map();
  for (const p of problems) {
    const short = String(p.reason || 'Invalid row').split(' — ')[0].replace(/\.$/, '');
    counts.set(short, (counts.get(short) || 0) + 1);
  }
  return [...counts].map(([reason, n]) => `${n} · ${reason.toLowerCase()}`).join(', ');
}

/** One skipped row, tinted by whether it is a fault or just already done. */
function SkippedRow({ row, tone }) {
  const styles = tone === 'problem'
    ? { box: 'border-red-100 bg-red-50/60', reason: 'text-red-700' }
    : { box: 'border-amber-100 bg-amber-50/60', reason: 'text-amber-800' };

  return (
    <div className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-1.5 text-sm ${styles.box}`}>
      <span className="min-w-0 truncate">
        <span className="font-medium text-ink-800">{row.name || <em className="text-ink-400">no name</em>}</span>
        <span className="text-ink-400"> · {row.email || <em>no email</em>}</span>
      </span>
      <span className={`flex-shrink-0 text-xs ${styles.reason}`}>{row.reason}</span>
    </div>
  );
}

export default function CandidateList({
  rows,
  onChange,
  problems = [],
  duplicates = [],
  disabled = false,
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  const remove = (target) => onChange(rows.filter(r => r.email !== target));

  function add(e) {
    // Nested inside the create form, so this must never submit it.
    e.preventDefault();
    e.stopPropagation();

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName) return setError('Enter a name.');
    if (!cleanEmail) return setError('Enter an email address.');
    if (!EMAIL_RE.test(cleanEmail)) return setError('That is not a valid email address.');
    if (rows.some(r => r.email === cleanEmail)) return setError('That address is already on the list.');

    onChange([...rows, { name: cleanName.slice(0, 120), email: cleanEmail }]);
    setName('');
    setEmail('');
    setError('');
    setAdding(false);
  }

  return (
    <div className="space-y-2">
      {rows.length > 0 && (
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {rows.map(r => (
            <Row key={r.email} row={r} onRemove={remove} disabled={disabled} />
          ))}
        </div>
      )}

      {/* Rows that cannot be invited - a missing field, a bad address. */}
      {problems.length > 0 && (
        // Open by default when nothing at all can be sent: "100 rows cannot be
        // invited" with the reasons folded away reads as a broken upload, when
        // the file usually just has blank names or example.com addresses.
        <details open={rows.length === 0} className="rounded-lg border border-red-100 bg-red-50/40 p-2.5">
          <summary className="cursor-pointer text-sm font-medium text-red-800">
            {problems.length} row{problems.length === 1 ? '' : 's'} cannot be invited
            <span className="ml-1 font-normal text-red-700">
              ({reasonSummary(problems)})
            </span>
          </summary>
          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
            {problems.map(r => <SkippedRow key={`${r.row}-${r.email}-p`} row={r} tone="problem" />)}
          </div>
        </details>
      )}

      {/* Already invited, or listed twice. Not a fault - these people are
          simply already handled, and re-uploading a sheet you have grown is
          the normal way to use this. Nobody is emailed twice. */}
      {duplicates.length > 0 && (
        <details className="rounded-lg border border-amber-100 bg-amber-50/40 p-2.5">
          <summary className="cursor-pointer text-sm font-medium text-amber-800">
            {duplicates.length} already invited - they will not be emailed again
          </summary>
          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
            {duplicates.map(r => <SkippedRow key={`${r.row}-${r.email}-d`} row={r} tone="duplicate" />)}
          </div>
        </details>
      )}

      {/* Adding someone the file did not have. */}
      {adding ? (
        <div className="space-y-2 rounded-lg border border-ink-200 bg-white p-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={name}
              onChange={(e) => { setName(e.target.value); setError(''); }}
              placeholder="Candidate name"
              disabled={disabled}
              className="input flex-1 py-1.5 text-sm"
            />
            <input
              type="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setError(''); }}
              placeholder="candidate@email.com"
              disabled={disabled}
              // Enter adds the person rather than submitting the form around it.
              onKeyDown={(e) => { if (e.key === 'Enter') add(e); }}
              className="input flex-1 py-1.5 text-sm"
            />
            <button type="button" onClick={add} disabled={disabled} className="btn-secondary btn-sm">
              Add
            </button>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button
            type="button"
            onClick={() => { setAdding(false); setError(''); setName(''); setEmail(''); }}
            className="text-xs text-ink-500 hover:text-ink-800"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          disabled={disabled}
          className="text-sm text-cobalt-600 hover:underline disabled:opacity-50"
        >
          + Add someone not in the file
        </button>
      )}
    </div>
  );
}
