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
  LoadingScreen, EmptyState, Select, ListIcon, MailIcon, ClockIcon,
} from '../../components/ui/index.jsx';
import AnswerKey from '../../components/recruiter/AnswerKey.jsx';
import SendReports from '../../components/recruiter/SendReports.jsx';
import OfferLogoNote from '../../components/recruiter/OfferLogoNote.jsx';

// Rendered inside AppShell like every other recruiter screen. The kanban is
// wide, so the shell is given `wide` - the sidebar stays, the content is not
// squeezed into the 6xl column the narrower pages use.

function pct(score, total) { return total > 0 ? Math.round((score / total) * 100) : 0; }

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
  const counts = {};
  for (const e of events) counts[e.type] = (counts[e.type] || 0) + 1;
  const rows = Object.entries(counts)
    .map(([type, count]) => ({ type, label: EVENT_LABELS[type] || type, count }))
    .sort((a, b) => b.count - a.count);
  return {
    rows,
    total: proctoring?.tabSwitches ?? events.length,
    snaps: proctoring?.snapshots || [],
  };
}

function IntegrityBadge({ proctoring }) {
  if (!proctoring) return null;
  const { rows, total, snaps } = proctorSummary(proctoring);
  if (total === 0 && snaps.length === 0) return null;
  const tip = [
    ...rows.map(r => `${r.label}: ${r.count}`),
    `${snaps.length} snapshot(s)`,
  ].join('\n');
  return (
    <span
      title={tip}
      className={`text-[10px] px-1.5 py-0.5 rounded-full ${total > 0 ? 'bg-amber-100 text-amber-700' : 'bg-ink-100 text-ink-500'}`}
    >
      {total > 0 ? `⚠ ${total} flag${total !== 1 ? 's' : ''}` : `📷 ${snaps.length}`}
    </span>
  );
}

function ProctoringModal({ session, onClose }) {
  const { rows, total, snaps } = proctorSummary(session.proctoring);
  return (
    <Modal title={`Proctoring - ${session.candidateName}`} onClose={onClose}>
      {total === 0 && snaps.length === 0 ? (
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

          {snaps.length > 0 && (
            <div>
              <p className="text-sm font-semibold text-ink-900 mb-2">Webcam snapshots ({snaps.length})</p>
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
function CandidateAnalysisModal({ session, position, onClose }) {
  const p = pct(session.totalScore, session.totalPossible);
  const g = grade(p);
  const topics = session.topicResults || [];
  const mcqTopics = topics.filter(t => t.type !== 'code');
  const codeTopics = topics.filter(t => t.type === 'code');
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
            <Stat label="Overall score" value={`${p}%`} sub={`${session.totalScore}/${session.totalPossible} pts`} color={g.color} />
            <Stat label="Result" value={g.label} color={g.color} />
            <Stat label="MCQ accuracy" value={totalQ ? `${Math.round(correctQ / totalQ * 100)}%` : '-'} sub={`${correctQ}/${totalQ} correct`} />
            <Stat label="Time taken" value={mins ? `${mins} min` : '-'} sub={session.completedAt ? new Date(session.completedAt).toLocaleDateString() : ''} />
          </div>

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

function CandidateCard({ session, assessmentId, position, onChanged }) {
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
  const p = pct(session.totalScore, session.totalPossible);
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
          <button type="button" onClick={() => setShowAnalysis(true)} className="text-left group" title="View full analysis">
            <p className="font-semibold text-ink-900 text-sm group-hover:text-cobalt-600 transition-colors">{session.candidateName}</p>
            <p className="text-xs text-ink-500">{session.candidateEmail}</p>
          </button>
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
              <span className={`text-xs font-medium ${g.color}`}>{g.label}</span>
              <div className="mt-1">
                <ScoreBar score={session.totalScore} total={session.totalPossible} />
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
                {session.topicResults.map(r => (
                  <div key={r.topicIndex}>
                    <div className="flex justify-between text-xs text-ink-600 mb-0.5">
                      <span>{r.topicName}</span>
                      <span>{pct(r.score, r.total)}%</span>
                    </div>
                    <ScoreBar score={r.score} total={r.total} />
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
              <ProctoringModal session={session} onClose={() => setShowProctor(false)} />
            )}
            {showAnalysis && (
              <CandidateAnalysisModal session={session} position={position} onClose={() => setShowAnalysis(false)} />
            )}
          </>
        )}

        {session.status === 'in-progress' && (
          <div className="mt-2">
            <span className="text-xs text-yellow-600 font-medium">In progress</span>
            <p className="text-xs text-ink-400 mt-0.5">
              {session.topicResults.length} topic{session.topicResults.length !== 1 ? 's' : ''} submitted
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
  const [sort, setSort] = useState('date');
  const [showKey, setShowKey] = useState(false);
  const [showSend, setShowSend] = useState(false);
  const { has } = usePlanFeatures();

  const reload = () => recruiterAPI.getAssessment(id).then(setAssessment);

  useEffect(() => {
    recruiterAPI.getAssessment(id)
      .then(setAssessment)
      .finally(() => setLoading(false));
  }, [id]);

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
  const invited = (assessment.invites || []).filter(
    inv => !sessions.some(s => s.candidateEmail?.toLowerCase() === inv.candidateEmail?.toLowerCase())
  );
  const inProgress = sessions.filter(s => s.status === 'in-progress');
  let completed = sessions.filter(s => s.status === 'completed');

  if (sort === 'score') {
    completed = [...completed].sort((a, b) =>
      pct(b.totalScore, b.totalPossible) - pct(a.totalScore, a.totalPossible)
    );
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
              <option value="date">Latest first</option>
              <option value="score">Highest score</option>
            </Select>
          </label>
        </div>
      }
    >
      <PageBack to={`/recruiter/assessments/${id}`} label="Assessment details" />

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
      {showSend && (
        <SendReports
          assessmentId={id}
          sessions={sessions}
          onSent={reload}
          onClose={() => setShowSend(false)}
        />
      )}

      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
        <Column title="Invited" color="bg-ink-400" count={invited.length + inProgress.length}>
          {invited.map((inv, i) => (
            <div key={`inv-${i}`} className="bg-white border border-ink-200 rounded-xl shadow-sm p-4">
              <p className="font-semibold text-ink-900 text-sm">{inv.candidateName}</p>
              <p className="text-xs text-ink-500">{inv.candidateEmail}</p>
              <p className="text-xs text-ink-400 mt-2">Invited {new Date(inv.invitedAt).toLocaleDateString()} · awaiting start</p>
            </div>
          ))}
          {inProgress.map(s => (
            <div key={s.id} className="bg-white border border-ink-200 rounded-xl shadow-sm p-4">
              <p className="font-semibold text-ink-900 text-sm">{s.candidateName}</p>
              <p className="text-xs text-ink-500">{s.candidateEmail}</p>
              <p className="text-xs text-amber-600 mt-2 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                In progress · started {new Date(s.startedAt).toLocaleDateString()}
              </p>
            </div>
          ))}
        </Column>

        <Column title="Completed" color="bg-green-500" count={completed.length}>
          {completed.map(s => (
            <CandidateCard
              key={s.id}
              session={s}
              assessmentId={id}
              position={assessment.position}
              onChanged={reload}
            />
          ))}
        </Column>
      </div>
    </AppShell>
  );
}
