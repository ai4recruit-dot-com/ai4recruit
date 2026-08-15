import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import CodeEditor from '../components/CodeEditor.jsx';
import ProctorCam from '../components/ProctorCam.jsx';
import { candidateAPI } from '../api.js';

const PHASE = { LOADING: 'loading', CHALLENGE: 'challenge', REVIEW: 'review', FINAL: 'final', ERROR: 'error' };

function CountdownTimer({ totalSeconds, onExpire }) {
  const [remaining, setRemaining] = useState(totalSeconds);

  useEffect(() => {
    if (remaining <= 0) { onExpire(); return; }
    const t = setTimeout(() => setRemaining(r => r - 1), 1000);
    return () => clearTimeout(t);
  }, [remaining]);

  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  const pct = remaining / totalSeconds;
  const color = pct > 0.5 ? 'text-green-400' : pct > 0.2 ? 'text-yellow-400' : 'text-red-400';

  return (
    <span className={`font-mono font-bold text-sm ${color}`}>
      {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
    </span>
  );
}

export default function TakeCodeChallenge() {
  const { id } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();

  const sessionId = state?.sessionId || sessionStorage.getItem(`session_${id}`);
  const assessment = state?.assessment || (() => {
    try { return JSON.parse(sessionStorage.getItem(`assessment_${id}`)); } catch { return null; }
  })();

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
    // Find first code-challenge topic
    const firstCodeIdx = assessment.topics.findIndex(t => t.type === 'code');
    const startIdx = firstCodeIdx >= 0 ? firstCodeIdx : 0;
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
      // Move straight on — candidates never see scores.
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
    const codeTopic = assessment.topics.slice(nextIdx).findIndex(t => t.type === 'code');
    if (nextIdx < assessment.topics.length) {
      if (codeTopic >= 0) {
        loadTopic(nextIdx + codeTopic);
      } else {
        // No more code topics — go back to MCQ flow or final
        sessionStorage.removeItem(`session_${id}`);
        sessionStorage.removeItem(`assessment_${id}`);
        setPhase(PHASE.FINAL);
      }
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
      <div className="min-h-screen flex items-center justify-center bg-ink-900">
        <div className="text-center">
          <div className="animate-spin w-12 h-12 border-4 border-cobalt-500 border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-ink-400">Loading challenge...</p>
        </div>
      </div>
    );
  }

  // ── Error ──
  if (phase === PHASE.ERROR) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-ink-900 px-4">
        <div className="text-center text-white">
          <div className="text-4xl mb-4">⚠️</div>
          <h2 className="text-lg font-semibold mb-2">Something went wrong</h2>
          <p className="text-ink-400 text-sm">{error}</p>
        </div>
      </div>
    );
  }

  // ── Final: submission confirmation (no scores shown to candidates) ──
  if (phase === PHASE.FINAL) {
    return (
      <div className="min-h-screen bg-ink-50 flex items-center justify-center py-10 px-4">
        <div className="max-w-md w-full">
          <div className="card text-center">
            <div className="text-5xl mb-3">🎉</div>
            <h1 className="text-2xl font-bold text-ink-900 mb-2">Assessment Submitted!</h1>
            <p className="text-ink-600 mb-4">
              Thank you for completing the assessment. Your responses have been recorded successfully.
            </p>
            <div className="p-4 bg-cobalt-50 border border-cobalt-200 rounded-lg text-sm text-cobalt-700">
              The recruiter will review your submission and follow up with your results.
              You may now close this page.
            </div>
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
      {sessionId && (
        <ProctorCam assessmentId={id} sessionId={sessionId} cameraEnabled={assessment.cameraEnabled !== false} />
      )}
      {/* Header */}
      <header className="bg-ink-800 border-b border-ink-700 px-4 py-2 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-white font-semibold text-sm">{topicData.topicName}</span>
          <span className="text-ink-500 text-xs">·</span>
          <div className="flex gap-1">
            {topicData.challenges.map((c, i) => (
              <button
                key={i}
                onClick={() => goToChallenge(i)}
                className={`text-xs px-2.5 py-1 rounded transition-colors ${
                  i === challengeIndex
                    ? 'bg-cobalt-600 text-white'
                    : submissions[i]?.code !== (c.starterCode?.python || '')
                    ? 'bg-ink-600 text-ink-200'
                    : 'bg-ink-700 text-ink-400 hover:text-ink-200'
                }`}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-4">
          <CountdownTimer
            totalSeconds={topicData.timeLimit || 45 * 60}
            onExpire={handleSubmitAll}
          />
          <button
            onClick={handleSubmitAll}
            disabled={submitting}
            className="text-xs bg-green-600 hover:bg-green-700 text-white px-4 py-1.5 rounded font-semibold disabled:opacity-50"
          >
            {submitting ? 'Submitting...' : 'Submit All →'}
          </button>
        </div>
      </header>

      {/* Body: description left, editor right */}
      <div className="flex-1 flex overflow-hidden">
        {/* Problem description */}
        <div className="w-80 flex-shrink-0 bg-ink-50 border-r border-ink-200 overflow-y-auto p-5">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-bold text-ink-500 uppercase tracking-wide">Challenge {challengeIndex + 1}/{totalChallenges}</span>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
              challenge.difficulty === 'easy' ? 'bg-green-100 text-green-700' :
              challenge.difficulty === 'medium' ? 'bg-yellow-100 text-yellow-700' :
              'bg-red-100 text-red-700'
            }`}>{challenge.difficulty}</span>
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
