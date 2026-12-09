import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo.js';
import { candidateAPI } from '../../api.js';
import ProctorCam from '../../components/candidate/ProctorCam.jsx';
import {
  AlertIcon, ArrowRightIcon, CameraIcon, CheckIcon, LogoMark, Spinner, XIcon,
} from '../../components/ui/index.jsx';
import { brand } from '../../config/brand.js';
import { formatRole, topicRoute } from '../../lib/assessmentInfo.js';

/**
 * Case studies and written ("Assess") questions: answered in the candidate's
 * own words, marked afterwards by the AI.
 *
 * A topic is timed as a whole - a case study by its time limit, a written
 * section by its per-answer time times the number of questions - and the
 * candidate can move between its questions freely until it is submitted.
 * Drafts are kept in sessionStorage so an accidental reload does not lose an
 * essay.
 */

const PHASE = { LOADING: 'loading', ANSWER: 'answer', FINAL: 'final', ERROR: 'error' };

const MAX_SIDE = 1600;          // photos are scaled down to this before upload
const JPEG_QUALITY = 0.82;

/** A phone photo is several MB; this brings it to a few hundred KB of JPEG. */
async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('That file is not an image we can read.'));
      el.src = url;
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

function Countdown({ totalSeconds, startedAt, paused, onExpire }) {
  const [remaining, setRemaining] = useState(totalSeconds);
  const firedRef = useRef(false);
  const pausedForRef = useRef(0);
  const pauseStartRef = useRef(null);

  useEffect(() => {
    if (paused) { pauseStartRef.current = Date.now(); return undefined; }
    if (pauseStartRef.current) {
      pausedForRef.current += Date.now() - pauseStartRef.current;
      pauseStartRef.current = null;
    }
    const tick = () => {
      const left = Math.max(0, totalSeconds - Math.floor((Date.now() - startedAt - pausedForRef.current) / 1000));
      setRemaining(left);
      if (left <= 0 && !firedRef.current) { firedRef.current = true; onExpire(); }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [paused, totalSeconds, startedAt]);

  const m = Math.floor(remaining / 60);
  const s = remaining % 60;
  const frac = totalSeconds > 0 ? remaining / totalSeconds : 0;
  const tone = frac > 0.5 ? 'text-ink-700 bg-ink-50' : frac > 0.2 ? 'text-warn-700 bg-warn-50' : 'text-fail-700 bg-fail-50';
  return (
    <span className={`rounded-lg px-2.5 py-1 font-mono text-sm font-semibold tabular-nums ${tone} ${frac <= 0.1 ? 'motion-safe:animate-pulse' : ''}`}
      aria-label="Time remaining in this section">
      {String(m).padStart(2, '0')}:{String(s).padStart(2, '0')}
    </span>
  );
}

function PhotoStrip({ photos, onRemove, disabled }) {
  if (!photos.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {photos.map((ph, i) => (
        <div key={ph.imageId || i} className="relative h-24 w-24 overflow-hidden rounded-lg border border-ink-200 bg-ink-50">
          <img src={ph.preview} alt={`Attached photo ${i + 1}`} className="h-full w-full object-cover" />
          {!disabled && (
            <button type="button" onClick={() => onRemove(i)} aria-label="Remove photo"
              className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-ink-600 shadow hover:text-fail-600">
              <XIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export default function TakeOpenAnswers() {
  useSeo({ title: 'Assessment in progress', description: 'Your assessment is in progress.', noindex: true });

  const { id } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();

  const sessionId = state?.sessionId || sessionStorage.getItem(`session_${id}`);
  const assessment = state?.assessment || (() => {
    try { return JSON.parse(sessionStorage.getItem(`assessment_${id}`)); } catch { return null; }
  })();

  const [phase, setPhase] = useState(PHASE.LOADING);
  const [topicIndex, setTopicIndex] = useState(Number.isInteger(state?.topicIndex) ? state.topicIndex : 0);
  const [data, setData] = useState(null);
  const [current, setCurrent] = useState(0);
  // One entry per question / case: { text, photos: [{ imageId, preview }] }
  const [answers, setAnswers] = useState([]);
  const [startedAt, setStartedAt] = useState(Date.now());
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [windowClosed, setWindowClosed] = useState(false);
  const [cameraStatus, setCameraStatus] = useState('starting');
  const submittingRef = useRef(false);
  const answersRef = useRef([]);
  answersRef.current = answers;

  const cameraBlocking =
    assessment?.cameraEnabled !== false
    && cameraStatus !== 'live' && cameraStatus !== 'starting' && cameraStatus !== 'disabled';

  const draftKey = (idx) => `answers_${id}_${idx}`;

  useEffect(() => {
    if (!sessionId || !assessment) { navigate('/'); return; }
    loadTopic(topicIndex);
  }, []);

  // Keep a draft of the text (photo previews are not worth the storage).
  useEffect(() => {
    if (phase !== PHASE.ANSWER) return;
    try {
      sessionStorage.setItem(draftKey(topicIndex), JSON.stringify({
        startedAt,
        answers: answers.map(a => ({ text: a.text, photos: a.photos.map(p => ({ imageId: p.imageId })) })),
      }));
    } catch { /* storage full - the answers are still in memory */ }
  }, [answers, phase]);

  async function loadTopic(idx) {
    setPhase(PHASE.LOADING);
    try {
      const res = await candidateAPI.getQuestions(id, sessionId, idx);
      const items = res.type === 'case' ? res.cases : res.questions;
      let saved = null;
      try { saved = JSON.parse(sessionStorage.getItem(draftKey(idx))); } catch { saved = null; }
      setData(res);
      setTopicIndex(idx);
      setCurrent(0);
      setAnswers(items.map((_, i) => ({
        text: saved?.answers?.[i]?.text || '',
        photos: (saved?.answers?.[i]?.photos || []).map(p => ({ imageId: p.imageId, preview: '' })),
      })));
      setStartedAt(saved?.startedAt || Date.now());
      setPhase(PHASE.ANSWER);
    } catch (err) {
      if (err.response?.data?.code === 'WINDOW_CLOSED') return finish(true);
      setError(err.response?.data?.error || 'Failed to load the questions');
      setPhase(PHASE.ERROR);
    }
  }

  function finish(closed = false) {
    sessionStorage.removeItem(`session_${id}`);
    sessionStorage.removeItem(`assessment_${id}`);
    setWindowClosed(closed);
    setPhase(PHASE.FINAL);
  }

  const setText = (text) => setAnswers(prev => prev.map((a, i) => (i === current ? { ...a, text } : a)));

  async function addPhotos(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setPhotoError('');
    const room = (data.maxImages || 3) - (answers[current]?.photos.length || 0);
    if (room <= 0) return setPhotoError(`You can attach up to ${data.maxImages || 3} photos to each case.`);
    setUploading(true);
    const target = current;
    try {
      for (const file of files.slice(0, room)) {
        // eslint-disable-next-line no-await-in-loop
        const dataUrl = await shrinkPhoto(file);
        // eslint-disable-next-line no-await-in-loop
        const { imageId } = await candidateAPI.uploadAnswerImage(id, sessionId, topicIndex, dataUrl);
        setAnswers(prev => prev.map((a, i) => (i === target ? { ...a, photos: [...a.photos, { imageId, preview: dataUrl }] } : a)));
      }
      if (files.length > room) setPhotoError(`Only ${data.maxImages || 3} photos per case - the rest were not added.`);
    } catch (err) {
      setPhotoError(err.response?.data?.error || err.message || 'That photo could not be uploaded.');
    } finally {
      setUploading(false);
    }
  }

  const removePhoto = (n) => setAnswers(prev => prev.map((a, i) => (
    i === current ? { ...a, photos: a.photos.filter((_, j) => j !== n) } : a
  )));

  async function submit() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const payload = answersRef.current.map(a => ({ text: a.text, imageIds: a.photos.map(p => p.imageId).filter(Boolean) }));
      await candidateAPI.submitOpenAnswers(id, sessionId, topicIndex, payload);
      sessionStorage.removeItem(draftKey(topicIndex));
      const nextIdx = topicIndex + 1;
      const next = assessment.topics[nextIdx];
      if (!next) return finish(false);
      if (next.type === 'case' || next.type === 'written') {
        await loadTopic(nextIdx);
      } else {
        navigate(topicRoute(id, next), { replace: true, state: { sessionId, assessment, topicIndex: nextIdx } });
      }
    } catch (err) {
      if (err.response?.data?.code === 'WINDOW_CLOSED') return finish(true);
      setError(err.response?.data?.error || 'Failed to submit your answers');
      setPhase(PHASE.ERROR);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (!sessionId || !assessment) return null;
  const role = formatRole(assessment.position);
  const totalTopics = assessment.topics.length;

  if (phase === PHASE.LOADING) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-paper">
        <Spinner size="lg" />
        <p className="text-sm text-ink-500">Loading the next section…</p>
      </div>
    );
  }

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

  if (phase === PHASE.FINAL) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-4 py-10">
        <div className="card w-full max-w-md text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-pass-50 text-pass-600">
            <CheckIcon className="h-7 w-7" />
          </div>
          <h1 className="font-display text-2xl font-semibold text-ink-900">{windowClosed ? 'Time is up' : 'Assessment submitted'}</h1>
          <p className="mt-2 text-sm text-ink-600">
            {windowClosed
              ? `The scheduled window for the ${role} assessment has closed. Everything you submitted before it closed has been saved.`
              : `Thanks for completing the ${role} assessment. Your answers have been recorded.`}
          </p>
          <div className="alert alert-info mt-5 text-left">
            <span>The recruiter reviews your submission and follows up with the outcome - scores are not shown here. You can close this page now.</span>
          </div>
          <p className="mt-4 text-xs text-ink-400">{brand.name}</p>
        </div>
      </div>
    );
  }

  const isCase = data.type === 'case';
  const items = isCase ? data.cases : data.questions;
  const item = items[current];
  const answer = answers[current] || { text: '', photos: [] };
  const totalSeconds = isCase ? (data.timeLimit || 1800) : (data.timePerQuestion || 300) * items.length;
  const isLastTopic = topicIndex >= totalTopics - 1;

  return (
    <div className="flex min-h-screen flex-col bg-paper">
      {sessionId && (
        <ProctorCam
          assessmentId={id}
          sessionId={sessionId}
          cameraEnabled={assessment.cameraEnabled !== false}
          requireCamera={assessment.cameraEnabled !== false}
          onStatusChange={setCameraStatus}
        />
      )}

      <header className="sticky top-0 z-30 border-b border-ink-100 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          <LogoMark className="hidden h-8 flex-shrink-0 sm:block" alt={brand.name} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink-900">
              {data.topicName}
              <span className="ml-2 text-xs font-normal text-ink-400">
                {isCase ? 'Case study' : 'Written answers'}{totalTopics > 1 ? ` · Topic ${topicIndex + 1} of ${totalTopics}` : ''}
              </span>
            </p>
            <p className="truncate text-2xs uppercase tracking-eyebrow text-ink-300">{role}</p>
          </div>
          <Countdown key={topicIndex} totalSeconds={totalSeconds} startedAt={startedAt} paused={cameraBlocking} onExpire={submit} />
          <button type="button" onClick={submit} disabled={submitting || uploading} className="btn-primary btn-sm">
            {submitting ? <><Spinner size="xs" tone="white" /> Submitting…</> : <>{isLastTopic ? 'Finish' : 'Submit section'} <ArrowRightIcon /></>}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        {items.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label={isCase ? 'Case studies' : 'Questions'}>
            {items.map((_, i) => {
              const done = words(answers[i]?.text) > 0 || answers[i]?.photos.length > 0;
              return (
                <button key={i} type="button" role="tab" aria-selected={i === current} onClick={() => setCurrent(i)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    i === current ? 'bg-cobalt-600 text-white' : done ? 'bg-cobalt-50 text-cobalt-700 ring-1 ring-cobalt-200' : 'bg-white text-ink-500 ring-1 ring-ink-200 hover:text-ink-800'
                  }`}>
                  {isCase ? `Case ${i + 1}` : `Q${i + 1}`}{done ? ' ✓' : ''}
                </button>
              );
            })}
          </div>
        )}

        <div className={isCase ? 'grid gap-5 lg:grid-cols-2' : ''}>
          {isCase ? (
            <section className="card p-5">
              <p className="eyebrow mb-1">Case {current + 1} of {items.length}</p>
              <h2 className="font-display text-lg font-semibold text-ink-900">{item.title}</h2>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-ink-700">{item.scenario}</p>
              <h3 className="mt-5 text-sm font-semibold text-ink-900">Your tasks</h3>
              <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-ink-700">
                {item.tasks.map((t, i) => <li key={i}>{t}</li>)}
              </ol>
            </section>
          ) : (
            <section className="mb-4">
              <p className="eyebrow mb-1">Question {current + 1} of {items.length}</p>
              <h2 className="whitespace-pre-wrap text-base font-medium leading-relaxed text-ink-900">{item.question}</h2>
            </section>
          )}

          <section className={isCase ? 'card flex flex-col p-5' : 'card p-5'}>
            <label htmlFor="answer" className="mb-2 text-sm font-semibold text-ink-800">Your answer</label>
            <textarea
              id="answer"
              value={answer.text}
              onChange={e => setText(e.target.value)}
              disabled={submitting}
              rows={isCase ? 14 : 10}
              maxLength={12000}
              placeholder={isCase ? 'Work through each task - your plan, your reasoning, the numbers you would use.' : 'Answer in your own words.'}
              className="input min-h-[12rem] flex-1 resize-y text-sm leading-relaxed"
            />
            <div className="mt-1.5 flex items-center justify-between text-xs text-ink-400">
              <span>{words(answer.text)} words</span>
              {items.length > 1 && current < items.length - 1 && (
                <button type="button" onClick={() => setCurrent(c => c + 1)} className="font-medium text-cobalt-600 hover:underline">
                  Next {isCase ? 'case' : 'question'} →
                </button>
              )}
            </div>

            {isCase && (
              <div className="mt-4 border-t border-ink-100 pt-4">
                <label className={`btn-secondary btn-sm inline-flex cursor-pointer items-center gap-1.5 ${uploading || submitting ? 'pointer-events-none opacity-50' : ''}`}>
                  <input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={addPhotos} disabled={uploading || submitting} />
                  {uploading ? <Spinner size="xs" /> : <CameraIcon className="h-4 w-4" />}
                  {uploading ? 'Uploading…' : 'Attach photo of your plan'}
                </label>
                <span className="ml-2 text-xs text-ink-400">Optional · up to {data.maxImages || 3}</span>
                {photoError && <p className="mt-2 text-xs text-fail-600">{photoError}</p>}
                <PhotoStrip
                  photos={answer.photos.filter(p => p.preview)}
                  onRemove={(n) => removePhoto(answer.photos.findIndex(p => p === answer.photos.filter(x => x.preview)[n]))}
                  disabled={submitting}
                />
                {answer.photos.some(p => !p.preview) && (
                  <p className="mt-2 text-xs text-ink-500">
                    {answer.photos.filter(p => !p.preview).length} photo(s) attached before the page reloaded.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
