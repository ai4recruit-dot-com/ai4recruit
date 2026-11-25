import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo.js';
import { requestCameraStream, cameraFailure } from '../../lib/camera.js';
import { candidateAPI } from '../../api.js';
import {
  AlertIcon,
  ArrowRightIcon,
  CameraIcon,
  CameraOffIcon,
  CheckIcon,
  ClockIcon,
  CodeIcon,
  FileTextIcon,
  ListIcon,
  LogoMark,
  MailIcon,
  Modal,
  ShieldIcon,
  Spinner,
  WifiIcon,
  WindowIcon,
} from '../../components/ui/index.jsx';
import { brand } from '../../config/brand.js';
import {
  assessmentKindLabel,
  buildInstructions,
  formatDuration,
  pluralize,
  summarizeAssessment,
  topicPace,
} from '../../lib/assessmentInfo.js';

/* The instruction list names a glyph; this resolves it to a real icon so no
   copy depends on emoji rendering across devices. */
const INSTRUCTION_ICONS = {
  alert: AlertIcon,
  shield: ShieldIcon,
  clock: ClockIcon,
  camera: CameraIcon,
  code: CodeIcon,
  list: ListIcon,
  wifi: WifiIcon,
  window: WindowIcon,
};

/* Violet is reserved for AI surfaces in this design system, so the tiles stay
   on the neutral scale and lean on an icon rather than colour for distinction. */
function StatTile({ icon: Icon, value, label }) {
  return (
    <div className="rounded-lg border border-ink-100 bg-ink-50 px-2 py-3 text-center">
      <Icon className="mx-auto mb-1 h-4 w-4 text-cobalt-600" />
      <p className="font-display text-xl font-semibold leading-tight tabular-nums text-ink-900">{value}</p>
      <p className="mt-0.5 text-2xs uppercase tracking-eyebrow text-ink-500">{label}</p>
    </div>
  );
}

/** Where the candidate is in the start flow. Steps that don't apply to this
    assessment (the camera check, when proctoring is off) are never shown. */
function Steps({ steps, current }) {
  const activeIndex = steps.findIndex(s => s.id === current);
  return (
    <div>
      <ol className="flex items-center gap-2" aria-label="Progress">
        {steps.map((step, i) => {
          const done = i < activeIndex;
          const active = i === activeIndex;
          return (
            <li key={step.id} className="min-w-0 flex-1" aria-current={active ? 'step' : undefined}>
              <div
                className={`h-1 rounded-full transition-colors ${
                  done ? 'bg-cobalt-600' : active ? 'bg-cobalt-400' : 'bg-ink-100'
                }`}
              />
              <p
                className={`mt-1.5 hidden truncate text-2xs uppercase tracking-eyebrow sm:block ${
                  active ? 'font-medium text-cobalt-700' : done ? 'text-ink-500' : 'text-ink-300'
                }`}
              >
                {step.label}
              </p>
            </li>
          );
        })}
      </ol>
      {/* On a narrow screen four labels collide, so name only where you are. */}
      <p className="mt-2 text-2xs uppercase tracking-eyebrow text-cobalt-700 sm:hidden">
        Step {activeIndex + 1} of {steps.length} · {steps[activeIndex]?.label}
      </p>
    </div>
  );
}

