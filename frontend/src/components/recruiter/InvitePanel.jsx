// Inviting candidates - one panel on the create form and on the assessment
// page, so it looks and works the same in both places.
//
// Two ways in, as tabs: one person at a time, or a spreadsheet. The only
// difference between the two places is when the email goes out:
//
//   mode "send"    - the assessment page. There is an assessment, so "Send
//                    invite" and "Invite N candidates" send straight away.
//   mode "collect" - the create form. There is nothing to invite anyone to
//                    yet, so people are gathered into a list (value /
//                    onChange) and invited the moment the assessment exists.
//
// Nothing here is a <form>: on the create form this sits inside one, and a
// nested form would submit the whole assessment on Enter.

import { useEffect, useRef, useState } from 'react';
import { recruiterAPI, errorMessage } from '../../api.js';
import { useToast } from '../../lib/toast.jsx';
import { usePlanFeatures } from '../../lib/planFeatures.js';
import { useSendJob } from '../../lib/useSendJob.js';
import UpgradeNotice from '../common/UpgradeNotice.jsx';
import SendProgress from './SendProgress.jsx';
import CandidateList from './CandidateList.jsx';
import {
  parseCandidateFile, reviewRows, downloadTemplate, ACCEPTED_TYPES, MAX_ROWS,
} from '../../lib/candidateSheet.js';
import { Alert, Badge, Button, UsersIcon, FileTextIcon } from '../ui/index.jsx';

const TABS = [
  { id: 'one', label: 'One at a time' },
  { id: 'sheet', label: 'From a spreadsheet' },
];

