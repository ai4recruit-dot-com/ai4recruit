// Inviting a list of candidates from a spreadsheet.
//
// The shape of this panel follows from one rule: nothing is sent until the
// recruiter has seen what will be sent. So the file is read in the browser, the
// rows are shown split into "will go" and "will not, and why", and only then is
// there a button to send. A bulk email is the least reversible thing this app
// does.

import { useRef, useState } from 'react';
import { recruiterAPI, errorMessage } from '../api.js';
import { useToast } from '../lib/toast.jsx';
import { usePlanFeatures } from '../lib/planFeatures.js';
import {
  parseCandidateFile, reviewRows, downloadTemplate, ACCEPTED_TYPES, MAX_ROWS,
} from '../lib/candidateSheet.js';
import { Alert, Badge, Button, UsersIcon, FileTextIcon, AlertIcon } from './ui.jsx';

function UpgradeNotice({ planName }) {
  return (
    <Alert tone="info" title="Spreadsheet invitations are on Growth and Enterprise">
      <p className="text-sm">
        Your {planName || 'current'} plan invites candidates one at a time. Growth and Enterprise let you
        upload a list and invite everyone at once.
      </p>
      <a href="/pricing" className="btn-secondary btn-sm mt-3 inline-flex">See plans</a>
    </Alert>
  );
}

/** One row of the preview, tinted by whether it will be sent. */
function RowLine({ row, problem = false }) {
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-1.5 text-sm ${
        problem ? 'border-red-100 bg-red-50/60' : 'border-ink-100 bg-ink-50'
      }`}
    >
      <div className="min-w-0">
        <span className="font-medium text-ink-800">{row.name || <em className="text-ink-400">no name</em>}</span>
        <span className="text-ink-400"> · {row.email || <em>no email</em>}</span>
      </div>
      <span className={`shrink-0 text-xs ${problem ? 'text-red-700' : 'text-ink-400'}`}>
        {problem ? row.reason : `row ${row.row}`}
      </span>
    </div>
  );
}

export default function BulkInvite({ assessmentId, alreadyInvited = [], onInvited, disabled = false }) {
  const toast = useToast();
  const { has, lacks, planName } = usePlanFeatures();
  const fileRef = useRef(null);

  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);   // { ready, problems, columns }
  const [parseError, setParseError] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);

  const included = has('bulk-invite');

  function reset() {
    setFile(null);
    setPreview(null);
    setParseError('');
    setResult(null);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function handleFile(e) {
    const chosen = e.target.files?.[0];
    if (!chosen) return;

    setParseError('');
    setResult(null);
    setFile(chosen);

    try {
      const { rows, nameColumn, emailColumn, sheetName } = await parseCandidateFile(chosen);
      if (rows.length > MAX_ROWS) {
        setPreview(null);
        setParseError(`That file has ${rows.length} rows. Upload at most ${MAX_ROWS} at a time.`);
        return;
      }
      const { ready, problems } = reviewRows(rows, alreadyInvited);
      setPreview({ ready, problems, nameColumn, emailColumn, sheetName, total: rows.length });
    } catch (err) {
      setPreview(null);
      setParseError(err.message || 'That file could not be read.');
    }
  }

  async function handleSend() {
    if (!preview?.ready.length) return;
    setSending(true);
    try {
      const res = await recruiterAPI.inviteBulk(
        assessmentId,
        preview.ready.map(r => ({ name: r.name, email: r.email })),
      );
      setResult(res);
      toast.success(res.summary || `${res.sent} invitations sent`);
      if (res.failed) {
        toast.error(`${res.failed} could not be emailed. See the list below.`);
      }
      onInvited?.();
      setPreview(null);
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
    } catch (err) {
      const data = err.response?.data;
      // The server reports rejected rows too — surface them rather than only
      // the headline, or the recruiter cannot tell which rows to fix.
      if (data?.rejected?.length || data?.duplicates?.length) {
        setPreview(p => p && {
          ...p,
          problems: [...(data.rejected || []), ...(data.duplicates || [])],
          ready: [],
        });
      }
      toast.error(errorMessage(err, 'Those invitations could not be sent.'));
    } finally {
      setSending(false);
    }
  }

  if (lacks('bulk-invite') && !included) {
    return <UpgradeNotice planName={planName} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className={`btn-secondary btn-sm cursor-pointer ${disabled ? 'pointer-events-none opacity-50' : ''}`}>
          <FileTextIcon className="mr-1.5" />
          Choose a file
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPTED_TYPES}
            onChange={handleFile}
            disabled={disabled}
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

        {file && (
          <span className="text-sm text-ink-500">
            {file.name}
            <button type="button" onClick={reset} className="ml-2 text-ink-400 hover:text-ink-700">clear</button>
          </span>
        )}
      </div>

      <p className="text-xs text-ink-400">
        .xlsx, .xls or .csv, with a <strong>name</strong> column and an <strong>email</strong> column.
        Both are required on every row. Up to {MAX_ROWS} rows per upload.
      </p>

      {parseError && (
        <Alert tone="error" title="That file could not be used">
          <p className="text-sm">{parseError}</p>
        </Alert>
      )}

      {preview && (
        <div className="space-y-3 rounded-xl border border-ink-100 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green">{preview.ready.length} will be invited</Badge>
            {preview.problems.length > 0 && <Badge tone="red">{preview.problems.length} will not</Badge>}
            <span className="text-xs text-ink-400">
              Reading “{preview.nameColumn}” and “{preview.emailColumn}” from {preview.sheetName}
            </span>
          </div>

          {preview.ready.length > 0 && (
            <div className="max-h-56 space-y-1 overflow-y-auto">
              {preview.ready.map(r => <RowLine key={`${r.row}-${r.email}`} row={r} />)}
            </div>
          )}

          {preview.problems.length > 0 && (
            <details className="rounded-lg border border-red-100 bg-red-50/40 p-3">
              <summary className="cursor-pointer text-sm font-medium text-red-800">
                <AlertIcon className="mr-1.5 inline" />
                {preview.problems.length} row{preview.problems.length === 1 ? '' : 's'} will be skipped
              </summary>
              <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                {preview.problems.map(r => <RowLine key={`${r.row}-${r.email}-p`} row={r} problem />)}
              </div>
            </details>
          )}

          <div className="flex items-center gap-2 pt-1">
            <Button
              onClick={handleSend}
              disabled={sending || disabled || preview.ready.length === 0}
              loading={sending}
            >
              <UsersIcon className="mr-1.5" />
              {sending
                ? 'Sending…'
                : `Invite ${preview.ready.length} candidate${preview.ready.length === 1 ? '' : 's'}`}
            </Button>
            <button type="button" onClick={reset} className="btn-ghost btn-sm">Cancel</button>
          </div>
        </div>
      )}

      {result && (
        <Alert tone={result.failed ? 'warn' : 'success'} title={result.summary}>
          {result.failed > 0 && (
            <div className="mt-2 space-y-1">
              {result.invited.filter(r => r.status !== 'invited').map(r => (
                <p key={r.email} className="text-sm">
                  {r.email} — {r.reason || 'not sent'}
                </p>
              ))}
            </div>
          )}
        </Alert>
      )}
    </div>
  );
}
