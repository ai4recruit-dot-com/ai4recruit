import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { candidateAPI } from '../api.js';
import QuestionCard from '../components/QuestionCard.jsx';
import Timer from '../components/Timer.jsx';
import ScoreCard from '../components/ScoreCard.jsx';
import ProgressBar from '../components/ProgressBar.jsx';
import ProctorCam from '../components/ProctorCam.jsx';

const PHASE = { LOADING: 'loading', QUESTION: 'question', REVIEW: 'review', FINAL: 'final', ERROR: 'error' };

export default function TakeAssessment() {
  const { id } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();

  const sessionId = state?.sessionId || sessionStorage.getItem(`session_${id}`);
  const assessment = state?.assessment || (() => {
    try { return JSON.parse(sessionStorage.getItem(`assessment_${id}`)); } catch { return null; }
  })();

  const [phase, setPhase] = useState(PHASE.LOADING);
  const [topicIndex, setTopicIndex] = useState(0);
  const [questions, setQuestions] = useState([]);
  const [topicName, setTopicName] = useState('');
  const [timePerQuestion, setTimePerQuestion] = useState(60);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState([]);
  const [selected, setSelected] = useState(null);
  const [timerKey, setTimerKey] = useState(0);
  const [topicResult, setTopicResult] = useState(null);
  const [allResults, setAllResults] = useState([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const answersRef = useRef([]);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!sessionId || !assessment) {
      navigate('/');
      return;
    }
    loadTopic(0);
  }, []);

  async function loadTopic(idx) {
    setPhase(PHASE.LOADING);
    try {
      const data = await candidateAPI.getQuestions(id, sessionId, idx);
      setQuestions(data.questions);
      setTopicName(data.topicName);
      setTimePerQuestion(data.timePerQuestion);
      setTopicIndex(idx);
      setQuestionIndex(0);
      const fresh = new Array(data.questions.length).fill(null);
      setAnswers(fresh);
      answersRef.current = fresh;
      setSelected(null);
      setTimerKey(k => k + 1);
      setPhase(PHASE.QUESTION);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load questions');
      setPhase(PHASE.ERROR);
    }
  }

  function handleSelect(idx) {
    setSelected(idx);
    const updated = [...answersRef.current];
    updated[questionIndex] = idx;
    answersRef.current = updated;
    setAnswers(updated);
  }

  async function advanceOrSubmit(forceAnswers) {
    if (submittingRef.current) return;

    const finalAnswers = forceAnswers || answersRef.current;
    const isLast = questionIndex >= questions.length - 1;

    if (!isLast) {
      setQuestionIndex(qi => qi + 1);
      setSelected(finalAnswers[questionIndex + 1] ?? null);
      setTimerKey(k => k + 1);
      return;
    }

    // Submit topic
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await candidateAPI.submitAnswers(id, sessionId, topicIndex, finalAnswers.map(a => a ?? -1));
      setTopicResult(result);
      setAllResults(prev => [...prev, { topicName, ...result }]);
      setPhase(PHASE.REVIEW);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to submit answers');
      setPhase(PHASE.ERROR);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  function handleTimerExpire() {
    advanceOrSubmit(answersRef.current);
  }

  function handleNext() {
    advanceOrSubmit(answersRef.current);
  }

  function handleContinueAfterReview() {
    const nextIdx = topicIndex + 1;
    if (nextIdx < assessment.topics.length) {
      loadTopic(nextIdx);
    } else {
      sessionStorage.removeItem(`session_${id}`);
      sessionStorage.removeItem(`assessment_${id}`);
      setPhase(PHASE.FINAL);
    }
  }

  if (!sessionId || !assessment) return null;

  const totalTopics = assessment.topics.length;
  const totalQuestions = totalTopics * 10;
  const questionsAnswered = topicIndex * 10 + questionIndex;

  // ── Loading ──
  if (phase === PHASE.LOADING) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-gray-600 font-medium">Loading questions...</p>
        </div>
      </div>
    );
  }

  // ── Error ──
  if (phase === PHASE.ERROR) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="card max-w-md w-full text-center">
          <div className="text-4xl mb-3">⚠️</div>
          <h2 className="text-lg font-semibold text-gray-800 mb-2">Something went wrong</h2>
          <p className="text-gray-500 text-sm">{error}</p>
        </div>
      </div>
    );
  }

  // ── Final results ──
  if (phase === PHASE.FINAL) {
    const grandTotal = allResults.reduce((s, r) => s + r.score, 0);
    const grandPossible = allResults.reduce((s, r) => s + r.total, 0);
    const pct = Math.round((grandTotal / grandPossible) * 100);

    return (
      <div className="min-h-screen bg-gray-50 py-10 px-4">
        <div className="max-w-2xl mx-auto space-y-6">
          <div className="card text-center">
            <div className="text-5xl mb-3">🎉</div>
            <h1 className="text-2xl font-bold text-gray-900 mb-1">Assessment Complete!</h1>
            <p className="text-gray-500 mb-6">Thank you for completing the assessment. Here's your summary.</p>
            <div className="text-6xl font-extrabold text-blue-600 mb-2">
              {grandTotal}<span className="text-3xl text-gray-400">/{grandPossible}</span>
            </div>
            <p className="text-gray-600 font-medium">{pct}% overall score</p>
          </div>

          <div className="card">
            <h2 className="font-semibold text-gray-900 mb-4">Topic Breakdown</h2>
            <div className="space-y-3">
              {allResults.map((r, i) => {
                const p = (r.score / r.total) * 100;
                return (
                  <div key={i} className="space-y-1">
                    <div className="flex justify-between text-sm">
                      <span className="font-medium text-gray-700">{r.topicName}</span>
                      <span className={`font-semibold ${p >= 80 ? 'text-green-600' : p >= 60 ? 'text-yellow-600' : 'text-red-500'}`}>
                        {r.score}/{r.total} ({Math.round(p)}%)
                      </span>
                    </div>
                    <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${p >= 80 ? 'bg-green-500' : p >= 60 ? 'bg-yellow-400' : 'bg-red-400'}`}
                        style={{ width: `${p}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card bg-blue-50 border border-blue-200 text-center text-sm text-blue-700">
            Your results have been recorded and will be reviewed by the recruiter. You may close this page.
          </div>
        </div>
      </div>
    );
  }

  // ── Review after topic ──
  if (phase === PHASE.REVIEW) {
    const isLastTopic = topicIndex + 1 >= totalTopics;
    return (
      <div className="min-h-screen bg-gray-50 py-8 px-4">
        <div className="max-w-2xl mx-auto">
          <div className="mb-6 text-center">
            <p className="text-sm text-gray-500 mb-1">Topic {topicIndex + 1} of {totalTopics} complete</p>
            <ProgressBar current={topicIndex + 1} total={totalTopics} />
          </div>
          <ScoreCard
            topicName={topicName}
            score={topicResult.score}
            total={topicResult.total}
            results={topicResult.results}
            onContinue={handleContinueAfterReview}
            continueLabel={isLastTopic ? 'View Final Results' : `Continue to: ${assessment.topics[topicIndex + 1]?.name} →`}
          />
        </div>
      </div>
    );
  }

  // ── Question phase ──
  const question = questions[questionIndex];
  const isLast = questionIndex === questions.length - 1;

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {sessionId && <ProctorCam assessmentId={id} sessionId={sessionId} />}
      {/* Top bar */}
      <header className="bg-white border-b border-gray-200 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <div className="space-y-1 flex-1 mr-6">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-gray-800">{topicName}</span>
              <span className="text-gray-400">·</span>
              <span className="text-xs text-gray-500">Topic {topicIndex + 1}/{totalTopics}</span>
            </div>
            <ProgressBar current={questionsAnswered + 1} total={totalQuestions} />
          </div>
          <div className="text-xs text-gray-500 text-right">
            <span className="font-medium text-gray-800">Q{questionIndex + 1}</span>/10
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 flex items-start justify-center px-4 py-8">
        <div className="max-w-3xl w-full">
          <div className="card">
            {/* Timer + question number */}
            <div className="flex items-start justify-between mb-6 gap-4">
              <div className="flex-1">
                <span className="inline-block text-xs font-semibold text-blue-600 bg-blue-50 px-2.5 py-1 rounded-full mb-3">
                  Question {questionIndex + 1} of {questions.length}
                </span>
              </div>
              <Timer
                key={`${topicIndex}-${questionIndex}`}
                seconds={timePerQuestion}
                onExpire={handleTimerExpire}
              />
            </div>

            <QuestionCard
              question={question}
              selected={selected}
              onSelect={handleSelect}
              disabled={submitting}
            />

            <div className="mt-8 flex justify-end">
              <button
                onClick={handleNext}
                disabled={submitting}
                className="btn-primary px-8 py-2.5"
              >
                {submitting ? 'Submitting...' : isLast ? 'Submit Topic' : 'Next Question →'}
              </button>
            </div>
          </div>

          {/* Progress dots */}
          <div className="flex justify-center gap-1.5 mt-4">
            {questions.map((_, i) => (
              <div
                key={i}
                className={`w-2 h-2 rounded-full transition-colors ${
                  i < questionIndex
                    ? (answersRef.current[i] !== null ? 'bg-blue-500' : 'bg-gray-300')
                    : i === questionIndex
                    ? 'bg-blue-600 w-4'
                    : 'bg-gray-200'
                }`}
              />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
