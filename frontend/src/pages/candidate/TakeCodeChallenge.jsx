import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo.js';
import axios from 'axios';
import CodeEditor from '../../components/candidate/CodeEditor.jsx';
import ProctorCam from '../../components/candidate/ProctorCam.jsx';
import { candidateAPI } from '../../api.js';
import { AlertIcon, ArrowRightIcon, CheckIcon, Spinner } from '../../components/ui/index.jsx';
import { brand } from '../../config/brand.js';
import { formatRole, pluralize, topicRoute } from '../../lib/assessmentInfo.js';

const PHASE = { LOADING: 'loading', CHALLENGE: 'challenge', REVIEW: 'review', FINAL: 'final', ERROR: 'error' };

// `paused` holds the countdown where it is, for the camera gate: covering the
// questions while the clock keeps running would charge the candidate for a
// camera fault rather than for thinking.
function CountdownTimer({ totalSeconds, onExpire, paused = false }) {
  const [remaining, setRemaining] = useState(totalSeconds);

  useEffect(() => {
    if (remaining <= 0) { onExpire(); return undefined; }
    if (paused) return undefined;
    const t = setTimeout(() => setRemaining(r => r - 1), 1000);
    return () => clearTimeout(t);
  }, [remaining, paused]);

  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  const pct = totalSeconds > 0 ? remaining / totalSeconds : 0;
  const critical = pct <= 0.1;
  // On the dark editor chrome the palette's mid tones read as muddy, so the
  // countdown uses their light steps.
  const color = pct > 0.5 ? 'text-ink-100' : pct > 0.2 ? 'text-warn-100' : 'text-fail-100';

  return (
    <span
      className={`flex items-center gap-1.5 rounded-md bg-ink-900/60 px-2 py-1 font-mono text-sm font-semibold tabular-nums ${color} ${
        critical ? 'motion-safe:animate-pulse' : ''
      }`}
      aria-label="Time remaining in this section"
    >
      {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
      <span className="text-[10px] font-normal uppercase tracking-eyebrow opacity-60">left</span>
    </span>
  );
}

export default function TakeCodeChallenge() {
  // Reached from a private emailed link, so it is never indexable.
  useSeo({ title: "Code challenge", description: "Your coding challenge is in progress.", noindex: true });

  const { id } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();

  const sessionId = state?.sessionId || sessionStorage.getItem(`session_${id}`);
  const assessment = state?.assessment || (() => {
    try { return JSON.parse(sessionStorage.getItem(`assessment_${id}`)); } catch { return null; }
  })();

  // Reported by ProctorCam. 'disabled' when the recruiter turned proctoring
  // off, in which case nothing here gates on it.
  const [cameraStatus, setCameraStatus] = useState('starting');

  // The clock stops while the camera gate covers the editor.
  const cameraBlocking =
    assessment?.cameraEnabled !== false
    && cameraStatus !== 'live'
    && cameraStatus !== 'starting'
    && cameraStatus !== 'disabled';

  const [phase, setPhase] = useState(PHASE.LOADING);
  const [topicIndex, setTopicIndex] = useState(0);
  const [topicData, setTopicData] = useState(null);
  const [challengeIndex, setChallengeIndex] = useState(0);
  const [submissions, setSubmissions] = useState([]); // {challengeId, code, language}[]
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [runResult, setRunResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!sessionId || !assessment) { navigate('/'); return; }
    // The topic handed over by the previous page, else the first coding one.
    const firstCodeIdx = assessment.topics.findIndex(t => t.type === 'code');
    const startIdx = Number.isInteger(state?.topicIndex) ? state.topicIndex : (firstCodeIdx >= 0 ? firstCodeIdx : 0);
    loadTopic(startIdx);
  }, []);

  async function loadTopic(idx) {
    setPhase(PHASE.LOADING);
    setRunResult(null);
    setChallengeIndex(0);
    try {
      const data = await candidateAPI.getQuestions(id, sessionId, idx);
      setTopicData(data);
      setTopicIndex(idx);
      setSubmissions(data.challenges.map(c => ({ challengeId: c.id, code: c.starterCode?.python || '', language: 'python' })));
      setPhase(PHASE.CHALLENGE);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load challenge');
      setPhase(PHASE.ERROR);
    }
  }

  async function handleRun({ code, language, testCaseIndex }) {
    setRunning(true);
    setRunResult(null);
    try {
      const challenge = topicData.challenges[challengeIndex];
      const res = await axios.post(
        `/api/assess/${id}/sessions/${sessionId}/topics/${topicIndex}/run`,
        { code, language, challengeId: challenge.id, testCaseIndex: testCaseIndex || 0 }
      );
      setRunResult(res.data);
      // Update submission state
      setSubmissions(prev => prev.map((s, i) =>
        i === challengeIndex ? { ...s, code, language } : s
      ));
    } catch (err) {
      setRunResult({ stdout: '', stderr: err.response?.data?.error || 'Run failed', accepted: false });
    } finally {
      setRunning(false);
    }
  }

  function handleSaveCode({ code, language }) {
    setSubmissions(prev => prev.map((s, i) =>
      i === challengeIndex ? { ...s, code, language } : s
    ));
  }

  function goToChallenge(idx) {
    setChallengeIndex(idx);
    setRunResult(null);
  }

  async function handleSubmitAll() {
    setSubmitting(true);
    try {
      await candidateAPI.submitCodeChallenge(id, sessionId, topicIndex, submissions);
      // Move straight on - candidates never see scores.
      handleContinue();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to submit');
      setPhase(PHASE.ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  function handleContinue() {
    const nextIdx = topicIndex + 1;
    const next = assessment.topics[nextIdx];
    if (next) {
      // The next topic in order, on whichever page runs its type. Skipping
      // ahead to the next coding topic left any MCQ topic after this one
      // unanswered, and the server refuses topics out of order anyway.
      if (next.type === 'code') loadTopic(nextIdx);
      else navigate(topicRoute(id, next), { replace: true, state: { sessionId, assessment, topicIndex: nextIdx } });
    } else {
      sessionStorage.removeItem(`session_${id}`);
      sessionStorage.removeItem(`assessment_${id}`);
      setPhase(PHASE.FINAL);
    }
  }

  if (!sessionId || !assessment) return null;

  // ── Loading ──
  if (phase === PHASE.LOADING) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-ink-900">
        <Spinner size="lg" tone="white" />
        <p className="text-sm text-ink-300">Preparing your coding challenge…</p>
      </div>
    );
  }

  // ── Error ──
  if (phase === PHASE.ERROR) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-900 px-4">
        <div className="max-w-md text-center text-white">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-fail-600/15 text-fail-500">
            <AlertIcon className="h-7 w-7" />
          </div>
          <h2 className="font-display text-xl font-semibold">Something went wrong</h2>
          <p className="mt-2 text-sm text-ink-300">{error}</p>
          <p className="mt-2 text-sm text-ink-400">
            Your submitted work up to this point was saved. Contact the recruiter with this message.
          </p>
        </div>
      </div>
    );
  }

  // ── Final: submission confirmation (no scores shown to candidates) ──
  if (phase === PHASE.FINAL) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-4 py-10">
        <div className="w-full max-w-md">
          <div className="card text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-pass-50 text-pass-600">
              <CheckIcon className="h-7 w-7" />
            </div>
            <h1 className="font-display text-2xl font-semibold text-ink-900">Assessment submitted</h1>
            <p className="mt-2 text-sm text-ink-600">
              Thanks for completing the {formatRole(assessment.position)} assessment. Your code has been
              recorded.
            </p>
            <div className="alert alert-info mt-5 text-left">
              <span>
                The recruiter reviews your submission and follows up with the outcome - scores are not
                shown here. You can close this page now.
              </span>
            </div>
            <p className="mt-4 text-xs text-ink-400">{brand.name}</p>
          </div>
        </div>
      </div>
    );
  }

  // ── Challenge phase ──
  const challenge = topicData.challenges[challengeIndex];
  const totalChallenges = topicData.challenges.length;

  return (
    <div className="h-screen flex flex-col bg-ink-900 overflow-hidden">
      {/* requireCamera: a webcam-proctored assessment does not continue
          without the webcam. See components/ProctorCam.jsx. */}
      {sessionId && (
        <ProctorCam
          assessmentId={id}
          sessionId={sessionId}
          cameraEnabled={assessment.cameraEnabled !== false}
          requireCamera={assessment.cameraEnabled !== false}
          onStatusChange={setCameraStatus}
        />
      )}
      {/* Header */}
      <header className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-ink-700 bg-ink-800 px-4 py-2">
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">{topicData.topicName}</p>
            <p className="truncate font-mono text-[10px] uppercase tracking-eyebrow text-ink-400">
              {formatRole(assessment.position)}
            </p>
          </div>
          <div className="flex gap-1" role="tablist" aria-label="Challenges">
            {topicData.challenges.map((c, i) => {
              const started = submissions[i]?.code !== (c.starterCode?.python || '');
              return (
                <button
                  key={i}
                  role="tab"
                  aria-selected={i === challengeIndex}
                  title={`Challenge ${i + 1}${started ? ' - in progress' : ''}`}
                  onClick={() => goToChallenge(i)}
                  className={`rounded px-2.5 py-1 font-mono text-xs transition-colors ${
                    i === challengeIndex
                      ? 'bg-cobalt-600 text-white'
                      : started
                      ? 'bg-ink-600 text-ink-100'
                      : 'bg-ink-700 text-ink-400 hover:text-ink-100'
                  }`}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-3">
          <CountdownTimer
            totalSeconds={topicData.timeLimit || 45 * 60}
            onExpire={handleSubmitAll}
            paused={cameraBlocking}
          />
          <button
            onClick={handleSubmitAll}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-pass-600 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-pass-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? (
              <><Spinner size="xs" tone="white" /> Submitting…</>
            ) : (
              <>Submit all {pluralize(totalChallenges, 'challenge')} <ArrowRightIcon /></>
            )}
          </button>
        </div>
      </header>

      {/* Body: description left, editor right */}
      <div className="flex-1 flex overflow-hidden">
        {/* Problem description */}
        <div className="w-80 flex-shrink-0 bg-ink-50 border-r border-ink-200 overflow-y-auto p-5">
          <div className="flex items-center gap-2 mb-3">
            <span className="eyebrow">Challenge {challengeIndex + 1} of {totalChallenges}</span>
            <span className={`badge ${
              challenge.difficulty === 'easy' ? 'badge-green' :
              challenge.difficulty === 'medium' ? 'badge-yellow' :
              'badge-red'
            } capitalize`}>{challenge.difficulty}</span>
          </div>
          <h2 className="text-lg font-bold text-ink-900 mb-3">{challenge.title}</h2>
          <div className="prose prose-sm text-ink-700 whitespace-pre-wrap text-sm leading-relaxed">
            {challenge.description}
          </div>
          {challenge.hints?.length > 0 && (
            <details className="mt-4">
              <summary className="text-xs text-cobalt-600 cursor-pointer font-medium select-none">Hints ({challenge.hints.length})</summary>
              <ul className="mt-2 space-y-1">
                {challenge.hints.map((h, i) => (
                  <li key={i} className="text-xs text-ink-600 pl-2 border-l-2 border-cobalt-200">{h}</li>
                ))}
              </ul>
            </details>
          )}
        </div>

        {/* Code editor */}
        <div className="flex-1 overflow-hidden">
          <CodeEditor
            key={`${topicIndex}-${challengeIndex}`}
            challenge={challenge}
            onRun={handleRun}
            onSubmit={handleSaveCode}
            running={running}
            submitting={submitting}
            runResult={runResult}
            disabled={submitting}
          />
        </div>
      </div>
    </div>
  );
}
