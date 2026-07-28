import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import CodeEditor from '../components/CodeEditor.jsx';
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

function AiScoreCard({ aiScore }) {
  if (!aiScore) return null;
  const dims = [
    { key: 'correctness', label: 'Correctness' },
    { key: 'codeQuality', label: 'Code Quality' },
    { key: 'efficiency', label: 'Efficiency' },
  ];
  return (
    <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 mt-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-purple-600 font-semibold text-sm">AI Code Review</span>
        <span className="text-xs text-purple-500">powered by AI</span>
      </div>
      <div className="grid grid-cols-3 gap-3 mb-3">
        {dims.map(d => (
          <div key={d.key} className="text-center">
            <div className="text-2xl font-bold text-purple-700">{aiScore[d.key]}<span className="text-sm text-purple-400">/10</span></div>
            <div className="text-xs text-purple-600">{d.label}</div>
          </div>
        ))}
      </div>
      {aiScore.feedback && <p className="text-sm text-purple-800 mb-2">{aiScore.feedback}</p>}
      <div className="grid grid-cols-2 gap-2 text-xs">
        {aiScore.strengths && (
          <div className="bg-green-50 border border-green-200 rounded p-2">
            <span className="text-green-700 font-medium">Strengths: </span>
            <span className="text-green-600">{aiScore.strengths}</span>
          </div>
        )}
        {aiScore.improvements && (
          <div className="bg-amber-50 border border-amber-200 rounded p-2">
            <span className="text-amber-700 font-medium">Improve: </span>
            <span className="text-amber-600">{aiScore.improvements}</span>
          </div>
        )}
      </div>
    </div>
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
  const [topicResult, setTopicResult] = useState(null);
  const [allResults, setAllResults] = useState([]);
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
      const result = await candidateAPI.submitCodeChallenge(id, sessionId, topicIndex, submissions);
      setTopicResult(result);
      setAllResults(prev => [...prev, { topicName: topicData.topicName, ...result }]);
      setPhase(PHASE.REVIEW);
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
      <div className="min-h-screen flex items-center justify-center bg-gray-900">
        <div className="text-center">
          <div className="animate-spin w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-gray-400">Loading challenge...</p>
        </div>
      </div>
    );
  }

  // ── Error ──
  if (phase === PHASE.ERROR) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-900 px-4">
        <div className="text-center text-white">
          <div className="text-4xl mb-4">⚠️</div>
          <h2 className="text-lg font-semibold mb-2">Something went wrong</h2>
          <p className="text-gray-400 text-sm">{error}</p>
        </div>
      </div>
    );
  }

  // ── Review ──
  if (phase === PHASE.REVIEW && topicResult) {
    const isLast = topicIndex + 1 >= assessment.topics.length;
    return (
      <div className="min-h-screen bg-gray-50 py-10 px-4">
        <div className="max-w-2xl mx-auto space-y-5">
          <div className="card text-center">
            <h2 className="text-xl font-bold text-gray-900 mb-1">{topicData?.topicName} — Complete</h2>
            <div className="text-5xl font-extrabold text-blue-600 my-4">
              {topicResult.score}<span className="text-2xl text-gray-400">/{topicResult.total}</span>
            </div>
            <p className="text-gray-500 text-sm">test cases passed</p>
            {topicResult.aiScore > 0 && (
              <p className="text-purple-600 font-semibold mt-1">AI Score: {topicResult.aiScore}/10</p>
            )}
          </div>

          {topicResult.challengeResults?.map((cr, i) => (
            <div key={i} className="card">
              <h3 className="font-semibold text-gray-900 mb-2">{cr.title}</h3>
              <div className="flex items-center gap-3 mb-2">
                <span className="text-sm text-gray-600">{cr.passedTests}/{cr.totalTests} tests passed</span>
                <span className="text-xs text-gray-400">({cr.language})</span>
              </div>
              <div className="flex gap-1.5 flex-wrap mb-3">
                {cr.testResults.map((t, j) => (
                  <span key={j} className={`text-xs px-2 py-1 rounded font-mono ${t.passed ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                    {t.passed ? '✓' : '✗'} Case {j + 1}
                  </span>
                ))}
              </div>
              <AiScoreCard aiScore={cr.aiScore} />
            </div>
          ))}

          <button onClick={handleContinue} className="btn-primary w-full py-3">
            {isLast ? 'View Final Results →' : 'Continue →'}
          </button>
        </div>
      </div>
    );
  }

  // ── Final ──
  if (phase === PHASE.FINAL) {
    const total = allResults.reduce((s, r) => s + r.score, 0);
    const possible = allResults.reduce((s, r) => s + r.total, 0);
    return (
      <div className="min-h-screen bg-gray-50 py-10 px-4">
        <div className="max-w-2xl mx-auto space-y-6">
          <div className="card text-center">
            <div className="text-5xl mb-3">🎉</div>
            <h1 className="text-2xl font-bold text-gray-900 mb-4">Assessment Complete!</h1>
            <div className="text-6xl font-extrabold text-blue-600 mb-2">
              {total}<span className="text-3xl text-gray-400">/{possible}</span>
            </div>
            <p className="text-gray-500">test cases passed overall</p>
          </div>
          <div className="card bg-blue-50 border border-blue-200 text-center text-sm text-blue-700">
            Your results have been recorded and will be reviewed by the recruiter.
          </div>
        </div>
      </div>
    );
  }

  // ── Challenge phase ──
  const challenge = topicData.challenges[challengeIndex];
  const totalChallenges = topicData.challenges.length;

  return (
    <div className="h-screen flex flex-col bg-gray-900 overflow-hidden">
      {/* Header */}
      <header className="bg-gray-800 border-b border-gray-700 px-4 py-2 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-white font-semibold text-sm">{topicData.topicName}</span>
          <span className="text-gray-500 text-xs">·</span>
          <div className="flex gap-1">
            {topicData.challenges.map((c, i) => (
              <button
                key={i}
                onClick={() => goToChallenge(i)}
                className={`text-xs px-2.5 py-1 rounded transition-colors ${
                  i === challengeIndex
                    ? 'bg-blue-600 text-white'
                    : submissions[i]?.code !== (c.starterCode?.python || '')
                    ? 'bg-gray-600 text-gray-200'
                    : 'bg-gray-700 text-gray-400 hover:text-gray-200'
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
        <div className="w-80 flex-shrink-0 bg-gray-50 border-r border-gray-200 overflow-y-auto p-5">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wide">Challenge {challengeIndex + 1}/{totalChallenges}</span>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
              challenge.difficulty === 'easy' ? 'bg-green-100 text-green-700' :
              challenge.difficulty === 'medium' ? 'bg-yellow-100 text-yellow-700' :
              'bg-red-100 text-red-700'
            }`}>{challenge.difficulty}</span>
          </div>
          <h2 className="text-lg font-bold text-gray-900 mb-3">{challenge.title}</h2>
          <div className="prose prose-sm text-gray-700 whitespace-pre-wrap text-sm leading-relaxed">
            {challenge.description}
          </div>
          {challenge.hints?.length > 0 && (
            <details className="mt-4">
              <summary className="text-xs text-blue-600 cursor-pointer font-medium select-none">Hints ({challenge.hints.length})</summary>
              <ul className="mt-2 space-y-1">
                {challenge.hints.map((h, i) => (
                  <li key={i} className="text-xs text-gray-600 pl-2 border-l-2 border-blue-200">{h}</li>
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
