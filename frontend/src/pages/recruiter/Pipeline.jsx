import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  recruiterAPI, interviewAPI, offerAPI, candidateOfferAPI, errorMessage,
} from '../../api.js';
import { useAccountStatus } from '../../lib/accountStatus.js';
import { useToast } from '../../lib/toast.jsx';
import { usePlanFeatures } from '../../lib/planFeatures.js';
import AppShell, { PageBack } from '../../components/recruiter/AppShell.jsx';
import {
  LoadingScreen, EmptyState, Select, Input, Badge, ListIcon, MailIcon, ClockIcon, ArrowRightIcon, Pagination,
} from '../../components/ui/index.jsx';
import { useLocalPage } from '../../lib/useLocalPage.js';
import AnswerKey from '../../components/recruiter/AnswerKey.jsx';
import SendReports from '../../components/recruiter/SendReports.jsx';
import OfferLogoNote from '../../components/recruiter/OfferLogoNote.jsx';
import NextRoundModal from '../../components/recruiter/NextRoundModal.jsx';
import { compareCandidates } from '../../lib/ranking.js';

// Rendered inside AppShell like every other recruiter screen. The kanban is
// wide, so the shell is given `wide` - the sidebar stays, the content is not
// squeezed into the 6xl column the narrower pages use.

function pct(score, total) { return total > 0 ? Math.round((score / total) * 100) : 0; }

/** The score to lead with: weighted when the recruiter set weightages. */
function headline(session) {
  const h = session?.score?.headlinePct;
  return typeof h === 'number' ? Math.round(h) : pct(session.totalScore, session.totalPossible);
}

const TYPE_LABEL = { mcq: 'MCQ', code: 'Code', case: 'Case study', written: 'Essay' };
const fmt = (n) => { const v = Math.round((Number(n) || 0) * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };

function PercentBar({ value }) {
  const p = Math.max(0, Math.min(100, Math.round(value)));
  const color = p >= 80 ? 'bg-green-500' : p >= 60 ? 'bg-yellow-400' : 'bg-red-400';
  return (
    <div className="flex-1 h-1.5 bg-ink-100 rounded-full overflow-hidden">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${p}%` }} />
    </div>
  );
}

/** One skill per row: how it was tested, the score, its weightage and what it adds. */
function CompetencyTable({ score }) {
  if (!score?.topics?.length) return null;
  return (
    <div className="rounded-lg border border-ink-200 overflow-hidden">
      <table className="w-full text-xs">
        <thead className="bg-ink-50 text-ink-500">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Skill</th>
            <th className="px-3 py-2 text-left font-medium">Test</th>
            <th className="px-3 py-2 text-right font-medium">Score</th>
            {score.weighted && <th className="px-3 py-2 text-right font-medium">Weightage</th>}
            {score.weighted && <th className="px-3 py-2 text-right font-medium">Weighted</th>}
          </tr>
        </thead>
        <tbody>
          {score.topics.map(t => (
            <tr key={t.index} className="border-t border-ink-100">
              <td className="px-3 py-2 font-medium text-ink-900">{t.name}</td>
              <td className="px-3 py-2 text-ink-500">{TYPE_LABEL[t.type] || t.type}</td>
              <td className="px-3 py-2 text-right">
                {!t.submitted ? <span className="text-ink-400">Not attempted</span>
                  : t.gradingPending ? <span className="text-amber-600">Marking…</span>
                  : <span className="font-semibold text-ink-800">{Math.round(t.pct)}%</span>}
              </td>
              {score.weighted && <td className="px-3 py-2 text-right text-ink-600">{t.weight}%</td>}
              {score.weighted && <td className="px-3 py-2 text-right font-semibold text-ink-900">{fmt(t.contribution)}</td>}
            </tr>
          ))}
          {score.weighted && (
            <tr className="border-t border-ink-200 bg-ink-50">
              <td className="px-3 py-2 font-semibold text-ink-900" colSpan={3}>Weighted score</td>
              <td className="px-3 py-2 text-right text-ink-600">100%</td>
              <td className="px-3 py-2 text-right font-bold text-ink-900">{fmt(score.weightedPct)} / 100</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** A photo attached to a case-study answer, fetched with the recruiter's token. */
function AnswerPhoto({ assessmentId, sessionId, imageId }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let made = null;
    recruiterAPI.answerImageUrl(assessmentId, sessionId, imageId)
      .then((u) => { made = u; if (alive) setUrl(u); })
      .catch(() => alive && setFailed(true));
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [assessmentId, sessionId, imageId]);
  if (failed) return <div className="flex h-28 w-36 items-center justify-center rounded border border-ink-200 text-[11px] text-ink-400">Photo unavailable</div>;
  if (!url) return <div className="h-28 w-36 animate-pulse rounded border border-ink-200 bg-ink-50" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" title="Open full size">
      <img src={url} alt="Attached by the candidate" className="h-28 w-36 rounded border border-ink-200 object-cover" />
    </a>
  );
}

/** One written answer or case study: what they wrote, their photos, the AI's marks. */
function OpenAnswer({ a, n, isCase, assessmentId, sessionId, topicIndex, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [mark, setMark] = useState(a.score ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  async function saveMark() {
    setSaving(true);
    setErr('');
    try {
      await recruiterAPI.setAnswerMark(assessmentId, sessionId, topicIndex, n, Number(mark));
      setEditing(false);
      onChanged?.();
    } catch (e) {
      setErr(errorMessage(e, 'Could not save the mark.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-lg border border-ink-200 p-3">
      <div className="mb-2 flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-ink-900">
          {isCase ? `Case ${n + 1}: ${a.title}` : `${n + 1}. ${a.question}`}
        </p>
        <span className="flex-shrink-0 text-xs font-semibold text-ink-700">
          {a.score === null || a.score === undefined ? '-' : `${fmt(a.score)}/10`}
          {a.manual && <span className="ml-1 font-normal text-cobalt-600">(your mark)</span>}
        </span>
      </div>
      <p className="whitespace-pre-wrap rounded bg-ink-50 p-2.5 text-xs leading-relaxed text-ink-700">
        {a.answer || <span className="italic text-ink-400">No written answer.</span>}
      </p>
      {a.imageIds?.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {a.imageIds.map(id => <AnswerPhoto key={id} assessmentId={assessmentId} sessionId={sessionId} imageId={id} />)}
        </div>
      )}
      {a.criteria?.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-ink-600">
          {a.criteria.map((c, i) => (
            <li key={i}><span className="font-medium text-ink-800">{c.criterion}</span>: {fmt(c.score)}/10{c.comment ? ` - ${c.comment}` : ''}</li>
          ))}
        </ul>
      )}
      {a.feedback && <p className="mt-2 text-xs text-ink-500"><span className="font-medium text-ink-600">AI feedback:</span> {a.feedback}</p>}
      {a.manual && typeof a.aiScore === 'number' && <p className="mt-1 text-[11px] text-ink-400">AI had given {fmt(a.aiScore)}/10.</p>}
      <div className="mt-2">
        {editing ? (
          <div className="flex flex-wrap items-center gap-2">
            <input type="number" min="0" max="10" step="0.5" value={mark} onChange={e => setMark(e.target.value)}
              className="input w-20 py-1 text-xs" aria-label="Mark out of 10" />
            <span className="text-xs text-ink-500">/ 10</span>
            <button type="button" onClick={saveMark} disabled={saving || mark === '' || Number(mark) < 0 || Number(mark) > 10}
              className="btn-primary btn-sm">{saving ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => setEditing(false)} className="text-xs text-ink-500">Cancel</button>
            {err && <span className="text-xs text-red-600">{err}</span>}
          </div>
        ) : (
          <button type="button" onClick={() => { setMark(a.score ?? ''); setEditing(true); }} className="text-xs font-medium text-cobalt-600 hover:underline">
            Change mark
          </button>
        )}
      </div>
    </div>
  );
}

function OpenTopicReview({ t, assessmentId, sessionId, onChanged }) {
  const [busy, setBusy] = useState(false);
  const status = t.grading?.status;
  async function regrade() {
    setBusy(true);
    try {
      await recruiterAPI.regradeTopic(assessmentId, sessionId, t.topicIndex);
      onChanged?.();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h4 className="font-semibold text-ink-900 text-sm">
          {t.topicName} <span className={`text-xs ${t.type === 'case' ? 'text-emerald-600' : 'text-amber-600'}`}>· {TYPE_LABEL[t.type]}</span>
        </h4>
        <span className="flex items-center gap-2 text-xs text-ink-500">
          {status === 'done' ? `${fmt(t.score)}/${t.total} marks` : status === 'failed' ? <span className="text-red-600">Marking failed</span> : <span className="text-amber-600">AI is marking…</span>}
          <button type="button" onClick={regrade} disabled={busy || status === 'pending'} className="rounded border border-ink-200 px-2 py-0.5 text-[11px] font-medium text-ink-600 hover:bg-ink-50 disabled:opacity-50">
            {busy ? '…' : 'Re-grade'}
          </button>
        </span>
      </div>
      <div className="space-y-2">
        {(t.answers || []).map((a, n) => (
          <OpenAnswer key={n} a={a} n={n} isCase={t.type === 'case'} assessmentId={assessmentId} sessionId={sessionId} topicIndex={t.topicIndex} onChanged={onChanged} />
        ))}
      </div>
    </div>
  );
}

function grade(p) {
  if (p >= 90) return { label: 'Excellent', color: 'text-green-700' };
  if (p >= 80) return { label: 'Very Good', color: 'text-green-600' };
  if (p >= 70) return { label: 'Good', color: 'text-cobalt-600' };
  if (p >= 60) return { label: 'Average', color: 'text-yellow-600' };
  return { label: 'Needs Work', color: 'text-red-600' };
}

function ScoreBar({ score, total }) {
  const p = pct(score, total);
  const color = p >= 80 ? 'bg-green-500' : p >= 60 ? 'bg-yellow-400' : 'bg-red-400';
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-ink-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${p}%` }} />
      </div>
      <span className="text-xs font-semibold text-ink-600 w-10 text-right">{score}/{total}</span>
    </div>
  );
}

