import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { candidateAPI } from '../api.js';
import { brand } from '../config/brand.js';

export default function CandidateHome() {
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
  // Set when this email has already used its single attempt; drives a dedicated
  // "already completed / already attempted" screen instead of the start form.
  const [attempted, setAttempted] = useState(null); // { completed: boolean } | null

  useEffect(() => {
    candidateAPI.getAssessment(id)
      .then(setAssessment)
      .catch(() => setError('Assessment not found or link is invalid.'))
      .finally(() => setLoading(false));
  }, [id]);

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
            ? 'Development mode — email is not configured, so your code has been filled in below. Just click Verify.'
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
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      // Stop immediately — TakeAssessment will re-acquire. This is just a consent check.
      stream.getTracks().forEach(t => t.stop());
      setCamReady(true);
    } catch {
      setCamError('Camera access is required for this proctored assessment. Please allow access and try again.');
    }
  }

  async function handleStart(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const data = await candidateAPI.startSession(id, email.trim());
      sessionStorage.setItem(`session_${id}`, data.sessionId);
      sessionStorage.setItem(`assessment_${id}`, JSON.stringify(assessment));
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
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin w-10 h-10 border-4 border-cobalt-600 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (attempted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-ink-50">
        <div className="card max-w-md w-full mx-4 text-center">
          <div className="text-5xl mb-4">{attempted.completed ? '✅' : '📝'}</div>
          <h2 className="text-xl font-semibold text-ink-800 mb-2">
            {attempted.completed ? 'Assessment Already Completed' : 'Assessment Already Attempted'}
          </h2>
          <p className="text-ink-500">
            {attempted.completed
              ? 'Our records show this email has already completed this assessment. Each candidate may attempt it only once.'
              : 'This email has already started this assessment. It can only be attempted once.'}
          </p>
          <p className="text-sm text-ink-400 mt-2">
            If you believe this is a mistake, please contact the recruiter.
          </p>
        </div>
      </div>
    );
  }

  if (error) {
    const isExpired = error.toLowerCase().includes('expired');
    return (
      <div className="min-h-screen flex items-center justify-center bg-ink-50">
        <div className="card max-w-md w-full mx-4 text-center">
          <div className="text-5xl mb-4">{isExpired ? '⏰' : '❌'}</div>
          <h2 className="text-xl font-semibold text-ink-800 mb-2">
            {isExpired ? 'Assessment Link Expired' : 'Invalid Link'}
          </h2>
          <p className="text-ink-500">{error}</p>
          {isExpired && <p className="text-sm text-ink-400 mt-2">Please contact the recruiter for a new link.</p>}
        </div>
      </div>
    );
  }

  // Each topic's real question/challenge count, not an assumed fixed size —
  // recruiters can set any count per skill.
  const totalQuestions = assessment.topics.reduce((sum, t) => sum + (t.questionCount || 0), 0);
  const totalTime = assessment.topics.reduce(
    (sum, t) => sum + (t.type === 'code' ? (t.timeLimit || 0) : t.timePerQuestion * (t.questionCount || 0)),
    0
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-cobalt-50 to-cobalt-100 flex items-center justify-center px-4">
      <div className="max-w-lg w-full space-y-6">
        {/* Header card */}
        <div className="card text-center">
          <div className="w-14 h-14 bg-cobalt-600 rounded-xl flex items-center justify-center text-white font-bold text-xl mx-auto mb-4">A</div>
          <h1 className="text-2xl font-bold text-ink-900 mb-1">{brand.name}</h1>
          <p className="text-ink-500 text-sm">Technical Assessment Platform</p>
        </div>

        {/* Assessment info */}
        <div className="card">
          <h2 className="text-xl font-bold text-ink-900 mb-1">{assessment.position}</h2>
          <p className="text-sm text-ink-500 mb-5">Technical Skills Assessment</p>

          <div className="grid grid-cols-3 gap-3 mb-6">
            <div className="text-center p-3 bg-cobalt-50 rounded-lg">
              <p className="text-2xl font-bold text-cobalt-700">{assessment.topics.length}</p>
              <p className="text-xs text-cobalt-600 mt-0.5">Topics</p>
            </div>
            <div className="text-center p-3 bg-purple-50 rounded-lg">
              <p className="text-2xl font-bold text-purple-700">{totalQuestions}</p>
              <p className="text-xs text-purple-600 mt-0.5">Questions</p>
            </div>
            <div className="text-center p-3 bg-green-50 rounded-lg">
              <p className="text-2xl font-bold text-green-700">{Math.ceil(totalTime / 60)}</p>
              <p className="text-xs text-green-600 mt-0.5">Max minutes</p>
            </div>
          </div>

          <div className="mb-5">
            <p className="text-sm font-medium text-ink-700 mb-2">Topics covered:</p>
            <div className="flex flex-wrap gap-2">
              {assessment.topics.map(t => (
                <span key={t.name} className={`text-xs px-3 py-1 rounded-full ${t.type === 'code' ? 'bg-purple-100 text-purple-700' : 'bg-ink-100 text-ink-600'}`}>
                  {t.name} · {t.type === 'code' ? `${Math.round((t.timeLimit || 2700) / 60)}min` : `${t.timePerQuestion}s/q`}
                  {t.type === 'code' && ' 💻'}
                </span>
              ))}
            </div>
          </div>

          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-700 mb-5">
            <strong>Proctored assessment:</strong> This test verifies your email with a one-time code
            {assessment.cameraEnabled !== false
              ? ' and requires webcam access. Your camera will capture periodic snapshots, track your head position, and tab-switching is monitored for integrity.'
              : ', and tab-switching is monitored for integrity.'}
            {' '}Each question is timed and auto-submits when time runs out.
          </div>

          {/* Step 0: instructions + required agreement */}
          {step === 'instructions' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-ink-200 bg-ink-50 p-4">
                <h3 className="font-semibold text-ink-900 mb-2">Instructions — please read carefully</h3>
                <ul className="list-disc pl-5 space-y-2 text-sm text-ink-700">
                  <li><strong>This assessment can be taken only once.</strong> Once you begin, you cannot restart or re-attempt it, so make sure you are ready before starting.</li>
                  <li>You will verify your email with a one-time code before you can begin.</li>
                  {assessment.cameraEnabled !== false ? (
                    <li>This is a <strong>proctored</strong> assessment: your webcam will capture periodic snapshots, track your head position, and tab-switching is monitored for integrity.</li>
                  ) : (
                    <li>This is a <strong>proctored</strong> assessment: tab-switching and copy/paste are monitored for integrity. A webcam is not required.</li>
                  )}
                  <li>Each question is <strong>timed</strong> and auto-submits when time runs out. You cannot return to a previous question.</li>
                  <li>Ensure a stable internet connection and a quiet environment before you start.</li>
                  <li>Do not refresh, close, or navigate away from the page during the assessment.</li>
                </ul>
              </div>

              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={e => { setAgreed(e.target.checked); if (e.target.checked) setAgreeError(false); }}
                  className="mt-1 h-4 w-4 flex-shrink-0"
                />
                <span className="text-sm text-ink-700">
                  I have read and understood the instructions above, and I understand this assessment can be attempted only once.
                </span>
              </label>

              <button
                type="button"
                onClick={handleAgreeContinue}
                className="btn-primary w-full py-3 text-base"
              >
                Agree &amp; Continue →
              </button>
            </div>
          )}

          {/* Popup shown if the candidate tries to continue without agreeing */}
          {agreeError && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
              onClick={() => setAgreeError(false)}
            >
              <div
                className="bg-white rounded-xl shadow-xl max-w-sm w-full p-6 text-center"
                onClick={e => e.stopPropagation()}
              >
                <div className="text-4xl mb-3">⚠️</div>
                <h3 className="text-lg font-semibold text-ink-900 mb-2">Please agree to continue</h3>
                <p className="text-sm text-ink-600 mb-5">
                  Kindly read the instructions and tick the box confirming you agree before starting the assessment.
                </p>
                <button
                  type="button"
                  onClick={() => setAgreeError(false)}
                  className="btn-primary w-full py-2.5"
                >
                  Got it
                </button>
              </div>
            </div>
          )}

          {/* Step 1: details */}
          {step === 'details' && (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div>
                <label className="label">Email Address *</label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="Enter the email your invitation was sent to"
                  className="input"
                  required
                  autoFocus
                />
              </div>
              {otpError && <p className="text-sm text-red-600">{otpError}</p>}
              <button
                type="submit"
                disabled={submitting || !email.trim()}
                className="btn-primary w-full py-3 text-base"
              >
                {submitting ? 'Sending code...' : 'Send verification code →'}
              </button>
            </form>
          )}

          {/* Step 2: OTP */}
          {step === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="p-3 bg-cobalt-50 border border-cobalt-200 rounded-lg text-sm text-cobalt-700">
                {otpMsg}
                {devMode && (
                  <p className="mt-1 text-xs text-cobalt-500">
                    (Development mode — no email provider is configured, so the code is filled in for you automatically.)
                  </p>
                )}
              </div>
              <div>
                <label className="label">6-digit code *</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otp}
                  onChange={e => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className="input tracking-widest text-center text-lg"
                  required
                  autoFocus
                />
              </div>
              {otpError && <p className="text-sm text-red-600">{otpError}</p>}
              <button
                type="submit"
                disabled={submitting || otp.length !== 6}
                className="btn-primary w-full py-3 text-base"
              >
                {submitting ? 'Verifying...' : 'Verify code →'}
              </button>
              <button
                type="button"
                onClick={() => { setStep('details'); setOtp(''); setOtpError(''); }}
                className="text-sm text-ink-500 hover:text-ink-700 w-full"
              >
                ← Use a different email
              </button>
            </form>
          )}

          {/* Step 3: camera consent (skipped entirely when the recruiter has camera proctoring off) */}
          {step === 'consent' && (
            <div className="space-y-4">
              {assessment.cameraEnabled === false ? (
                <>
                  <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
                    ✓ Email verified. You're ready to begin — no webcam is required for this assessment.
                  </div>
                  <button
                    type="button"
                    onClick={handleStart}
                    disabled={submitting}
                    className="btn-primary w-full py-3 text-base"
                  >
                    {submitting ? 'Starting...' : 'Start Assessment →'}
                  </button>
                </>
              ) : (
                <>
                  <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
                    ✓ Email verified. One last step: enable your webcam to begin.
                  </div>
                  {!camReady ? (
                    <>
                      <button type="button" onClick={enableCamera} className="btn-primary w-full py-3 text-base">
                        Enable Camera
                      </button>
                      {camError && <p className="text-sm text-red-600">{camError}</p>}
                    </>
                  ) : (
                    <>
                      <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
                        ✓ Camera ready. Snapshots will be captured during the test.
                      </div>
                      <button
                        type="button"
                        onClick={handleStart}
                        disabled={submitting}
                        className="btn-primary w-full py-3 text-base"
                      >
                        {submitting ? 'Starting...' : 'Start Assessment →'}
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
