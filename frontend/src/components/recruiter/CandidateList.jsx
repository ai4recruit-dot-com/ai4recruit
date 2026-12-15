// The list of people about to be invited, with the last word left to the
// recruiter.
//
// A spreadsheet is never quite the list you want to send. Someone has left,
// someone was added by hand at the last minute, one row is a colleague who
// should not be tested. Re-exporting the file to fix that is not a reasonable
// thing to ask, so the parsed list is editable here: remove a row, or add a
// person the file did not have.
//
// Shown a page at a time (10, 25, 50 or 100 rows) because a file can hold
// hundreds of people. Rows are numbered by their place in the list, from 1:
// remove row 3 and row 4 becomes row 3.
//
// Used by the invite panel on both the create form and the assessment page,
// so the list behaves the same in both, and there is one place to fix when it
// does not.

import { useState } from 'react';
import { Pagination } from '../ui/index.jsx';
import { reviewRows } from '../../lib/candidateSheet.js';
import { useLocalPage } from '../../lib/useLocalPage.js';

const Number_ = ({ n }) => (
  <span className="w-8 flex-shrink-0 text-right font-mono text-xs tabular-nums text-ink-400">{n}</span>
);

function Row({ n, row, onRemove, disabled }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-ink-100 bg-white px-3 py-1.5 text-sm">
      <div className="flex min-w-0 items-center gap-3">
        <Number_ n={n} />
        <div className="min-w-0 truncate">
          <span className="font-medium text-ink-800">{row.name}</span>
          <span className="text-ink-400"> · {row.email}</span>
        </div>
      </div>
      <button
        type="button"
        onClick={() => onRemove(row.email)}
        disabled={disabled}
        aria-label={`Remove ${row.email}`}
        title={`Remove ${row.email}`}
        className="flex-shrink-0 rounded p-0.5 leading-none text-ink-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
      >
        ×
      </button>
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
function SkippedRow({ n, row, tone }) {
  const styles = tone === 'problem'
    ? { box: 'border-red-100 bg-red-50/60', reason: 'text-red-700' }
    : { box: 'border-amber-100 bg-amber-50/60', reason: 'text-amber-800' };

  return (
    <div className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-1.5 text-sm ${styles.box}`}>
      <span className="flex min-w-0 items-center gap-3">
        <Number_ n={n} />
        <span className="min-w-0 truncate">
          <span className="font-medium text-ink-800">{row.name || <em className="text-ink-400">no name</em>}</span>
          <span className="text-ink-400"> · {row.email || <em>no email</em>}</span>
        </span>
      </span>
      <span className={`flex-shrink-0 text-right text-xs ${styles.reason}`}>{row.reason}</span>
    </div>
  );
}

function SkippedList({ rows, tone }) {
  const paging = useLocalPage(rows);
  return (
    <div className="mt-2 space-y-1">
      {paging.items.map((r, i) => (
        <SkippedRow key={`${r.row}-${r.email}-${i}`} n={paging.start + i + 1} row={r} tone={tone} />
      ))}
      <Pagination {...paging.pager} className="mt-2" />
    </div>
  );
}

export default function CandidateList({
  rows,
  onChange,
  problems = [],
  duplicates = [],
  disabled = false,
  allowAdd = true,
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const paging = useLocalPage(rows);

  const remove = (target) => onChange(rows.filter(r => r.email !== target));

  function add(e) {
    // Nested inside the create form, so this must never submit it.
    e.preventDefault();
    e.stopPropagation();

    const cleanName = name.trim().slice(0, 120);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanName) return setError('Enter a name.');
    if (!cleanEmail) return setError('Enter an email address.');
    if (rows.some(r => r.email === cleanEmail)) return setError('That address is already on the list.');
    // The same rules as a row from the file.
    const { problems: bad } = reviewRows([{ name: cleanName, email: cleanEmail }]);
    if (bad.length) return setError(bad[0].reason);

    onChange([...rows, { name: cleanName, email: cleanEmail }]);
    setName('');
    setEmail('');
    setError('');
    setAdding(false);
  }

  return (
    <div className="space-y-2">
      {rows.length > 0 && (
        <div className="space-y-1">
          {paging.items.map((r, i) => (
            <Row key={r.email} n={paging.start + i + 1} row={r} onRemove={remove} disabled={disabled} />
          ))}
          <Pagination {...paging.pager} className="mt-2" />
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
          <SkippedList rows={problems} tone="problem" />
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
          <SkippedList rows={duplicates} tone="duplicate" />
        </details>
      )}

      {/* Adding someone the file did not have. */}
      {allowAdd && (adding ? (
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
      ))}
    </div>
  );
}
