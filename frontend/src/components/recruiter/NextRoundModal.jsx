// Moving shortlisted candidates on to the next round.
//
// A next round is just another assessment that only these people are invited
// to. The recruiter either builds a fresh one (the create form opens with the
// role filled in and these candidates attached) or picks one they already
// made. Either way the invitations go through the same review, allowance and
// queued send as any other invite.

import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { recruiterAPI, errorMessage } from '../../api.js';
import { useToast } from '../../lib/toast.jsx';
import { useSendJob } from '../../lib/useSendJob.js';
import SendProgress from './SendProgress.jsx';
import { Alert, Button, Modal, Select, ArrowRightIcon, MailIcon } from '../ui/index.jsx';

const shortDate = (iso) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function NextRoundModal({ assessment, onDone, onClose }) {
  const navigate = useNavigate();
  const toast = useToast();
  const nextNo = (assessment.round?.number || 1) + 1;

  // Shortlisted, finished, and not yet sent anywhere.
  const ready = useMemo(
    () => (assessment.sessions || []).filter(
      s => s.status === 'completed' && s.decision === 'shortlisted' && !s.advancedTo,
    ),
    [assessment],
  );

  const [picked, setPicked] = useState(() => new Set(ready.map(s => s.id)));
  const [mode, setMode] = useState('new');           // new | existing
  const [others, setOthers] = useState(null);
  const [target, setTarget] = useState('');
  const [sending, setSending] = useState(false);
  const send = useSendJob(target || assessment.id);

  const chosen = ready.filter(s => picked.has(s.id));

  useEffect(() => {
    if (mode !== 'existing' || others) return undefined;
    let alive = true;
    recruiterAPI.listAssessments()
      .then(list => { if (alive) setOthers((list || []).filter(a => a.id !== assessment.id)); })
      .catch(() => { if (alive) setOthers([]); });
    return () => { alive = false; };
  }, [mode, others, assessment.id]);

  function toggle(id) {
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function createNew() {
    navigate(`/recruiter/new?nextRoundFrom=${assessment.id}`, {
      state: { sessionIds: chosen.map(s => s.id) },
    });
  }

  async function inviteToExisting() {
    if (!chosen.length || !target) return;
    setSending(true);
    send.reset();
    try {
      const res = await recruiterAPI.advanceRound(assessment.id, chosen.map(s => s.id), target);
      toast.success(res.summary || `${res.queued} invitations queued`);
      if (res.jobId) send.watch(res.jobId);
      onDone?.();
    } catch (err) {
      toast.error(errorMessage(err, 'Those candidates could not be moved on.'));
    } finally {
      setSending(false);
    }
  }

  const footer = (
    <>
      <button type="button" onClick={onClose} className="btn-ghost btn-sm">Close</button>
      {mode === 'new' ? (
        <Button size="sm" onClick={createNew} disabled={chosen.length === 0}>
          Create Round {nextNo} assessment <ArrowRightIcon className="ml-1.5" />
        </Button>
      ) : (
        <Button
          size="sm"
          onClick={inviteToExisting}
          loading={sending}
          disabled={sending || send.running || chosen.length === 0 || !target}
        >
          <MailIcon className="mr-1.5" />
          {sending ? 'Inviting…' : `Invite ${chosen.length} candidate${chosen.length === 1 ? '' : 's'}`}
        </Button>
      )}
    </>
  );

  return (
    <Modal
      title={`Send to Round ${nextNo}`}
      description={`${ready.length} shortlisted candidate${ready.length === 1 ? '' : 's'} not yet moved on`}
      onClose={onClose}
      size="lg"
      footer={footer}
    >
      <div className="space-y-4">
        {ready.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                className="text-sm text-cobalt-600 hover:underline"
                onClick={() => setPicked(
                  picked.size === ready.length ? new Set() : new Set(ready.map(s => s.id)),
                )}
              >
                {picked.size === ready.length ? 'Clear all' : 'Select everyone'}
              </button>
              <span className="text-xs text-ink-400">{chosen.length} selected</span>
            </div>
            <ul className="max-h-56 space-y-1 overflow-y-auto">
              {ready.map(s => (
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
                    {typeof s.score?.headlinePct === 'number' && (
                      <span className="text-xs font-semibold text-ink-600">{Math.round(s.score.headlinePct)}%</span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid gap-2 sm:grid-cols-2">
          {[
            { id: 'new', title: `Create a new Round ${nextNo} assessment`, body: 'Set the skills for the next round; these candidates are invited as soon as it is created.' },
            { id: 'existing', title: 'Use an existing assessment', body: 'Invite these candidates to an assessment you have already made.' },
          ].map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMode(opt.id)}
              className={`rounded-xl border p-3 text-left transition-colors ${
                mode === opt.id ? 'border-cobalt-500 bg-cobalt-50 ring-1 ring-cobalt-500' : 'border-ink-200 hover:border-cobalt-200'
              }`}
            >
              <span className="block text-sm font-semibold text-ink-900">{opt.title}</span>
              <span className="mt-0.5 block text-xs text-ink-500">{opt.body}</span>
            </button>
          ))}
        </div>

        {mode === 'existing' && (
          others === null ? (
            <p className="text-sm text-ink-400">Loading your assessments…</p>
          ) : others.length === 0 ? (
            <Alert tone="info" title="No other assessments yet">
              <p className="text-sm">Create the next round instead.</p>
            </Alert>
          ) : (
            <Select value={target} onChange={e => { setTarget(e.target.value); send.reset(); }}>
              <option value="">Choose an assessment…</option>
              {others.map(a => (
                <option key={a.id} value={a.id}>
                  {a.position}{a.round?.number ? ` · Round ${a.round.number}` : ''} · {shortDate(a.createdAt)}
                </option>
              ))}
            </Select>
          )
        )}

        <SendProgress job={send.job} error={send.error} noun="invitation" />
      </div>
    </Modal>
  );
}