export default function InvitePanel({
  mode = 'send',
  assessmentId,
  onInvited,
  value = [],
  onChange,
  disabled = false,
}) {
  const collect = mode === 'collect';
  const toast = useToast();
  const { has, lacks, planName } = usePlanFeatures();
  const [tab, setTab] = useState('one');

  /* ── One at a time ── */
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [oneMsg, setOneMsg] = useState(null);   // { ok, text }
  const [oneBusy, setOneBusy] = useState(false);

  async function addOne(e) {
    e.preventDefault();
    e.stopPropagation();
    const cleanName = name.trim().slice(0, 120);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanName || !cleanEmail) return setOneMsg({ ok: false, text: 'Enter a name and an email address.' });
    // The same rules as a row from a spreadsheet.
    const { problems } = reviewRows([{ name: cleanName, email: cleanEmail }]);
    if (problems.length) return setOneMsg({ ok: false, text: problems[0].reason });

    if (collect) {
      if (value.some(r => r.email === cleanEmail)) return setOneMsg({ ok: false, text: 'That address is already on the list.' });
      onChange([...value, { name: cleanName, email: cleanEmail }]);
      setName('');
      setEmail('');
      setOneMsg({ ok: true, text: `${cleanName} added.` });
      return undefined;
    }

    setOneBusy(true);
    setOneMsg(null);
    try {
      const res = await recruiterAPI.inviteCandidate(assessmentId, cleanName, cleanEmail);
      setOneMsg({
        ok: true,
        text: res.emailSent ? `✓ Invite emailed to ${cleanEmail}` : 'Saved. Email not sent (server email not configured).',
      });
      setName('');
      setEmail('');
      setInvited(null);
      await onInvited?.();
    } catch (err) {
      setOneMsg({ ok: false, text: err.response?.data?.error || 'Failed to invite candidate' });
    } finally {
      setOneBusy(false);
    }
    return undefined;
  }

  /* ── From a spreadsheet ── */
  const fileRef = useRef(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState(null);   // { ready, problems, duplicates, nameColumn, emailColumn, sheetName }
  const [parseError, setParseError] = useState('');
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const send = useSendJob(assessmentId);
  // Who is already invited, so the preview can say so before anything is sent.
  // Only every email, and only once the spreadsheet tab is opened.
  const [invited, setInvited] = useState(null);
  useEffect(() => {
    if (collect || tab !== 'sheet' || invited || !assessmentId) return;
    recruiterAPI.invitedEmails(assessmentId).then(setInvited).catch(() => setInvited([]));
  }, [collect, tab, invited, assessmentId]);

  function clearFile() {
    setFileName('');
    setPreview(null);
    setParseError('');
    if (!collect) send.reset();
    if (fileRef.current) fileRef.current.value = '';
  }

  async function handleFile(e) {
    const chosen = e.target.files?.[0];
    if (!chosen) return;
    setReading(true);
    setParseError('');
    if (!collect) send.reset();
    try {
      const { rows, nameColumn, emailColumn, sheetName } = await parseCandidateFile(chosen);
      if (rows.length > MAX_ROWS) {
        clearFile();
        setParseError(`That file has ${rows.length} rows. Upload at most ${MAX_ROWS} at a time.`);
        return;
      }
      // On the create form, people already on the list count as already handled.
      const known = collect ? value.map(r => r.email) : (invited || []);
      const { ready, problems, duplicates } = reviewRows(rows, known);
      setFileName(chosen.name);
      setPreview({ ready, problems, duplicates, nameColumn, emailColumn, sheetName });
      if (collect && ready.length) onChange([...value, ...ready]);
      if (!ready.length && !duplicates.length) {
        setParseError('No row in that file can be invited. Every row needs both a name and a valid email.');
      }
    } catch (err) {
      clearFile();
      setParseError(err.message || 'That file could not be read.');
    } finally {
      setReading(false);
    }
  }

  async function sendSheet() {
    if (!preview?.ready.length) return;
    setSending(true);
    try {
      const res = await recruiterAPI.inviteBulk(assessmentId, preview.ready.map(r => ({ name: r.name, email: r.email })));
      // 202: the work is queued, not done. The panel follows it from here.
      toast.success(res.summary || `${res.queued} invitations queued`);
      send.watch(res.jobId);
      setPreview(null);
      setFileName('');
      setInvited(null);
      if (fileRef.current) fileRef.current.value = '';
      await onInvited?.();
    } catch (err) {
      const data = err.response?.data;
      // The server reports rejected rows too - surface them rather than only
      // the headline, or the recruiter cannot tell which rows to fix.
      if (data?.rejected?.length || data?.duplicates?.length) {
        setPreview(p => p && { ...p, problems: data.rejected || [], duplicates: data.duplicates || [], ready: [] });
      }
      toast.error(errorMessage(err, 'Those invitations could not be sent.'));
    } finally {
      setSending(false);
    }
  }

  const sheetLocked = lacks('bulk-invite') && !has('bulk-invite');

  return (
    <div className="space-y-4">
      <div className="flex w-fit gap-1 rounded-lg bg-ink-50 p-1">
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-md px-3 py-1.5 text-sm transition ${
              tab === t.id ? 'bg-white font-medium text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'one' ? (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={name}
              onChange={e => { setName(e.target.value); setOneMsg(null); }}
              placeholder="Candidate name"
              disabled={disabled || oneBusy}
              className="input flex-1"
            />
            <input
              type="email"
              value={email}
              onChange={e => { setEmail(e.target.value); setOneMsg(null); }}
              onKeyDown={e => { if (e.key === 'Enter') addOne(e); }}
              placeholder="candidate@email.com"
              disabled={disabled || oneBusy}
              className="input flex-1"
            />
            <button
              type="button"
              onClick={addOne}
              disabled={disabled || oneBusy}
              className="btn-primary whitespace-nowrap px-4 py-2 text-sm disabled:opacity-50"
            >
              {collect ? 'Add' : oneBusy ? 'Sending...' : 'Send Invite'}
            </button>
          </div>
          {oneMsg && <p className={`text-sm ${oneMsg.ok ? 'text-ink-600' : 'text-fail-600'}`}>{oneMsg.text}</p>}
        </div>
      ) : sheetLocked ? (
        <UpgradeNotice feature="bulk-invite">
          Your {planName || 'current'} plan invites candidates one at a time.
        </UpgradeNotice>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className={`btn-secondary btn-sm cursor-pointer ${disabled || reading ? 'pointer-events-none opacity-50' : ''}`}>
              <FileTextIcon className="mr-1.5" />
              {reading ? 'Reading…' : 'Choose a file'}
              <input
                ref={fileRef}
                type="file"
                accept={ACCEPTED_TYPES}
                onChange={handleFile}
                disabled={disabled || reading}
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
                <button type="button" onClick={clearFile} className="ml-2 text-ink-400 hover:text-ink-700">clear</button>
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

          {/* On the assessment page the file is checked here, then sent. On
              the create form its rows join the list below straight away. */}
          {preview && !collect && (
            <div className="space-y-3 rounded-xl border border-ink-100 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="green">{preview.ready.length} will be invited</Badge>
                {preview.problems.length > 0 && <Badge tone="red">{preview.problems.length} cannot be invited</Badge>}
                {preview.duplicates.length > 0 && <Badge tone="yellow">{preview.duplicates.length} already invited</Badge>}
                <span className="text-xs text-ink-400">
                  Reading “{preview.nameColumn}” and “{preview.emailColumn}” from {preview.sheetName}
                </span>
              </div>
              <CandidateList
                rows={preview.ready}
                onChange={rows => setPreview(p => p && { ...p, ready: rows })}
                problems={preview.problems}
                duplicates={preview.duplicates}
                disabled={sending || disabled}
              />
              <div className="flex items-center gap-2 pt-1">
                <Button onClick={sendSheet} disabled={sending || disabled || preview.ready.length === 0} loading={sending}>
                  <UsersIcon className="mr-1.5" />
                  {sending ? 'Sending…' : `Invite ${preview.ready.length} candidate${preview.ready.length === 1 ? '' : 's'}`}
                </Button>
                <button type="button" onClick={clearFile} className="btn-ghost btn-sm">Cancel</button>
              </div>
            </div>
          )}

          {preview && collect && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="green">{preview.ready.length} added</Badge>
              {preview.problems.length > 0 && <Badge tone="red">{preview.problems.length} cannot be invited</Badge>}
              {preview.duplicates.length > 0 && <Badge tone="yellow">{preview.duplicates.length} already on the list</Badge>}
              <span className="text-xs text-ink-400">
                Reading “{preview.nameColumn}” and “{preview.emailColumn}” from {preview.sheetName}
              </span>
            </div>
          )}
        </div>
      )}

      {!collect && <SendProgress job={send.job} error={send.error} noun="invitation" />}

      {/* The create form's list: everyone gathered so far, from either tab. */}
      {collect && (value.length > 0 || (preview && (preview.problems.length || preview.duplicates.length))) && (
        <div className="space-y-2 rounded-xl border border-ink-100 bg-ink-50/50 p-3">
          {value.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge tone="green">{value.length} will be invited</Badge>
              <button type="button" onClick={() => { onChange([]); clearFile(); }} disabled={disabled} className="text-xs text-ink-500 hover:text-fail-600">
                Clear list
              </button>
            </div>
          )}
          <CandidateList
            rows={value}
            onChange={onChange}
            problems={preview?.problems || []}
            duplicates={preview?.duplicates || []}
            disabled={disabled}
            allowAdd={false}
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
