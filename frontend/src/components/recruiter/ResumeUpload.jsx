import { useRef, useState } from 'react';
import { openingAPI, errorMessage } from '../../api.js';
import { useToast } from '../../lib/toast.jsx';
import {
  readResumeFiles, readApplicantExport, RESUME_TYPES, EXPORT_TYPES, MAX_FILES,
} from '../../lib/readDocument.js';
import { Alert, Badge, Button, FileTextIcon } from '../ui/index.jsx';

export const SOURCE_LABELS = {
  linkedin: 'LinkedIn',
  indeed: 'Indeed',
  naukri: 'Naukri',
  internshala: 'Internshala',
  'apply-link': 'Apply link',
  email: 'Email',
  upload: 'Upload',
  other: 'Other',
};
const UPLOAD_SOURCES = ['naukri', 'linkedin', 'indeed', 'internshala', 'email', 'other'];
const BATCH = 25;

const TABS = [
  { id: 'files', label: 'Resume files' },
  { id: 'export', label: 'Applicant export' },
];

/**
 * Adds applicants to a job opening: resume files (PDF, Word, or a zip of
 * them), or the applicant spreadsheet a job site exports. Files are read in
 * the browser; only their text is sent.
 */
export default function ResumeUpload({ openingId, onAdded, disabled = false }) {
  const toast = useToast();
  const fileRef = useRef(null);
  const [tab, setTab] = useState('files');
  const [source, setSource] = useState('naukri');
  const [reading, setReading] = useState(null);     // { done, total, current }
  const [ready, setReady] = useState(null);         // { items, problems, label }
  const [sending, setSending] = useState(null);     // { done, total }
  const [result, setResult] = useState(null);       // { added, duplicates, skipped }
  const [dragOver, setDragOver] = useState(false);

  function reset() {
    setReady(null);
    setResult(null);
  }

  async function take(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    reset();
    setReading({ done: 0, total: files.length, current: '' });
    try {
      if (tab === 'export') {
        const out = await readApplicantExport(files[0]);
        setReady({ items: out.items, problems: out.problems, label: `${files[0].name} · ${out.sheetName}` });
      } else {
        const out = await readResumeFiles(files, setReading);
        setReady({ items: out.items, problems: out.problems, label: files.length === 1 ? files[0].name : `${files.length} files` });
      }
    } catch (err) {
      setReady({ items: [], problems: [{ fileName: files[0].name, reason: err.message || 'That file could not be read.' }], label: files[0].name });
    } finally {
      setReading(null);
    }
  }

  async function send() {
    const items = ready.items;
    const total = { added: 0, duplicates: [], skipped: [] };
    setSending({ done: 0, total: items.length });
    try {
      for (let i = 0; i < items.length; i += BATCH) {
        // eslint-disable-next-line no-await-in-loop
        const r = await openingAPI.upload(openingId, items.slice(i, i + BATCH), source);
        total.added += r.added;
        total.duplicates.push(...(r.duplicates || []));
        total.skipped.push(...(r.skipped || []));
        setSending({ done: Math.min(items.length, i + BATCH), total: items.length });
      }
      setResult({ ...total, skipped: [...ready.problems.map(p => ({ label: p.fileName, reason: p.reason })), ...total.skipped] });
      setReady(null);
      onAdded?.(total.added);
    } catch (err) {
      toast.error(errorMessage(err, 'Those resumes could not be added.'));
      if (total.added) onAdded?.(total.added);
    } finally {
      setSending(null);
    }
  }

  const busy = !!reading || !!sending;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-fit gap-1 rounded-lg bg-ink-50 p-1">
          {TABS.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => { setTab(t.id); reset(); }}
              disabled={busy}
              className={`rounded-md px-3 py-1.5 text-sm transition ${
                tab === t.id ? 'bg-white font-medium text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-600">
          Came from
          <select value={source} onChange={e => setSource(e.target.value)} disabled={busy} className="input h-9 w-auto py-1 pr-8">
            {UPLOAD_SOURCES.map(s => <option key={s} value={s}>{SOURCE_LABELS[s]}</option>)}
          </select>
        </label>
      </div>

      <div
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); if (!busy && !disabled) take(e.dataTransfer.files); }}
        className={`rounded-xl border-2 border-dashed px-5 py-6 text-center transition ${dragOver ? 'border-cobalt-400 bg-cobalt-50' : 'border-ink-200 bg-ink-50/40'}`}
      >
        <label className={`btn-secondary btn-sm cursor-pointer ${busy || disabled ? 'pointer-events-none opacity-50' : ''}`}>
          <FileTextIcon className="mr-1.5" />
          {tab === 'export' ? 'Choose the export' : 'Choose resumes'}
          <input
            ref={fileRef}
            type="file"
            multiple={tab === 'files'}
            accept={tab === 'export' ? EXPORT_TYPES : RESUME_TYPES}
            onChange={(e) => { take(e.target.files); e.target.value = ''; }}
            disabled={busy || disabled}
            className="hidden"
          />
        </label>
        <p className="mt-2 text-xs text-ink-500">
          {tab === 'export'
            ? 'The applicant list (.xlsx or .csv) you download from the job site. Every column is read: skills, experience, current company.'
            : `PDF or Word (.docx) resumes, or a .zip of them, or drop them here. Up to ${MAX_FILES} at a time.`}
        </p>
      </div>

      {reading && (
        <div className="text-sm text-ink-600">
          Reading {Math.min(reading.done + 1, reading.total)} of {reading.total}…
          {reading.current && <span className="ml-1 text-ink-400">{reading.current}</span>}
        </div>
      )}

      {ready && (
        <div className="space-y-3 rounded-xl border border-ink-100 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green">{ready.items.length} ready to screen</Badge>
            {ready.problems.length > 0 && <Badge tone="red">{ready.problems.length} could not be read</Badge>}
            <span className="text-xs text-ink-400">{ready.label}</span>
          </div>
          {ready.problems.length > 0 && <ProblemList rows={ready.problems.map(p => ({ label: p.fileName, reason: p.reason }))} />}
          <div className="flex items-center gap-2">
            <Button onClick={send} disabled={!ready.items.length || busy || disabled} loading={!!sending}>
              {sending
                ? `Adding ${sending.done} of ${sending.total}…`
                : `Add ${ready.items.length} applicant${ready.items.length === 1 ? '' : 's'} and screen`}
            </Button>
            <button type="button" onClick={reset} disabled={busy} className="btn-ghost btn-sm">Cancel</button>
          </div>
        </div>
      )}

      {result && (
        <Alert tone={result.added ? 'success' : 'warn'} title={`${result.added} applicant${result.added === 1 ? '' : 's'} added. Screening has started.`} onDismiss={() => setResult(null)}>
          {result.duplicates.length > 0 && (
            <p className="text-sm">
              {result.duplicates.length === 1 ? '1 was' : `${result.duplicates.length} were`} already on this job and {result.duplicates.length === 1 ? 'was' : 'were'} not added again.
            </p>
          )}
          {result.skipped.length > 0 && <ProblemList rows={result.skipped} />}
        </Alert>
      )}
    </div>
  );
}

function ProblemList({ rows }) {
  return (
    <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
      {rows.slice(0, 100).map((p, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <li key={i} className="flex gap-2">
          <span className="max-w-[45%] truncate font-medium text-ink-700">{p.label}</span>
          <span className="text-ink-500">{p.reason}</span>
        </li>
      ))}
    </ul>
  );
}