/** Full-page message used for the expired / invalid / already-attempted states. */
function NoticeScreen({ tone = 'neutral', icon: Icon = AlertIcon, title, children }) {
  const tones = {
    neutral: 'bg-ink-50 text-ink-500',
    success: 'bg-pass-50 text-pass-600',
    warn: 'bg-warn-50 text-warn-600',
    error: 'bg-fail-50 text-fail-600',
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-paper px-4">
      <div className="card w-full max-w-md text-center">
        <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full ${tones[tone]}`}>
          <Icon className="h-7 w-7" />
        </div>
        <h2 className="font-display text-xl font-semibold text-ink-900">{title}</h2>
        <div className="mt-2 space-y-2 text-sm text-ink-500">{children}</div>
      </div>
    </div>
  );
}

export default function CandidateHome() {
  // Reached from a private emailed link, so it is never indexable.
  useSeo({ title: "Your assessment", description: "Start your technical assessment.", noindex: true });

  const { id } = useParams();
  const navigate = useNavigate();
  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Flow: 'instructions' -> 'details' -> 'otp' -> 'consent'
  const [step, setStep] = useState('instructions');
  const [agreed, setAgreed] = useState(false);
  const [agreeError, setAgreeError] = useState(false);
  const [otp, setOtp] = useState('');
  const [otpMsg, setOtpMsg] = useState('');
  const [otpError, setOtpError] = useState('');
  const [devMode, setDevMode] = useState(false);
  const [camReady, setCamReady] = useState(false);
  const [camError, setCamError] = useState('');
  // The structured version of the same failure: a title, what to do about it,
  // and whether trying again could possibly help.
  const [camFailure, setCamFailure] = useState(null);
  // Set when this email has already used its single attempt; drives a dedicated
  // "already completed / already attempted" screen instead of the start form.
  const [attempted, setAttempted] = useState(null); // { completed: boolean } | null

  // The consent step shows a live preview so the candidate can check framing
  // and lighting before the clock starts. The stream is released the moment we
  // leave this page - TakeAssessment acquires its own.
  const previewRef = useRef(null);
  const previewStreamRef = useRef(null);

  useEffect(() => {
    candidateAPI.getAssessment(id)
      .then(setAssessment)
      .catch(err =>
        setError(err.response?.data?.error || 'Assessment not found or link is invalid.')
      )
      .finally(() => setLoading(false));
  }, [id]);

  function stopPreview() {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach(t => t.stop());
      previewStreamRef.current = null;
    }
  }
  useEffect(() => stopPreview, []);

  function handleAgreeContinue() {
    if (!agreed) {
      setAgreeError(true); // shows the modal popup
      return;
    }
    setAgreeError(false);
    setStep('details');
  }

  async function handleRequestOtp(e) {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    setOtpError('');
    try {
      const res = await candidateAPI.requestOtp(id, email.trim());
      setDevMode(res.devMode);
      if (res.devCode) setOtp(res.devCode);
      setOtpMsg(
        res.sent
          ? `We sent a 6-digit code to ${email.trim()}. Enter it below.`
          : res.devCode
            ? 'Development mode - email is not configured, so your code has been filled in below. Just click Verify.'
            : 'Email delivery is not configured on this server. Ask the recruiter to enable email (RESEND_API_KEY) to receive a code.'
      );
      setStep('otp');
    } catch (err) {
      if (err.response?.data?.alreadyAttempted) {
        setAttempted({ completed: !!err.response.data.completed });
        return;
      }
      setOtpError(err.response?.data?.error || 'Failed to send verification code');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    if (!otp.trim()) return;
    setSubmitting(true);
    setOtpError('');
    try {
      await candidateAPI.verifyOtp(id, email.trim(), otp.trim());
      setStep('consent');
    } catch (err) {
      setOtpError(err.response?.data?.error || 'Incorrect code');
    } finally {
      setSubmitting(false);
    }
  }

  async function enableCamera() {
    setCamError('');
    setCamFailure(null);
    try {
      // facingMode 'user' via the shared helper: `{ video: true }` let Android
      // hand over the rear camera, which is no use for proctoring.
      const stream = await requestCameraStream();
      previewStreamRef.current = stream;
      setCamReady(true);
      // The <video> only exists once camReady flips, so attach on the next frame.
      requestAnimationFrame(() => {
        if (previewRef.current) {
          previewRef.current.srcObject = stream;
          previewRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      // The old code discarded the error and always said "allow access in your
      // browser, then try again". On a phone the usual causes are an insecure
      // origin or an email app's in-app browser - and in both of those no
      // prompt ever appears, so that advice describes a dialog that does not
      // exist. Which is precisely how it gets reported as "it never asks".
      const failure = cameraFailure(err);
      setCamFailure(failure);
      setCamError(`${failure.title}. ${failure.detail}`);
    }
  }

  async function handleStart(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const data = await candidateAPI.startSession(id, email.trim());
      sessionStorage.setItem(`session_${id}`, data.sessionId);
      sessionStorage.setItem(`assessment_${id}`, JSON.stringify(assessment));
      // Release the preview camera before the assessment claims its own.
      stopPreview();
      const firstTopic = assessment.topics[0];
      const route = firstTopic?.type === 'code' ? `/assess/${id}/code` : `/assess/${id}/take`;
      navigate(route, {
        state: { sessionId: data.sessionId, assessment, proctored: true },
      });
    } catch (err) {
      if (err.response?.data?.alreadyAttempted) {
        setAttempted({ completed: !!err.response.data.completed });
        setSubmitting(false);
        return;
      }
      setError(err.response?.data?.error || 'Failed to start assessment');
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-paper">
        <Spinner size="lg" />
        <p className="text-sm text-ink-500">Loading your assessment…</p>
      </div>
    );
  }

  if (attempted) {
    return (
      <NoticeScreen
        tone={attempted.completed ? 'success' : 'warn'}
        icon={attempted.completed ? CheckIcon : AlertIcon}
        title={attempted.completed ? 'Assessment already completed' : 'Assessment already attempted'}
      >
        <p>
          {attempted.completed
            ? 'Our records show this email has already completed this assessment. Each candidate may attempt it only once.'
            : 'This email has already started this assessment. It can only be attempted once.'}
        </p>
        <p className="text-ink-400">If you believe this is a mistake, please contact the recruiter.</p>
      </NoticeScreen>
    );
  }

  if (error) {
    const isExpired = error.toLowerCase().includes('expired');
    return (
      <NoticeScreen
        tone={isExpired ? 'warn' : 'error'}
        icon={isExpired ? ClockIcon : AlertIcon}
        title={isExpired ? 'This assessment link has expired' : 'This link is not valid'}
      >
        <p>{error}</p>
        <p className="text-ink-400">
          {isExpired
            ? 'Please contact the recruiter for a new invitation link.'
            : 'Check that you opened the most recent link from your invitation email.'}
        </p>
      </NoticeScreen>
    );
  }

  const s = summarizeAssessment(assessment);
  const instructions = buildInstructions(assessment);
  const steps = [
    { id: 'instructions', label: 'Instructions' },
    { id: 'details', label: 'Your email' },
    { id: 'otp', label: 'Verify' },
    ...(s.cameraOn ? [{ id: 'consent', label: 'Camera' }] : [{ id: 'consent', label: 'Start' }]),
  ];
  const tiles = [
    { icon: FileTextIcon, value: s.topicCount, label: pluralize(s.topicCount, 'Topic') },
    ...(s.hasMcq ? [{ icon: ListIcon, value: s.mcqCount, label: pluralize(s.mcqCount, 'Question') }] : []),
    ...(s.hasCode ? [{ icon: CodeIcon, value: s.codeCount, label: pluralize(s.codeCount, 'Challenge') }] : []),
    { icon: ClockIcon, value: formatDuration(s.totalSeconds), label: 'Total time' },
  ];
  const expiryDate = s.expiresAt ? new Date(s.expiresAt) : null;
  const expiryValid = expiryDate && !Number.isNaN(expiryDate.getTime());

  return (
    <div className="min-h-screen bg-paper">
      {/* A quiet band of colour behind the header rather than a full-page
          gradient, so the reading surface stays white and legible. */}
      <div className="bg-gradient-to-b from-cobalt-50 to-paper">
        <header className="mx-auto flex max-w-2xl items-center gap-2.5 px-4 pb-8 pt-8 sm:pt-10">
          <LogoMark className="h-8" alt={brand.name} />
          <div className="min-w-0">
            <p className="font-display text-sm font-semibold leading-tight text-ink-900">{brand.name}</p>
            <p className="text-2xs uppercase tracking-eyebrow text-ink-400">Assessment platform</p>
          </div>
        </header>
      </div>

      <main className="mx-auto -mt-4 max-w-2xl space-y-5 px-4 pb-16">
        {/* Role + at-a-glance shape of the assessment */}
        <section className="card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="eyebrow">{assessmentKindLabel(s)}</p>
              <h1 className="mt-1 font-display text-2xl font-semibold text-ink-900">{s.role}</h1>
              {s.experience && <p className="mt-1 text-sm text-ink-500">{s.experience}</p>}
            </div>
            <span
              className={`badge ${s.cameraOn ? 'badge-blue' : 'badge-neutral'} whitespace-nowrap`}
              title={s.cameraOn ? 'Your webcam is used for proctoring' : 'No webcam is used'}
            >
              {s.cameraOn ? <CameraIcon className="h-3.5 w-3.5" /> : <CameraOffIcon className="h-3.5 w-3.5" />}
              {s.cameraOn ? 'Camera on' : 'Camera off'}
            </span>
          </div>

          {/* Questions and coding challenges are counted separately - folding
              them into one "questions" figure misdescribes a mixed assessment. */}
          <div className={`mt-5 grid gap-2.5 ${tiles.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
            {tiles.map(tile => (
              <StatTile key={tile.label} icon={tile.icon} value={tile.value} label={tile.label} />
            ))}
          </div>

          <div className="mt-5">
            <p className="eyebrow mb-2">What you'll be tested on</p>
            <ul className="flex flex-wrap gap-2">
              {s.topics.map((t, i) => (
                <li
                  key={`${t.name}-${i}`}
                  className={`badge ${t.type === 'code' ? 'badge-blue' : 'badge-neutral'} py-1`}
                >
                  {t.type === 'code' ? <CodeIcon className="h-3.5 w-3.5" /> : <ListIcon className="h-3.5 w-3.5" />}
                  <span className="font-medium">{t.name}</span>
                  <span className="opacity-70">· {t.questionCount} {t.type === 'code' ? pluralize(t.questionCount, 'challenge') : 'Q'} · {topicPace(t)}</span>
                </li>
              ))}
            </ul>
          </div>

          {expiryValid && (
            <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-400">
              <ClockIcon className="h-3.5 w-3.5" />
              This link expires on {expiryDate.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            </p>
          )}

          {/* A scheduled sitting. Said here rather than only on the way in: a
              candidate who arrives early should be told when to come back, not
              be stopped at the last step with a refusal. */}
          {assessment.window?.configured && (
            <div
              className={`mt-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${
                assessment.window.state === 'open'
                  ? 'border-green-200 bg-green-50 text-green-800'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <ClockIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
              <div>
                {assessment.window.state === 'before' && (
                  <>
                    <p className="font-medium">This assessment has not opened yet</p>
                    <p className="mt-0.5">
                      It opens on{' '}
                      {new Date(assessment.window.opensAt).toLocaleString(undefined, {
                        dateStyle: 'medium', timeStyle: 'short',
                      })}
                      . Come back then - the link will work from that moment.
                    </p>
                  </>
                )}
                {assessment.window.state === 'open' && (
                  <>
                    <p className="font-medium">Open now - closes at{' '}
                      {new Date(assessment.window.closesAt).toLocaleString(undefined, {
                        dateStyle: 'medium', timeStyle: 'short',
                      })}
                    </p>
                    <p className="mt-0.5">
                      Start with enough time to finish. Whatever you have submitted when it closes is saved
                      and marked.
                    </p>
                  </>
                )}
                {assessment.window.state === 'closed' && (
                  <>
                    <p className="font-medium">This assessment has closed</p>
                    <p className="mt-0.5">
                      The window ended on{' '}
                      {new Date(assessment.window.closesAt).toLocaleString(undefined, {
                        dateStyle: 'medium', timeStyle: 'short',
                      })}
                      . Contact the recruiter if you think this is wrong.
                    </p>
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        {/* The flow itself */}
        <section className="card space-y-6">
          <Steps steps={steps} current={step} />

          {/* Step 0: instructions + required agreement */}
          {step === 'instructions' && (
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Before you begin - please read
                </h2>
                <p className="mt-0.5 text-sm text-ink-500">
                  These instructions describe this assessment specifically.
                </p>
              </div>

              <ul className="space-y-3">
                {instructions.map(item => {
                  const Icon = INSTRUCTION_ICONS[item.icon] || ListIcon;
                  const isWarning = item.id === 'single-attempt';
                  return (
                    <li
                      key={item.id}
                      className={`flex gap-3 rounded-lg border p-3.5 ${
                        isWarning ? 'border-warn-100 bg-warn-50' : 'border-ink-100 bg-ink-50/60'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md ${
                          isWarning ? 'bg-warn-100 text-warn-700' : 'bg-white text-cobalt-600 border border-ink-100'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className={`text-sm font-medium ${isWarning ? 'text-warn-700' : 'text-ink-900'}`}>
                          {item.title}
                        </p>
                        <p className={`mt-0.5 text-sm leading-relaxed ${isWarning ? 'text-warn-700/90' : 'text-ink-600'}`}>
                          {item.body}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {/* Whatever the recruiter typed in "Instructions for Candidates".
                  Kept visually distinct from the platform's own rules. */}
              {s.recruiterNote && (
                <div className="rounded-lg border border-cobalt-100 bg-cobalt-50 p-3.5">
                  <p className="flex items-center gap-1.5 text-2xs uppercase tracking-eyebrow text-cobalt-700">
                    <FileTextIcon className="h-3.5 w-3.5" />
                    A note from the recruiter
                  </p>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-cobalt-900">
                    {s.recruiterNote}
                  </p>
                </div>
              )}

              <label className="flex cursor-pointer select-none items-start gap-3 rounded-lg border border-ink-200 p-3.5 transition-colors hover:border-ink-300 hover:bg-ink-50/60">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={e => { setAgreed(e.target.checked); if (e.target.checked) setAgreeError(false); }}
                  className="mt-0.5 h-4 w-4 flex-shrink-0 accent-cobalt-600"
                />
                <span className="text-sm text-ink-700">
                  I have read and understood the instructions above
                  {assessment?.unlimitedAttempts
                    ? '. This is a demo assessment and can be taken as many times as you like.'
                    : `, and I understand this ${s.role} assessment can be attempted only once.`}
                </span>
              </label>

              <button type="button" onClick={handleAgreeContinue} className="btn-primary btn-lg w-full">
                Agree &amp; continue
                <ArrowRightIcon />
              </button>
            </div>
          )}

          {/* Popup shown if the candidate tries to continue without agreeing */}
          {agreeError && (
            <Modal
              title="Please confirm you've read the instructions"
              size="sm"
              onClose={() => setAgreeError(false)}
              footer={
                <button type="button" onClick={() => setAgreeError(false)} className="btn-primary">
                  Got it
                </button>
              }
            >
              <p className="text-sm text-ink-600">
                Tick the confirmation box below the instructions before starting.
                {assessment?.unlimitedAttempts
                  ? ' This is a demo assessment, so you can retake it whenever you want.'
                  : " This assessment can only be attempted once, so it matters that you've read them."}
              </p>
            </Modal>
          )}

          {/* Step 1: details */}
          {step === 'details' && (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-ink-900">Verify it's you</h2>
                <p className="mt-0.5 text-sm text-ink-500">
                  Enter the email address your invitation was sent to. We'll send a 6-digit code.
                </p>
              </div>
              <div>
                <label className="label" htmlFor="candidate-email">Email address</label>
                <input
                  id="candidate-email"
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className={`input ${otpError ? 'input-error' : ''}`}
                  required
                  autoFocus
                  autoComplete="email"
                />
              </div>
              {otpError && <p className="field-error" role="alert">{otpError}</p>}
              <button
                type="submit"
                disabled={submitting || !email.trim()}
                className="btn-primary btn-lg w-full"
              >
                {submitting ? <><Spinner size="xs" tone="white" /> Sending code…</> : <>Send verification code <ArrowRightIcon /></>}
              </button>
              <button
                type="button"
                onClick={() => setStep('instructions')}
                className="btn-ghost w-full"
              >
                Back to instructions
              </button>
            </form>
          )}

          {/* Step 2: OTP */}
          {step === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-ink-900">Enter your code</h2>
                <p className="mt-0.5 flex items-start gap-1.5 text-sm text-ink-500">
                  <MailIcon className="mt-0.5 h-4 w-4 text-ink-400" />
                  <span>{otpMsg}</span>
                </p>
                {devMode && (
                  <p className="mt-1 text-xs text-ink-400">
                    Development mode - no email provider is configured, so the code is filled in for you.
                  </p>
                )}
              </div>
              <div>
                <label className="label" htmlFor="candidate-otp">6-digit code</label>
                <input
                  id="candidate-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otp}
                  onChange={e => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  className={`input text-center font-mono text-2xl tracking-[0.4em] ${otpError ? 'input-error' : ''}`}
                  required
                  autoFocus
                />
              </div>
              {otpError && <p className="field-error" role="alert">{otpError}</p>}
              <button
                type="submit"
                disabled={submitting || otp.length !== 6}
                className="btn-primary btn-lg w-full"
              >
                {submitting ? <><Spinner size="xs" tone="white" /> Verifying…</> : <>Verify code <ArrowRightIcon /></>}
              </button>
              <button
                type="button"
                onClick={() => { setStep('details'); setOtp(''); setOtpError(''); }}
                className="btn-ghost w-full"
              >
                Use a different email
              </button>
            </form>
          )}

          {/* Step 3: camera consent (skipped entirely when the recruiter has camera proctoring off) */}
          {step === 'consent' && (
            <div className="space-y-4">
              <div className="alert alert-success">
                <CheckIcon className="mt-0.5 h-4 w-4" />
                <div>
                  <p className="font-medium">Email verified</p>
                  <p className="opacity-90">{email}</p>
                </div>
              </div>

              {!s.cameraOn ? (
                <>
                  <p className="text-sm text-ink-600">
                    You're ready to begin. No webcam is required for this assessment - the timer starts
                    as soon as you press start.
                  </p>
                  <button
                    type="button"
                    onClick={handleStart}
                    disabled={submitting}
                    className="btn-primary btn-lg w-full"
                  >
                    {submitting ? <><Spinner size="xs" tone="white" /> Starting…</> : <>Start assessment <ArrowRightIcon /></>}
                  </button>
                </>
              ) : !camReady ? (
                <>
                  <div>
                    <h2 className="font-display text-base font-semibold text-ink-900">One last step: your camera</h2>
                    <p className="mt-0.5 text-sm text-ink-500">
                      This assessment is webcam-proctored. Allow camera access to check your framing
                      before the timer starts.
                    </p>
                  </div>
                  <button type="button" onClick={enableCamera} className="btn-primary btn-lg w-full">
                    <CameraIcon /> Enable camera
                  </button>
                  {camFailure ? (
                    <div className="alert alert-error" role="alert">
                      <AlertIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="font-medium">{camFailure.title}</p>
                        <p className="mt-1 text-sm leading-relaxed opacity-90 text-pretty">
                          {camFailure.detail}
                        </p>
                        {camFailure.canRetry && (
                          <button
                            type="button"
                            onClick={enableCamera}
                            className="btn-secondary btn-sm mt-2.5"
                          >
                            Try again
                          </button>
                        )}
                      </div>
                    </div>
                  ) : camError ? (
                    <div className="alert alert-error" role="alert">
                      <AlertIcon className="mt-0.5 h-4 w-4" />
                      <span>{camError}</span>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="overflow-hidden rounded-lg border border-ink-200 bg-ink-900">
                    <video
                      ref={previewRef}
                      muted
                      playsInline
                      className="h-44 w-full object-cover"
                      aria-label="Camera preview"
                    />
                  </div>
                  <p className="text-sm text-ink-600">
                    Camera ready. Check that your face is centred and well lit - snapshots are captured
                    throughout the assessment.
                  </p>
                  <button
                    type="button"
                    onClick={handleStart}
                    disabled={submitting}
                    className="btn-primary btn-lg w-full"
                  >
                    {submitting ? <><Spinner size="xs" tone="white" /> Starting…</> : <>Start assessment <ArrowRightIcon /></>}
                  </button>
                </>
              )}
            </div>
          )}
        </section>

        <p className="text-center text-xs text-ink-400">
          Having trouble? Reply to your invitation email and the recruiter can help.
        </p>
      </main>
    </div>
  );
}
