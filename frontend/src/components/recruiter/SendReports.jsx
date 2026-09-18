// Emailing scored reports to candidates.
//
// The list is shown with checkboxes rather than a single "send to everyone"
// button, because "everyone" is rarely what a recruiter means once a round has
// been running for a week - some of those people already have theirs, and a few
// are not people you want to write to again. Anyone already sent is marked and
// left unticked, so the default action is the safe one.

import { useMemo, useState } from 'react';
import { recruiterAPI, errorMessage } from '../../api.js';
import { useToast } from '../../lib/toast.jsx';
import { Alert, Badge, Button, Modal, MailIcon } from '../ui/index.jsx';

const shortDate = (iso) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function SendReports({ assessmentId, sessions, onSent, onClose }) {
  const toast = useToast();

  const completed = useMemo(
    () => (sessions || []).filter(s => s.status === 'completed'),
    [sessions],
  );

  // Pre-ticked: everyone who has not had theirs yet.
  const [picked, setPicked] = useState(
    () => new Set(completed.filter(s => !s.reportSentAt).map(s => s.id)),
  );
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);

  const chosen = completed.filter(s => picked.has(s.id));
  const resendCount = chosen.filter(s => s.reportSentAt).length;

  function toggle(id) {
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function send() {
    if (!chosen.length) return;
    setSending(true);
    setResult(null);
    try {
      const res = await recruiterAPI.sendReports(assessmentId, {
        sessionIds: chosen.map(s => s.id),
        // The server refuses a repeat unless asked plainly. Ticking someone who
        // already has their report is that plain ask.
        resend: resendCount > 0,
      });
      setResult(res);
      toast.success(res.summary);
      if (res.failed) toast.error(`${res.failed} could not be emailed.`);
      onSent?.();
    } catch (err) {
      toast.error(errorMessage(err, 'Those reports could not be sent.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      title="Email reports to candidates"
      description={`${completed.length} candidate${completed.length === 1 ? ' has' : 's have'} completed this assessment`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-ghost btn-sm">Close</button>
          <Button size="sm" onClick={send} loading={sending} disabled={sending || chosen.length === 0}>
            <MailIcon className="mr-1.5" />
            {sending ? 'Sending…' : `Send ${chosen.length} report${chosen.length === 1 ? '' : 's'}`}
          </Button>
        </>
      }
    >
      {completed.length === 0 ? (
        <p className="py-6 text-sm text-ink-500">
          Nobody has finished yet. Reports can be sent once a candidate completes the assessment.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <button
              type="button"
              className="text-sm text-cobalt-600 hover:underline"
              onClick={() => setPicked(
                picked.size === completed.length ? new Set() : new Set(completed.map(s => s.id)),
              )}
            >
              {picked.size === completed.length ? 'Clear all' : 'Select everyone'}
            </button>
            <span className="text-xs text-ink-400">{picked.size} selected</span>
          </div>

          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {completed.map(s => (
              <li key={s.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-ink-100 px-3 py-2 hover:bg-ink-50">
                  <input
                    type="checkbox"
                    checked={picked.has(s.id)}
                    onChange={() => toggle(s.id)}
                    className="h-4 w-4 rounded border-ink-300 text-cobalt-600"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink-800">{s.candidateName}</span>
                    <span className="block truncate text-xs text-ink-400">{s.candidateEmail}</span>
                  </span>
                  {s.reportSentAt && (
                    <Badge tone="neutral">sent {shortDate(s.reportSentAt)}</Badge>
                  )}
                </label>
              </li>
            ))}
          </ul>

          {resendCount > 0 && (
            <Alert tone="warn" title={`${resendCount} of these will be sent a second copy`}>
              <p className="text-sm">They have had their report already. Untick them to leave them alone.</p>
            </Alert>
          )}

          <p className="text-xs text-ink-400">
            Each candidate gets their own report as a PDF attachment, with replies going to your address.
          </p>

          {result && (
            <Alert tone={result.failed ? 'warn' : 'success'} title={result.summary}>
              {result.failed > 0 && (
                <div className="mt-2 space-y-1">
                  {result.results.filter(r => r.status !== 'sent').map(r => (
                    <p key={r.sessionId} className="text-sm">{r.email} - {r.reason || 'not sent'}</p>
                  ))}
                </div>
              )}
            </Alert>
          )}
        </div>
      )}
    </Modal>
  );
}