const EVENT_LABELS = {
  'tab-hidden': 'Tab switch / minimise',
  'window-blur': 'Left the window',
  'fullscreen-exit': 'Exited full screen',
  copy: 'Copied text',
  paste: 'Pasted text',
  'right-click': 'Right-click',
  'no-face': 'No face detected',
  'multiple-faces': 'Multiple people',
  'camera-dark': 'Camera dark / covered',
  'head-deviation': 'Looked away from camera',
  'camera-denied': 'Camera blocked',
  'camera-lost': 'Camera stopped mid-test',
  // Sound: levels only, never a recording.
  'voice-detected': 'Speaking / voices detected',
  'mic-off': 'Microphone muted or off',
  'time-overrun': 'Submitted after time limit',
  'tab-blur': 'Tab switch / blur', // legacy
};

function proctorSummary(proctoring) {
  const events = proctoring?.events || [];
  // The pipeline list sends counts by type; a full attempt sends the events.
  let counts = proctoring?.eventCounts;
  if (!counts) {
    counts = {};
    for (const e of events) counts[e.type] = (counts[e.type] || 0) + 1;
  }
  const rows = Object.entries(counts)
    .map(([type, count]) => ({ type, label: EVENT_LABELS[type] || type, count }))
    .sort((a, b) => b.count - a.count);
  return {
    rows,
    total: proctoring?.tabSwitches ?? events.length,
    snaps: proctoring?.snapshots || [],
    snapCount: proctoring?.snapshotCount ?? (proctoring?.snapshots || []).length,
  };
}

/**
 * The pipeline list leaves out each attempt's answers and proctoring
 * evidence; this loads them for the one candidate being looked at. Returns
 * null until they arrive.
 */
