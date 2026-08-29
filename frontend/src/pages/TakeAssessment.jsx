import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { candidateAPI } from '../api.js';
import QuestionCard from '../components/QuestionCard.jsx';
import Timer from '../components/Timer.jsx';
import ProgressBar from '../components/ProgressBar.jsx';
import ProctorCam from '../components/ProctorCam.jsx';
import { LogoMark } from '../components/ui.jsx';
import { brand } from '../config/brand.js';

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

    // Submit topic, then move straight on — candidates never see scores.
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await candidateAPI.submitAnswers(id, sessionId, topicIndex, finalAnswers.map(a => a ?? -1));
      const nextIdx = topicIndex + 1;
      if (nextIdx < assessment.topics.length) {
        await loadTopic(nextIdx);
      } else {
        sessionStorage.removeItem(`session_${id}`);
        sessionStorage.removeItem(`assessment_${id}`);
        setPhase(PHASE.FINAL);
      }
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

  if (!sessionId || !assessment) return null;

  const totalTopics = assessment.topics.length;
  // Real per-topic counts, not an assumed fixed size — recruiters can set any
  // question count per skill.
  const totalQuestions = assessment.topics.reduce((sum, t) => sum + (t.questionCount || 0), 0);
  const questionsAnswered =
    assessment.topics.slice(0, topicIndex).reduce((sum, t) => sum + (t.questionCount || 0), 0) + questionIndex;

  // ── Loading ──
  if (phase === PHASE.LOADING) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-ink-50">
        <div className="text-center">
          <div className="animate-spin w-12 h-12 border-4 border-cobalt-600 border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-ink-600 font-medium">Loading questions...</p>
        </div>
      </div>
    );
  }

  // ── Error ──
  if (phase === PHASE.ERROR) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-ink-50 px-4">
        <div className="card max-w-md w-full text-center">
          <div className="text-4xl mb-3">⚠️</div>
          <h2 className="text-lg font-semibold text-ink-800 mb-2">Something went wrong</h2>
          <p className="text-ink-500 text-sm">{error}</p>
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

  // ── Question phase ──
  const question = questions[questionIndex];
  const isLast = questionIndex === questions.length - 1;

  return (
    <div className="min-h-screen bg-ink-50 flex flex-col">
      {sessionId && (
        <ProctorCam assessmentId={id} sessionId={sessionId} cameraEnabled={assessment.cameraEnabled !== false} />
      )}
      {/* Top bar */}
      <header className="bg-white border-b border-ink-200 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <LogoMark className="h-8 mr-4 flex-shrink-0" alt={brand.name} />
          <div className="space-y-1 flex-1 mr-6">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-ink-800">{topicName}</span>
              <span className="text-ink-400">·</span>
              <span className="text-xs text-ink-500">Topic {topicIndex + 1}/{totalTopics}</span>
            </div>
            <ProgressBar current={questionsAnswered + 1} total={totalQuestions} />
          </div>
          <div className="text-xs text-ink-500 text-right">
            <span className="font-medium text-ink-800">Q{questionIndex + 1}</span>/{questions.length}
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
                <span className="inline-block text-xs font-semibold text-cobalt-600 bg-cobalt-50 px-2.5 py-1 rounded-full mb-3">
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
                    ? (answersRef.current[i] !== null ? 'bg-cobalt-500' : 'bg-ink-300')
                    : i === questionIndex
                    ? 'bg-cobalt-600 w-4'
                    : 'bg-ink-200'
                }`}
              />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
