// Picking a candidate list before the assessment exists.
//
// BulkInvite sends straight away, because on the assessment page there is
// something to invite people to. Here there is not yet - the assessment is
// created when the form is submitted - so this parses the file, shows what it
// found and hands the rows upward. The invitations go out immediately after
// the assessment is created, as one step from the recruiter's side.
//
// The parsing, the column matching and the row rules are the same module the
// assessment page uses. Only the moment of sending differs.

import { useRef, useState } from 'react';
import { usePlanFeatures } from '../lib/planFeatures.js';
import CandidateList from './CandidateList.jsx';
import { useToast } from '../lib/toast.jsx';
import {
  parseCandidateFile, reviewRows, downloadTemplate, ACCEPTED_TYPES, MAX_ROWS,
} from '../lib/candidateSheet.js';

export default function CandidateSheetPicker({ value = [], onChange, disabled = false }) {
  const toast = useToast();
  const { has, lacks, planName } = usePlanFeatures();
  const fileRef = useRef(null);

  const [fileName, setFileName] = useState('');
  const [problems, setProblems] = useState([]);
  const [duplicates, setDuplicates] = useState([]);
  const [columns, setColumns] = useState(null);
  const [parseError, setParseError] = useState('');
  const [busy, setBusy] = useState(false);

  const included = has('bulk-invite');

  function reset() {
    setFileName('');
    setProblems([]);
    setDuplicates([]);
    setColumns(null);
    setParseError('');
    onChange([]);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function handleFile(e) {
    const chosen = e.target.files?.[0];
    if (!chosen) return;

    setBusy(true);
    setParseError('');
    try {
      const { rows, nameColumn, emailColumn, sheetName } = await parseCandidateFile(chosen);

      if (rows.length > MAX_ROWS) {
        reset();
        setParseError(`That file has ${rows.length} rows. Upload at most ${MAX_ROWS} at a time.`);
        return;
      }

      const { ready, problems: bad, duplicates: dupes } = reviewRows(rows);
      setFileName(chosen.name);
      setColumns({ nameColumn, emailColumn, sheetName });
      setProblems(bad);
      setDuplicates(dupes);
      // The whole row, line number included. It used to be reduced to name
      // and email here, which is why every line read "row undefined" - the
      // number was discarded before anything could show it. The form strips
      // it back down when it sends.
      onChange(ready);

      if (!ready.length) {
        setParseError('No row in that file can be invited. Every row needs both a name and a valid email.');
      }
    } catch (err) {
      reset();
      setParseError(err.message || 'That file could not be read.');
    } finally {
      setBusy(false);
    }
  }

  if (lacks('bulk-invite') && !included) {
    return (
      <div className="alert-info">
        <div>
          <p className="font-medium">Inviting from a spreadsheet is on Growth and Enterprise</p>
          <p className="mt-0.5 text-sm opacity-90">
            Your {planName || 'current'} plan invites candidates one at a time, from the assessment page
            once it exists.
          </p>
          <a href="/pricing" className="btn-secondary btn-sm mt-3 inline-flex">See plans</a>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label
          className={`btn-secondary btn-sm cursor-pointer ${
            disabled || busy ? 'pointer-events-none opacity-50' : ''
          }`}
        >
          {busy ? 'Reading…' : 'Choose a file'}
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPTED_TYPES}
            onChange={handleFile}
            disabled={disabled || busy}
            className="hidden"
          />
        </label>

        <button
          type="button"
          onClick={() => downloadTemplate().catch(
            () => toast.error('The template could not be generated. Check your connection and try again.')
          )}
          className="text-sm text-cobalt-600 hover:underline"
        >
          Download a template
        </button>

        {fileName && (
          <span className="text-sm text-ink-500">
            {fileName}
            <button type="button" onClick={reset} className="ml-2 text-ink-400 hover:text-ink-700">clear</button>
          </span>
        )}
      </div>

      <p className="text-xs text-ink-400">
        .xlsx, .xls or .csv with a <strong>name</strong> column and an <strong>email</strong> column. Both are
        required on every row. Up to {MAX_ROWS} rows.
      </p>

      {parseError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
          {parseError}
        </div>
      )}

      {columns && (
        <div className="space-y-2 rounded-xl border border-ink-100 bg-ink-50/50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            {value.length > 0 && <span className="badge-green">{value.length} will be invited</span>}
            {problems.length > 0 && <span className="badge-red">{problems.length} cannot be invited</span>}
            {duplicates.length > 0 && <span className="badge-yellow">{duplicates.length} already invited</span>}
            <span className="text-xs text-ink-400">
              Reading “{columns.nameColumn}” and “{columns.emailColumn}” from {columns.sheetName}
            </span>
          </div>

          <CandidateList
            rows={value}
            onChange={onChange}
            problems={problems}
            duplicates={duplicates}
            disabled={disabled}
          />

          {value.length > 0 && (
            <p className="text-xs text-ink-500">
              These are invited as soon as the assessment is created - questions have to exist before anyone
              can be sent a link.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