function useFullSession(assessmentId, session) {
  const [full, setFull] = useState(session.topicResults ? session : null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (session.topicResults) { setFull(session); return undefined; }
    let live = true;
    setFailed(false);
    recruiterAPI.getSessionDetail(assessmentId, session.id)
      .then((detail) => { if (live) setFull(detail); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [assessmentId, session]);
  return { full, failed };
}

function IntegrityBadge({ proctoring }) {
  if (!proctoring) return null;
  const { rows, total, snapCount } = proctorSummary(proctoring);
  if (total === 0 && snapCount === 0) return null;
  const tip = [
    ...rows.map(r => `${r.label}: ${r.count}`),
    `${snapCount} snapshot(s)`,
  ].join('\n');
  return (
    <span
      title={tip}
      className={`text-[10px] px-1.5 py-0.5 rounded-full ${total > 0 ? 'bg-amber-100 text-amber-700' : 'bg-ink-100 text-ink-500'}`}
    >
      {total > 0 ? `⚠ ${total} flag${total !== 1 ? 's' : ''}` : `📷 ${snapCount}`}
    </span>
  );
}

function ProctoringModal({ session, assessmentId, onClose }) {
  const { full } = useFullSession(assessmentId, session);
  const { rows, total, snapCount } = proctorSummary(session.proctoring);
  const snaps = full ? proctorSummary(full.proctoring).snaps : [];
  return (
    <Modal title={`Proctoring - ${session.candidateName}`} onClose={onClose}>
      {total === 0 && snapCount === 0 ? (
        <p className="text-sm text-ink-500">No integrity flags were recorded for this candidate.</p>
      ) : (
        <div className="space-y-4">
          <div>
            <p className="text-sm font-semibold text-ink-900 mb-2">
              {total} integrity flag{total !== 1 ? 's' : ''}
            </p>
            {rows.length > 0 ? (
              <div className="space-y-1.5">
                {rows.map(r => (
                  <div key={r.type} className="flex items-center justify-between text-sm">
                    <span className="text-ink-600">{r.label}</span>
                    <span className="font-medium text-amber-700 bg-amber-50 rounded-full px-2 py-0.5 text-xs">
                      {r.count}×
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-ink-500">No categorised events.</p>
            )}
          </div>

          {snapCount > 0 && (
            <div>
              <p className="text-sm font-semibold text-ink-900 mb-2">Webcam snapshots ({snapCount})</p>
              <div className="grid grid-cols-3 gap-2 max-h-72 overflow-y-auto">
                {snaps.map((s, i) => (
                  <a key={i} href={s.image} target="_blank" rel="noreferrer" title={s.at ? new Date(s.at).toLocaleString() : ''}>
                    <img src={s.image} alt={`snapshot ${i + 1}`} className="w-full h-20 object-cover rounded-md border border-ink-200" />
                  </a>
                ))}
              </div>
              <p className="text-xs text-ink-400 mt-1">Click a snapshot to open it full size.</p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl max-w-md w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-ink-100">
          <h3 className="font-semibold text-ink-900">{title}</h3>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-600 text-xl leading-none">×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

function InterviewModal({ session, assessmentId, position, onClose }) {
  const [when, setWhen] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  async function submit() {
    setLoading(true); setError('');
    try {
      const res = await interviewAPI.create({
        candidateName: session.candidateName,
        candidateEmail: session.candidateEmail,
        assessmentId,
        scheduledAt: when ? new Date(when).toISOString() : null,
        notes,
      });
      setResult(res);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create interview');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal title={`Interview - ${session.candidateName}`} onClose={onClose}>
      {result ? (
        <div className="space-y-3">
          <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
            ✓ Interview room created{when ? ' and invite emailed' : ''}.
          </div>
          <div>
            <p className="text-xs font-medium text-ink-500 mb-1">Interviewer link</p>
            <div className="flex gap-2">
              <input readOnly value={result.interviewerLink} className="input text-xs flex-1" />
              <button onClick={() => navigator.clipboard.writeText(result.interviewerLink)} className="btn-secondary text-xs py-1 px-2">Copy</button>
            </div>
          </div>
          <div>
            <p className="text-xs font-medium text-ink-500 mb-1">Candidate link</p>
            <div className="flex gap-2">
              <input readOnly value={result.candidateLink} className="input text-xs flex-1" />
              <button onClick={() => navigator.clipboard.writeText(result.candidateLink)} className="btn-secondary text-xs py-1 px-2">Copy</button>
            </div>
          </div>
          <button onClick={onClose} className="btn-primary w-full text-sm mt-2">Done</button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-600">Schedule a live technical interview with {session.candidateName} for the {position} role.</p>
          <div>
            <label className="label">Date & time (optional - emails invite if set)</label>
            <input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} className="input" />
          </div>
          <div>
            <label className="label">Notes (optional)</label>
            <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} className="input" placeholder="Focus areas, panel, etc." />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button onClick={submit} disabled={loading} className="btn-primary w-full text-sm">
            {loading ? 'Creating...' : 'Create Interview & Invite'}
          </button>
        </div>
      )}
    </Modal>
  );
}

function OfferModal({ session, assessmentId, position, onClose }) {
  const [form, setForm] = useState({
    salary: '', startDate: '', location: '', employmentType: 'Full-time',
    companyName: '', customMessage: '',
  });
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // The recruiter's own copy of the letter. Goes through the api client rather
  // than a plain <a href>, so the request is authenticated the same way every
  // other download on this page is.
  async function downloadOffer() {
    const offerId = result?.offerId || result?.offer?.id || result?.id;
    if (!offerId) {
      setError('That offer has no id to download yet. Reload the pipeline and try from Offers.');
      return;
    }
    setDownloading(true);
    try {
      await candidateOfferAPI.download(offerId, session.candidateName);
    } catch (err) {
      setError(errorMessage(err, 'That offer letter could not be generated.'));
    } finally {
      setDownloading(false);
    }
  }

  async function submit() {
    setLoading(true); setError('');
    try {
      const res = await offerAPI.create({
        candidateName: session.candidateName,
        candidateEmail: session.candidateEmail,
        position,
        assessmentId,
        ...form,
      });
      setResult(res);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create offer');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal title={`Offer - ${session.candidateName}`} onClose={onClose}>
      {result ? (
        <div className="space-y-3">
          <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
            🎉 Offer created{result.emailSent ? ' and emailed to the candidate' : ' (email not configured - share link manually)'}.
          </div>
          {/* The recruiter's own copy. Reading and keeping the letter needs no
              access to the page the candidate signs on. */}
          <div>
            <p className="text-xs font-medium text-ink-500 mb-1">Your copy of the offer letter</p>
            <button
              onClick={downloadOffer}
              disabled={downloading}
              className="btn-secondary w-full text-sm disabled:opacity-60"
            >
              {downloading ? 'Preparing…' : 'Download offer letter (PDF)'}
            </button>
            <p className="mt-1.5 text-xs text-ink-400">
              The same document the candidate received. It shows their signature once they sign.
            </p>
          </div>

          {/* Only when the email did not go out. Otherwise the candidate has
              the link and the recruiter has no reason to hold it. */}
          {result.emailSent === false && (
            <div>
              <p className="text-xs font-medium text-ink-500 mb-1">
                Send this to {session.candidateName}
              </p>
              <div className="flex gap-2">
                <input readOnly value={result.offerLink} className="input text-xs flex-1" />
                <button
                  onClick={() => navigator.clipboard.writeText(result.offerLink)}
                  className="btn-secondary text-xs py-1 px-2"
                >
                  Copy
                </button>
              </div>
              <p className="mt-1.5 text-xs text-ink-400">
                The email could not be sent, so pass this on yourself. It is the candidate&rsquo;s
                signing link - only they can sign the offer.
              </p>
            </div>
          )}

          {result.emailSent !== false && (
            <p className="text-xs text-ink-400">
              The signing link went to {session.candidateEmail} and is not shown here - only the
              candidate can sign the offer.
            </p>
          )}

          <button onClick={onClose} className="btn-primary w-full text-sm mt-2">Done</button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-600">Send a signable offer letter to {session.candidateName} for the {position} role.</p>
          <OfferLogoNote newTab />
          <div>
            <label className="label">Company name</label>
            <input value={form.companyName} onChange={e => set('companyName', e.target.value)} className="input" placeholder="Your company" />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label className="label">Salary / comp</label>
              <input value={form.salary} onChange={e => set('salary', e.target.value)} className="input" placeholder="$120,000/yr" />
            </div>
            <div>
              <label className="label">Employment type</label>
              <select value={form.employmentType} onChange={e => set('employmentType', e.target.value)} className="input">
                <option>Full-time</option><option>Part-time</option><option>Contract</option><option>Internship</option>
              </select>
            </div>
            <div>
              <label className="label">Start date</label>
              <input value={form.startDate} onChange={e => set('startDate', e.target.value)} className="input" placeholder="Aug 1, 2026" />
            </div>
            <div>
              <label className="label">Location</label>
              <input value={form.location} onChange={e => set('location', e.target.value)} className="input" placeholder="Remote / NYC" />
            </div>
          </div>
          <div>
            <label className="label">Message (optional)</label>
            <textarea value={form.customMessage} onChange={e => set('customMessage', e.target.value)} rows={2} className="input" placeholder="We're thrilled to offer you..." />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button onClick={submit} disabled={loading} className="btn-primary w-full text-sm">
            {loading ? 'Sending...' : 'Create & Send Offer'}
          </button>
        </div>
      )}
    </Modal>
  );
}

function Stat({ label, value, sub, color }) {
  return (
    <div className="rounded-lg border border-ink-200 bg-ink-50 p-3">
      <p className="text-[11px] text-ink-500">{label}</p>
      <p className={`text-lg font-bold ${color || 'text-ink-900'}`}>{value}</p>
      {sub && <p className="text-[11px] text-ink-400">{sub}</p>}
    </div>
  );
}

// One MCQ question with the candidate's answer vs. the correct answer + why.
function QuestionReview({ r, index }) {
  const opts = r.options || [];
  const answered = Number.isInteger(r.selectedAnswer) && r.selectedAnswer >= 0;
  return (
    <div className="rounded-lg border border-ink-200 p-3">
      <div className="flex items-start gap-2 mb-2">
        <span className={`mt-0.5 flex-shrink-0 w-5 h-5 rounded-full text-white text-[11px] flex items-center justify-center ${r.isCorrect ? 'bg-green-500' : 'bg-red-500'}`}>
          {r.isCorrect ? '✓' : '✗'}
        </span>
        <p className="text-sm font-medium text-ink-900">{index}. {r.question}</p>
      </div>
      <div className="space-y-1.5 ml-7">
        {opts.map((opt, oi) => {
          const isCorrect = oi === r.correctAnswer;
          const isSelected = oi === r.selectedAnswer;
          const cls = isCorrect
            ? 'bg-green-50 border-green-300 text-green-800'
            : isSelected
              ? 'bg-red-50 border-red-300 text-red-800'
              : 'bg-white border-ink-200 text-ink-600';
          return (
            <div key={oi} className={`flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded border ${cls}`}>
              <span>{opt}</span>
              <span className="flex gap-1 flex-shrink-0">
                {isSelected && <span className="px-1.5 py-0.5 rounded-full border border-current text-[10px]">Their answer</span>}
                {isCorrect && <span className="px-1.5 py-0.5 rounded-full border border-current text-[10px]">Correct</span>}
              </span>
            </div>
          );
        })}
        {!answered && <p className="text-xs text-red-600">No answer submitted (timed out or skipped).</p>}
        {r.explanation && <p className="text-xs text-ink-500 mt-1"><span className="font-medium text-ink-600">Why:</span> {r.explanation}</p>}
      </div>
    </div>
  );
}

// Full, in-depth breakdown of one candidate's attempt.
function CandidateAnalysisModal({ session: listed, position, assessmentId, onChanged, onClose }) {
  const { full, failed } = useFullSession(assessmentId, listed);
  const session = full || listed;
  const p = headline(session);
  const g = grade(p);
  const weighted = !!session.score?.weighted;
  const topics = session.topicResults || [];
  const mcqTopics = topics.filter(t => (t.type || 'mcq') === 'mcq');
  const codeTopics = topics.filter(t => t.type === 'code');
  const openTopics = topics.filter(t => t.type === 'case' || t.type === 'written');
  let totalQ = 0, correctQ = 0;
  for (const t of mcqTopics) for (const r of (t.results || [])) { totalQ++; if (r.isCorrect) correctQ++; }
  const mins = session.startedAt && session.completedAt
    ? Math.max(1, Math.round((new Date(session.completedAt) - new Date(session.startedAt)) / 60000))
    : null;
  const { rows: proctorRows, total: proctorTotal } = proctorSummary(session.proctoring);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl max-w-3xl w-full my-6" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-ink-100 sticky top-0 bg-white rounded-t-xl z-10">
          <div>
            <h3 className="font-semibold text-ink-900">{session.candidateName}</h3>
            <p className="text-xs text-ink-500">{session.candidateEmail} · {position}</p>
          </div>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-600 text-xl leading-none">×</button>
        </div>

        <div className="p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Stat
              label={weighted ? 'Weighted score' : 'Overall score'}
              value={`${p}%`}
              sub={weighted
                ? `Overall (unweighted) ${Math.round(session.score.overallPct)}%`
                : `${fmt(session.totalScore)}/${session.totalPossible} pts`}
              color={g.color}
            />
            <Stat label="Result" value={g.label} color={g.color} />
            <Stat label="MCQ accuracy" value={totalQ ? `${Math.round(correctQ / totalQ * 100)}%` : '-'} sub={`${correctQ}/${totalQ} correct`} />
            <Stat label="Time taken" value={mins ? `${mins} min` : '-'} sub={session.completedAt ? new Date(session.completedAt).toLocaleDateString() : ''} />
          </div>

          {session.score?.gradingPending && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              The AI is still marking some written answers - the score updates on its own when it finishes.
            </p>
          )}

          <CompetencyTable score={session.score} />

          {!full && (
            <p className="text-xs text-ink-400">{failed ? 'The answers could not be loaded. Close and open this again.' : 'Loading answers…'}</p>
          )}

          <div className="rounded-lg border border-ink-200 p-3">
            <p className="text-sm font-semibold text-ink-900 mb-1.5">Integrity</p>
            {proctorTotal === 0 ? (
              <p className="text-xs text-ink-500">No integrity flags recorded.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {proctorRows.map(r => (
                  <span key={r.type} className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">{r.label}: {r.count}</span>
                ))}
              </div>
            )}
          </div>

          {mcqTopics.map((t, ti) => (
            <div key={ti}>
              <div className="flex items-center justify-between mb-2">
                <h4 className="font-semibold text-ink-900 text-sm">{t.topicName}</h4>
                <span className="text-xs text-ink-500">{t.score}/{t.total} correct</span>
              </div>
              <div className="space-y-2">
                {(t.results || []).map((r, ri) => <QuestionReview key={ri} r={r} index={ri + 1} />)}
                {(!t.results || t.results.length === 0) && <p className="text-xs text-ink-400">No per-question detail stored for this topic.</p>}
              </div>
            </div>
          ))}

          {openTopics.map(t => (
            <OpenTopicReview key={`o${t.topicIndex}`} t={t} assessmentId={assessmentId} sessionId={session.id} onChanged={onChanged} />
          ))}

          {codeTopics.map((t, ti) => (
            <div key={`c${ti}`}>
              <div className="flex items-center justify-between mb-2">
                <h4 className="font-semibold text-ink-900 text-sm">{t.topicName} <span className="text-purple-600 text-xs">· code</span></h4>
                <span className="text-xs text-ink-500">{t.score}/{t.total} tests{typeof t.aiScore === 'number' ? ` · AI ${t.aiScore}%` : ''}</span>
              </div>
              <div className="space-y-2">
                {(t.challengeResults || []).map((c, ci) => (
                  <div key={ci} className="rounded-lg border border-ink-200 p-3 text-xs flex items-center justify-between">
                    <span className="font-medium text-ink-800">{c.title}</span>
                    <span className="text-ink-500">{c.passedTests}/{c.totalTests} tests{c.aiScore ? ` · AI ${c.aiScore.overall ?? c.aiScore}%` : ''}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function CandidateCard({ session, assessmentId, position, onChanged, selected = false, onToggleSelect, nextRoundNo }) {
  // Reviewing a candidate is entirely reads - scores, topics, the analysis,
  // the PDF, the proctoring evidence. Only the two shortlist actions below
  // write anything, so only those two stop.
  const { readOnly } = useAccountStatus();
  const { has } = usePlanFeatures();
  const canEmailReports = has('bulk-report');
  const [emailing, setEmailing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showInterview, setShowInterview] = useState(false);
  const [showOffer, setShowOffer] = useState(false);
  const [showProctor, setShowProctor] = useState(false);
  const toast = useToast();
  const proctorTotal = session.proctoring?.tabSwitches ?? (session.proctoring?.events?.length || 0);
  const proctorSnaps = session.proctoring?.snapshotCount ?? (session.proctoring?.snapshots?.length || 0);
  const p = headline(session);
  const g = grade(p);

  async function downloadReport() {
    setDownloading(true);
    try {
      await recruiterAPI.downloadReport(assessmentId, session.id, session.candidateName);
    } catch (err) {
      toast.error(errorMessage(err, 'That report could not be generated.'));
    } finally {
      setDownloading(false);
    }
  }

  /** Emails this one candidate their report. The bulk panel does the rest. */
  async function emailReport() {
    setEmailing(true);
    try {
      const res = await recruiterAPI.sendReports(assessmentId, {
        sessionIds: [session.id],
        // Already sent once, and the recruiter pressed it again anyway.
        resend: !!session.reportSentAt,
      });
      // The server queues the email and answers 202 { jobId, queued } - there
      // is no `sent` flag, so checking for one reported every success as a
      // failure even though the candidate got the mail.
      if (res.queued || res.jobId) {
        toast.success(`Report is on its way to ${session.candidateEmail}.`);
        onChanged?.();
      } else {
        toast.error(res.error || 'That report could not be emailed.');
      }
    } catch (err) {
      toast.error(errorMessage(err, 'That report could not be emailed.'));
    } finally {
      setEmailing(false);
    }
  }

  return (
    <div className="bg-white border border-ink-200 rounded-xl shadow-sm overflow-hidden">
      <div className="p-4">
        <div className="flex items-start justify-between mb-3">
          <div className="flex min-w-0 items-start gap-2.5">
            {onToggleSelect && (
              <input
                type="checkbox"
                checked={selected}
                onChange={onToggleSelect}
                aria-label={`Select ${session.candidateName}`}
                className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-ink-300 text-cobalt-600"
              />
            )}
            <div className="min-w-0">
              <button type="button" onClick={() => setShowAnalysis(true)} className="text-left group" title="View full analysis">
                <p className="font-semibold text-ink-900 text-sm group-hover:text-cobalt-600 transition-colors">{session.candidateName}</p>
                <p className="text-xs text-ink-500">{session.candidateEmail}</p>
              </button>
              {(session.decision || session.advancedTo) && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {session.decision === 'shortlisted' && <Badge tone="green">Shortlisted</Badge>}
                  {session.decision === 'rejected' && <Badge tone="neutral">Rejected</Badge>}
                  {session.advancedTo && (
                    <Link to={`/recruiter/assessments/${session.advancedTo.assessmentId}/pipeline`}>
                      <Badge tone="blue">Sent to Round {nextRoundNo || 2}</Badge>
                    </Link>
                  )}
                </div>
              )}
            </div>
          </div>
          {session.status === 'completed' && (
            <div className="flex items-center gap-1.5">
              <IntegrityBadge proctoring={session.proctoring} />
              <span className={`text-xs font-bold ${g.color}`}>{p}%</span>
            </div>
          )}
        </div>

        {session.status === 'completed' && (
          <>
            <div className="mb-3">
              <span className={`text-xs font-medium ${g.color}`}>
                {g.label}
                {session.score?.weighted && <span className="ml-1 font-normal text-ink-400">· weighted</span>}
                {session.score?.gradingPending && <span className="ml-1 font-normal text-amber-600">· AI marking…</span>}
              </span>
              <div className="mt-1">
                {session.score
                  ? <div className="flex items-center gap-2"><PercentBar value={p} /><span className="text-xs font-semibold text-ink-600 w-10 text-right">{p}%</span></div>
                  : <ScoreBar score={session.totalScore} total={session.totalPossible} />}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setShowAnalysis(true)}
                className="text-xs font-semibold text-cobalt-600 hover:underline"
              >
                Full analysis →
              </button>
              <span className="text-ink-300">·</span>
              <button
                onClick={() => setExpanded(e => !e)}
                className="text-xs text-cobalt-600 hover:underline"
              >
                {expanded ? 'Hide details' : 'View topics'}
              </button>
              <span className="text-ink-300">·</span>
              <button
                onClick={downloadReport}
                disabled={downloading}
                className="text-xs text-ink-500 hover:text-ink-700 disabled:opacity-50"
              >
                {downloading ? 'Generating...' : 'PDF report'}
              </button>
              {canEmailReports && (
                <>
                  <span className="text-ink-300">·</span>
                  <button
                    onClick={emailReport}
                    disabled={emailing || readOnly}
                    title={
                      session.reportSentAt
                        ? `Already emailed ${new Date(session.reportSentAt).toLocaleDateString()} - sends another copy`
                        : `Email this report to ${session.candidateEmail}`
                    }
                    className="text-xs text-ink-500 hover:text-ink-700 disabled:opacity-50"
                  >
                    {emailing
                      ? 'Sending...'
                      : session.reportSentAt ? 'Email again' : 'Email report'}
                  </button>
                </>
              )}
              {(proctorTotal > 0 || proctorSnaps > 0) && (
                <>
                  <span className="text-ink-300">·</span>
                  <button
                    onClick={() => setShowProctor(true)}
                    className={`text-xs hover:underline ${proctorTotal > 0 ? 'text-amber-700' : 'text-ink-500'}`}
                  >
                    Proctoring{proctorTotal > 0 ? ` (${proctorTotal})` : ''}
                  </button>
                </>
              )}
            </div>

            {expanded && (
              <div className="mt-3 pt-3 border-t border-ink-100 space-y-2">
                {(session.score?.topics || []).filter(t => t.submitted).map(t => (
                  <div key={t.index}>
                    <div className="flex justify-between text-xs text-ink-600 mb-0.5">
                      <span>{t.name} <span className="text-ink-400">· {TYPE_LABEL[t.type]}{t.weight !== null ? ` · ${t.weight}%` : ''}</span></span>
                      <span>{t.gradingPending ? 'Marking…' : `${Math.round(t.pct)}%`}</span>
                    </div>
                    <PercentBar value={t.pct} />
                  </div>
                ))}
              </div>
            )}

            {/* Shortlist actions - the only writes on this card. */}
            <div className="mt-3 pt-3 border-t border-ink-100 flex gap-2">
              <button
                onClick={() => setShowInterview(true)}
                disabled={readOnly}
                title={readOnly ? 'Scheduling interviews is paused while this account is deactivated' : undefined}
                className="flex-1 text-xs font-medium bg-cobalt-50 text-cobalt-700 hover:bg-cobalt-100 rounded-lg py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-cobalt-50"
              >
                🗓 Interview
              </button>
              <button
                onClick={() => setShowOffer(true)}
                disabled={readOnly}
                title={readOnly ? 'Sending offers is paused while this account is deactivated' : undefined}
                className="flex-1 text-xs font-medium bg-green-50 text-green-700 hover:bg-green-100 rounded-lg py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-green-50"
              >
                📄 Offer
              </button>
            </div>
            {readOnly && (
              <p className="mt-2 text-2xs text-ink-400">
                Reviewing stays open. Interviews and offers resume once the account is reactivated.
              </p>
            )}

            {showInterview && !readOnly && (
              <InterviewModal session={session} assessmentId={assessmentId} position={position} onClose={() => setShowInterview(false)} />
            )}
            {showOffer && !readOnly && (
              <OfferModal session={session} assessmentId={assessmentId} position={position} onClose={() => setShowOffer(false)} />
            )}
            {showProctor && (
              <ProctoringModal session={session} assessmentId={assessmentId} onClose={() => setShowProctor(false)} />
            )}
            {showAnalysis && (
              <CandidateAnalysisModal
                session={session}
                position={position}
                assessmentId={assessmentId}
                onChanged={onChanged}
                onClose={() => setShowAnalysis(false)}
              />
            )}
          </>
        )}

        {session.status === 'in-progress' && (
          <div className="mt-2">
            <span className="text-xs text-yellow-600 font-medium">In progress</span>
            <p className="text-xs text-ink-400 mt-0.5">
              {session.topicsSubmitted ?? (session.topicResults || []).length} topic{(session.topicsSubmitted ?? (session.topicResults || []).length) !== 1 ? 's' : ''} submitted
            </p>
          </div>
        )}

        {session.completedAt && (
          <p className="text-xs text-ink-400 mt-2">
            Completed {new Date(session.completedAt).toLocaleDateString()}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * A column's cards a page at a time. The whole list stays loaded - "Top N",
 * "Score ≥" and "Select all" work across every candidate, not just this page.
 */
function PagedCards({ list, resetKey, render }) {
  const { items, start, pager } = useLocalPage(list, resetKey);
  return (
    <>
      {items.map((item, i) => render(item, start + i))}
      <Pagination {...pager} />
    </>
  );
}

function Column({ title, color, count, children }) {
  return (
    <div className="flex-1 min-w-0">
      <div className={`flex items-center gap-2 mb-3 px-1`}>
        <div className={`w-2.5 h-2.5 rounded-full ${color}`} />
        <h3 className="font-semibold text-ink-700 text-sm">{title}</h3>
        <span className="text-xs text-ink-400 bg-ink-100 px-2 py-0.5 rounded-full">{count}</span>
      </div>
      <div className="space-y-3">{children}</div>
      {count === 0 && (
        <div className="border-2 border-dashed border-ink-200 rounded-xl p-6 text-center">
          <p className="text-xs text-ink-400">No candidates</p>
        </div>
      )}
    </div>
  );
}

export default function Pipeline() {
  const { id } = useParams();
  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState('score');
  const [showKey, setShowKey] = useState(false);
  const [showSend, setShowSend] = useState(false);
  const { has } = usePlanFeatures();
  const { readOnly } = useAccountStatus();
  const toast = useToast();
  // Shortlisting: which finished attempts are ticked, which marks are shown,
  // and the quick select by rank and score (both conditions must hold).
  const [selected, setSelected] = useState(() => new Set());
  const [filter, setFilter] = useState('all');        // all | shortlisted | rejected | undecided
  const [minScore, setMinScore] = useState('');
  const [topN, setTopN] = useState('');
  const [topUnit, setTopUnit] = useState('pct');      // pct: top N% | count: top N candidates
  const [deciding, setDeciding] = useState(false);
  const [showNextRound, setShowNextRound] = useState(false);

  const reload = () => recruiterAPI.getAssessmentList(id).then(setAssessment);

  useEffect(() => {
    recruiterAPI.getAssessmentList(id)
      .then(setAssessment)
      .finally(() => setLoading(false));
  }, [id]);

  // While the AI is marking written answers, check back every few seconds so
  // the scores fill in without a manual refresh.
  const marking = (assessment?.sessions || []).some(s => s.score?.gradingPending);
  useEffect(() => {
    if (!marking) return undefined;
    const t = setInterval(() => { recruiterAPI.getAssessmentList(id).then(setAssessment).catch(() => {}); }, 6000);
    return () => clearInterval(t);
  }, [marking, id]);

  if (loading) {
    return (
      <AppShell title="Candidates">
        <LoadingScreen label="Loading candidates" />
      </AppShell>
    );
  }

  if (!assessment) {
    return (
      <AppShell title="Candidates">
        <EmptyState
          title="Assessment not found"
          description="It may have been deleted, or the link may belong to another account."
          action={<Link to="/recruiter" className="btn-primary">Back to assessments</Link>}
        />
      </AppShell>
    );
  }

  const sessions = assessment.sessions || [];
  // A set, not a search per invite: ten thousand of each is otherwise a hundred million comparisons.
  const startedEmails = new Set(sessions.map(s => s.candidateEmail?.toLowerCase()));
  const invited = (assessment.invites || []).filter(inv => !startedEmails.has(inv.candidateEmail?.toLowerCase()));
  const inProgress = sessions.filter(s => s.status === 'in-progress');
  const allCompleted = sessions.filter(s => s.status === 'completed');
  const counts = {
    all: allCompleted.length,
    shortlisted: allCompleted.filter(s => s.decision === 'shortlisted').length,
    rejected: allCompleted.filter(s => s.decision === 'rejected').length,
    undecided: allCompleted.filter(s => !s.decision).length,
  };
  let completed = filter === 'all'
    ? allCompleted
    : allCompleted.filter(s => (filter === 'undecided' ? !s.decision : s.decision === filter));

  // Ticks only count for cards on screen, so a filter change cannot act on
  // people the recruiter can no longer see.
  const visibleIds = new Set(completed.map(s => s.id));
  const picked = [...selected].filter(sid => visibleIds.has(sid));
  // Score-based picks wait for the AI's marks: a half-marked score is not a rank.
  const scored = completed.filter(s => !s.score?.gradingPending);
  const pendingCount = completed.length - scored.length;
  const waiting = allCompleted.filter(s => s.decision === 'shortlisted' && !s.advancedTo).length;
  const roundNoById = Object.fromEntries((assessment.nextRounds || []).map(r => [r.id, r.number]));

  const toggle = (sid) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(sid)) next.delete(sid); else next.add(sid);
    return next;
  });
  const allPicked = completed.length > 0 && picked.length === completed.length;

  // Top N (or N%) AND score at least X. A blank field is left out, so either
  // condition also works on its own.
  function selectMatching() {
    const top = topN === '' ? null : Number(topN);
    const min = minScore === '' ? null : Number(minScore);
    if (top === null && min === null) return;
    if (top !== null && (!Number.isFinite(top) || top <= 0)) return;
    if (min !== null && !Number.isFinite(min)) return;

    let pool = [...scored].sort(compareCandidates);
    if (top !== null) {
      // Top 10% of 101 is 10 people; never less than one when asked for any.
      const n = topUnit === 'pct'
        ? Math.max(1, Math.round((pool.length * Math.min(top, 100)) / 100))
        : Math.floor(top);
      pool = pool.slice(0, n);
    }
    if (min !== null) pool = pool.filter(s => headline(s) >= min);
    setSelected(new Set(pool.map(s => s.id)));
  }

  async function decide(decision) {
    if (!picked.length) return;
    setDeciding(true);
    try {
      await recruiterAPI.setDecisions(id, picked, decision);
      const n = picked.length;
      const who = `${n} candidate${n === 1 ? '' : 's'}`;
      toast.success(decision === 'shortlisted' ? `${who} shortlisted` : decision === 'rejected' ? `${who} rejected` : `Mark cleared for ${who}`);
      setSelected(new Set());
      await reload();
    } catch (err) {
      toast.error(errorMessage(err, 'That could not be saved.'));
    } finally {
      setDeciding(false);
    }
  }

  if (sort === 'score') {
    completed = [...completed].sort(compareCandidates);
  } else {
    completed = [...completed].sort((a, b) =>
      new Date(b.completedAt) - new Date(a.completedAt)
    );
  }

  return (
    <AppShell
      title={assessment.position}
      description="Candidates"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {has('answer-key') && (
            <button type="button" onClick={() => setShowKey(true)} className="btn-secondary btn-sm">
              <ListIcon className="mr-1.5" />
              Answer key
            </button>
          )}
          {has('bulk-report') && completed.length > 0 && (
            <button type="button" onClick={() => setShowSend(true)} className="btn-secondary btn-sm">
              <MailIcon className="mr-1.5" />
              Email reports
            </button>
          )}
          <label className="flex items-center gap-2">
            <span className="sr-only sm:not-sr-only sm:text-xs sm:text-ink-500">Sort completed by</span>
            <Select
              value={sort}
              onChange={e => setSort(e.target.value)}
              className="w-auto py-1.5 text-xs"
            >
              <option value="score">Highest score</option>
              <option value="date">Latest first</option>
            </Select>
          </label>
        </div>
      }
    >
      <PageBack to={`/recruiter/assessments/${id}`} label="Assessment details" />

      {(assessment.round || (assessment.nextRounds || []).length > 0) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
          {assessment.round && <Badge tone="blue">Round {assessment.round.number}</Badge>}
          {assessment.round?.previousAssessmentId && (
            <Link to={`/recruiter/assessments/${assessment.round.previousAssessmentId}/pipeline`} className="text-cobalt-600 hover:underline">
              ← Round {assessment.round.number - 1}: {assessment.round.previousPosition}
            </Link>
          )}
          {(assessment.nextRounds || []).map(r => (
            <Link key={r.id} to={`/recruiter/assessments/${r.id}/pipeline`} className="text-cobalt-600 hover:underline">
              Round {r.number || (assessment.round?.number || 1) + 1}: {r.position} →
            </Link>
          ))}
        </div>
      )}

      {/* The sitting, when one was scheduled. Worth saying on this screen:
          "nobody has started" reads very differently when the window has not
          opened yet. */}
      {assessment.window?.configured && (
        <div
          className={`mb-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${
            assessment.window.state === 'closed'
              ? 'border-ink-200 bg-ink-50 text-ink-600'
              : assessment.window.state === 'before'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-green-200 bg-green-50 text-green-800'
          }`}
        >
          <ClockIcon className="mt-0.5 flex-shrink-0" />
          <p>
            {assessment.window.state === 'before' && 'Opens '}
            {assessment.window.state === 'open' && 'Open now, closes '}
            {assessment.window.state === 'closed' && 'Closed '}
            <strong>
              {new Date(
                assessment.window.state === 'before'
                  ? assessment.window.opensAt
                  : assessment.window.closesAt,
              ).toLocaleString()}
            </strong>
            {assessment.window.state === 'closed' && ' - any attempt still running was submitted as it stood.'}
          </p>
        </div>
      )}

      {showKey && (
        <AnswerKey assessmentId={id} position={assessment.position} onClose={() => setShowKey(false)} />
      )}
      {showNextRound && (
        <NextRoundModal
          assessment={assessment}
          onDone={reload}
          onClose={() => setShowNextRound(false)}
        />
      )}
      {showSend && (
        <SendReports
          assessmentId={id}
          sessions={sessions}
          onSent={reload}
          onClose={() => setShowSend(false)}
        />
      )}

      {allCompleted.length > 0 && (
        <div className="mb-4 space-y-3 rounded-xl border border-ink-200 bg-white px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'all', label: 'All' },
              { id: 'shortlisted', label: 'Shortlisted' },
              { id: 'rejected', label: 'Rejected' },
              { id: 'undecided', label: 'Undecided' },
            ].map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  filter === f.id
                    ? 'border-cobalt-600 bg-cobalt-600 text-white'
                    : 'border-ink-200 text-ink-600 hover:border-cobalt-200'
                }`}
              >
                {f.label} <span className="opacity-70">{counts[f.id]}</span>
              </button>
            ))}
            {waiting > 0 && (
              <button
                type="button"
                onClick={() => setShowNextRound(true)}
                disabled={readOnly}
                className="btn-primary btn-sm ml-auto disabled:cursor-not-allowed disabled:opacity-40"
              >
                Send {waiting} to Round {(assessment.round?.number || 1) + 1} <ArrowRightIcon className="ml-1.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-600">
            <form className="flex flex-wrap items-center gap-1.5" onSubmit={e => { e.preventDefault(); selectMatching(); }}>
              <span>Top</span>
              <Input
                type="number"
                min="1"
                max={topUnit === 'pct' ? 100 : undefined}
                value={topN}
                onChange={e => setTopN(e.target.value)}
                className="w-16 py-1 text-xs"
                aria-label="How many top scorers"
              />
              <Select
                value={topUnit}
                onChange={e => setTopUnit(e.target.value)}
                className="w-auto py-1 pl-2 text-xs"
                aria-label="Top by percent or by number of candidates"
              >
                <option value="pct">%</option>
                <option value="count">candidates</option>
              </Select>
              <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-ink-500">AND</span>
              <span>Score ≥</span>
              <Input type="number" min="0" max="100" value={minScore} onChange={e => setMinScore(e.target.value)} className="w-16 py-1 text-xs" aria-label="Minimum score" />
              <span>%</span>
              <button type="submit" className="font-medium text-cobalt-600 hover:underline">Select</button>
            </form>
            <button
              type="button"
              onClick={() => setSelected(allPicked ? new Set() : new Set(completed.map(s => s.id)))}
              className="font-medium text-cobalt-600 hover:underline"
            >
              {allPicked ? 'Clear selection' : `Select all ${completed.length}`}
            </button>
            <span className="text-ink-400">{picked.length} selected</span>
          </div>

          {picked.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => decide('shortlisted')}
                disabled={deciding || readOnly}
                className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-40"
              >
                Shortlist ({picked.length})
              </button>
              <button
                type="button"
                onClick={() => decide('rejected')}
                disabled={deciding || readOnly}
                className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-ink-50 disabled:opacity-40"
              >
                Reject ({picked.length})
              </button>
              <button
                type="button"
                onClick={() => decide(null)}
                disabled={deciding || readOnly}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-500 hover:bg-ink-50 disabled:opacity-40"
              >
                Clear mark
              </button>
            </div>
          )}

          {pendingCount > 0 && (
            <p className="text-2xs text-amber-700">
              {pendingCount} still being marked by the AI {pendingCount === 1 ? 'is' : 'are'} left out of score-based selection until the marks are in.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
        <Column title="Invited" color="bg-ink-400" count={invited.length + inProgress.length}>
          {/* People part-way through first: they are the ones to watch. */}
          <PagedCards
            list={[...inProgress, ...invited]}
            render={(c, i) => (c.status === 'in-progress' ? (
              <div key={c.id} className="bg-white border border-ink-200 rounded-xl shadow-sm p-4">
                <p className="font-semibold text-ink-900 text-sm">{c.candidateName}</p>
                <p className="text-xs text-ink-500">{c.candidateEmail}</p>
                <p className="text-xs text-amber-600 mt-2 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                  In progress · started {new Date(c.startedAt).toLocaleDateString()}
                </p>
              </div>
            ) : (
              <div key={`inv-${c.candidateEmail}-${i}`} className="bg-white border border-ink-200 rounded-xl shadow-sm p-4">
                <p className="font-semibold text-ink-900 text-sm">{c.candidateName}</p>
                <p className="text-xs text-ink-500">{c.candidateEmail}</p>
                <p className="text-xs text-ink-400 mt-2">Invited {new Date(c.invitedAt).toLocaleDateString()} · awaiting start</p>
              </div>
            ))}
          />
        </Column>

        <Column title="Completed" color="bg-green-500" count={completed.length}>
          <PagedCards
            list={completed}
            resetKey={`${filter}|${sort}`}
            render={s => (
              <CandidateCard
                key={s.id}
                session={s}
                assessmentId={id}
                position={assessment.position}
                onChanged={reload}
                selected={selected.has(s.id)}
                onToggleSelect={() => toggle(s.id)}
                nextRoundNo={s.advancedTo ? roundNoById[s.advancedTo.assessmentId] : undefined}
              />
            )}
          />
        </Column>
      </div>
    </AppShell>
  );
}
