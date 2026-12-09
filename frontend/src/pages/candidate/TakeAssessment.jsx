import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo.js';
import { candidateAPI } from '../../api.js';
import QuestionCard from '../../components/candidate/QuestionCard.jsx';
import Timer from '../../components/candidate/Timer.jsx';
import ProgressBar from '../../components/candidate/ProgressBar.jsx';
import ProctorCam from '../../components/candidate/ProctorCam.jsx';
import { AlertIcon, ArrowRightIcon, CheckIcon, LogoMark, Spinner } from '../../components/ui/index.jsx';
import { brand } from '../../config/brand.js';
import { formatRole, pluralize, summarizeAssessment, topicRoute } from '../../lib/assessmentInfo.js';

const PHASE = { LOADING: 'loading', QUESTION: 'question', REVIEW: 'review', FINAL: 'final', ERROR: 'error' };

export default function TakeAssessment() {
  // Reached from a private emailed link, so it is never indexable.
  useSeo({ title: "Assessment in progress", description: "Your technical assessment is in progress.", noindex: true });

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
  // Reported by ProctorCam. 'disabled' when the recruiter turned proctoring
  // off, in which case nothing here gates on it.
  const [cameraStatus, setCameraStatus] = useState('starting');

  // The clock stops while the camera gate is covering the questions. Blocking
  // the screen and running the timer anyway would take time off a candidate
  // for a camera fault rather than for thinking.
  const cameraBlocking =
    assessment?.cameraEnabled !== false
    && cameraStatus !== 'live'
    && cameraStatus !== 'starting'
    && cameraStatus !== 'disabled';
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // Set when the scheduled window ended mid-attempt, so the closing screen
  // says what actually happened instead of claiming a normal finish.
  const [windowClosed, setWindowClosed] = useState(false);

  const answersRef = useRef([]);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!sessionId || !assessment) {
      navigate('/');
      return;
    }
    // Handed over by another test type's page when the paper mixes types.
    loadTopic(Number.isInteger(state?.topicIndex) ? state.topicIndex : 0);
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
      // The window can close between one topic and the next. Same reasoning as
      // in the submit path: the attempt is finished, not broken.
      if (err.response?.data?.code === 'WINDOW_CLOSED') {
        sessionStorage.removeItem(`session_${id}`);
        sessionStorage.removeItem(`assessment_${id}`);
        setWindowClosed(true);
        setPhase(PHASE.FINAL);
        return;
      }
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

    // Submit topic, then move straight on - candidates never see scores.
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await candidateAPI.submitAnswers(id, sessionId, topicIndex, finalAnswers.map(a => a ?? -1));
      const nextIdx = topicIndex + 1;
      const next = assessment.topics[nextIdx];
      if (next && (next.type || 'mcq') !== 'mcq') {
        // A case study, written section or coding topic runs on its own page.
        navigate(topicRoute(id, next), { replace: true, state: { sessionId, assessment, topicIndex: nextIdx } });
      } else if (nextIdx < assessment.topics.length) {
        await loadTopic(nextIdx);
      } else {
        sessionStorage.removeItem(`session_${id}`);
        sessionStorage.removeItem(`assessment_${id}`);
        setPhase(PHASE.FINAL);
      }
    } catch (err) {
      // A closed window is not a failure to submit - the attempt was finalised
      // on the server with everything already answered. Sending them to the
      // error screen would tell a candidate their work was lost when it was
      // not, so this ends the same way finishing normally does.
      if (err.response?.data?.code === 'WINDOW_CLOSED') {
        sessionStorage.removeItem(`session_${id}`);
        sessionStorage.removeItem(`assessment_${id}`);
        setWindowClosed(true);
        setPhase(PHASE.FINAL);
        return;
      }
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

  // Real per-topic counts, not an assumed fixed size - recruiters can set any
  // question count per skill.
  const summary = summarizeAssessment(assessment);
  const totalTopics = summary.topicCount;
  const totalQuestions = summary.totalItems;
  const role = formatRole(assessment.position);
  const questionsAnswered =
    assessment.topics.slice(0, topicIndex).reduce((sum, t) => sum + (t.questionCount || 0), 0) + questionIndex;

  // ── Loading ──
  if (phase === PHASE.LOADING) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-paper">
        <Spinner size="lg" />
        <p className="text-sm text-ink-500">
          {topicIndex === 0 ? 'Preparing your questions…' : 'Loading the next topic…'}
        </p>
      </div>
    );
  }

  // ── Error ──
  if (phase === PHASE.ERROR) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-4">
        <div className="card w-full max-w-md text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-fail-50 text-fail-600">
            <AlertIcon className="h-7 w-7" />
          </div>
          <h2 className="font-display text-xl font-semibold text-ink-900">Something went wrong</h2>
          <p className="mt-2 text-sm text-ink-500">{error}</p>
          <p className="mt-2 text-sm text-ink-400">
            Your answers up to this point were saved. Contact the recruiter with this message so they can help.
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
            <h1 className="font-display text-2xl font-semibold text-ink-900">
              {windowClosed ? 'Time is up' : 'Assessment submitted'}
            </h1>
            <p className="mt-2 text-sm text-ink-600">
              {windowClosed
                ? `The scheduled window for the ${role} assessment has closed. Everything you submitted
                   before it closed has been saved and will be marked.`
                : `Thanks for completing the ${role} assessment. All ${totalQuestions} ${pluralize(totalQuestions, 'answer')} have been recorded.`}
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

  // ── Question phase ──
  const question = questions[questionIndex];
  const isLast = questionIndex === questions.length - 1;

  const isLastTopic = topicIndex >= totalTopics - 1;

  return (
    <div className="flex min-h-screen flex-col bg-paper">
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
      {/* Top bar. The role is named here too - a candidate landing mid-test
          should never have to wonder which assessment they are sitting. */}
      <header className="sticky top-0 z-30 border-b border-ink-100 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 sm:gap-4">
          <LogoMark className="hidden h-8 flex-shrink-0 sm:block" alt={brand.name} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <p className="truncate text-sm font-semibold text-ink-900">
                {topicName}
                {totalTopics > 1 && (
                  <span className="ml-2 text-xs font-normal text-ink-400">
                    Topic {topicIndex + 1} of {totalTopics}
                  </span>
                )}
              </p>
              <p className="flex-shrink-0 font-mono text-2xs uppercase tracking-eyebrow text-ink-400">
                {questionsAnswered + 1}/{totalQuestions}
              </p>
            </div>
            <ProgressBar current={questionsAnswered + 1} total={totalQuestions} />
            {role.toLowerCase() !== topicName.toLowerCase() && (
              <p className="truncate text-2xs uppercase tracking-eyebrow text-ink-300">{role}</p>
            )}
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="flex flex-1 items-start justify-center px-4 py-6 sm:py-8">
        <div className="w-full max-w-3xl">
          <div className="card p-4 sm:p-6">
            {/* Timer + question number */}
            <div className="mb-5 flex items-center justify-between gap-3 sm:gap-4">
              <div className="min-w-0 flex-1">
                <span className="badge badge-blue">
                  Question {questionIndex + 1} of {questions.length}
                </span>
                <p className="mt-1.5 text-xs text-ink-400">
                  {timePerQuestion}s for this question
                </p>
              </div>
              <Timer
                key={`${topicIndex}-${questionIndex}`}
                seconds={timePerQuestion}
                onExpire={handleTimerExpire}
                paused={cameraBlocking}
              />
            </div>

            <QuestionCard
              question={question}
              selected={selected}
              onSelect={handleSelect}
              disabled={submitting}
            />

            <div className="mt-7 flex flex-col-reverse items-center gap-3 border-t border-ink-100 pt-5 sm:flex-row sm:justify-between">
              <p className="text-xs text-ink-400">
                {selected === null
                  ? 'No answer selected - moving on will leave this question blank.'
                  : 'You cannot return to this question once you move on.'}
              </p>
              <button
                onClick={handleNext}
                disabled={submitting}
                className="btn-primary w-full sm:w-auto sm:px-8"
              >
                {submitting ? (
                  <><Spinner size="xs" tone="white" /> Submitting…</>
                ) : isLast ? (
                  <>{isLastTopic ? 'Finish assessment' : 'Next topic'} <ArrowRightIcon /></>
                ) : (
                  <>Next question <ArrowRightIcon /></>
                )}
              </button>
            </div>
          </div>

          {/* Progress dots for the current topic */}
          <div className="mt-4 flex justify-center gap-1.5" aria-hidden="true">
            {questions.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i < questionIndex
                    ? (answersRef.current[i] !== null ? 'w-1.5 bg-cobalt-500' : 'w-1.5 bg-ink-300')
                    : i === questionIndex
                    ? 'w-5 bg-cobalt-600'
                    : 'w-1.5 bg-ink-200'
                }`}
              />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
