import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo.js';
import { candidateOfferAPI } from '../../api.js';
import { AlertIcon, CheckIcon, Spinner, XIcon } from '../../components/ui/index.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';

function DetailRow({ label, value }) {
  if (!value) return null;
  return (
    <div className="flex justify-between py-2 border-b border-ink-100 text-sm">
      <span className="text-ink-500">{label}</span>
      <span className="font-medium text-ink-900 text-right">{value}</span>
    </div>
  );
}

function DrawPad({ onChange }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const [hasDrawn, setHasDrawn] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, []);

  function pos(e) {
    const rect = canvasRef.current.getBoundingClientRect();
    const touch = e.touches?.[0];
    const clientX = touch ? touch.clientX : e.clientX;
    const clientY = touch ? touch.clientY : e.clientY;
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  function start(e) {
    e.preventDefault();
    drawing.current = true;
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = pos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }
  function move(e) {
    if (!drawing.current) return;
    e.preventDefault();
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = pos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasDrawn(true);
  }
  function end() {
    if (!drawing.current) return;
    drawing.current = false;
    if (hasDrawn) onChange(canvasRef.current.toDataURL('image/png'));
  }
  function clear() {
    const canvas = canvasRef.current;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
    onChange('');
  }

  return (
    <div>
      <canvas
        ref={canvasRef}
        width={460}
        height={140}
        className="w-full border border-ink-300 rounded-lg bg-white touch-none cursor-crosshair"
        onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end}
        onTouchStart={start} onTouchMove={move} onTouchEnd={end}
      />
      <button type="button" onClick={clear} className="text-xs text-ink-500 hover:text-ink-700 mt-1">Clear signature</button>
    </div>
  );
}

export default function CandidateOffer() {
  // Reached from a private emailed link, so it is never indexable.
  useSeo({ title: "Your offer letter", description: "Review and sign your offer letter.", noindex: true });

  const { id } = useParams();
  const [offer, setOffer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [mode, setMode] = useState('type'); // 'type' | 'draw'
  const [typed, setTyped] = useState('');
  const [drawn, setDrawn] = useState('');
  const [fullName, setFullName] = useState('');
  const [agree, setAgree] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // ── Identity ──
  // The server refuses a signature until the invited address has proved it is
  // reachable. 'idle' → 'sent' → 'verified'; only the last one can sign.
  const [verifyStage, setVerifyStage] = useState('idle');
  const [verifyEmail, setVerifyEmail] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [verifyNote, setVerifyNote] = useState('');
  const [actionError, setActionError] = useState('');
  // Declining is irreversible for the candidate, so it asks first - in the
  // product's own dialog rather than window.confirm(), which on a phone is an
  // unlabelled system sheet that does not say who is asking.
  const [confirmingDecline, setConfirmingDecline] = useState(false);
  // A logo that fails to load falls back to the initials badge shown before logos existed.
  const [logoFailed, setLogoFailed] = useState(false);

  function load() {
    candidateOfferAPI.get(id)
      .then(o => { setOffer(o); setFullName(o.candidateName || ''); setTyped(o.candidateName || ''); })
      .catch(() => setError('Offer not found or link is invalid.'))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  async function requestCode() {
    setVerifyError('');
    setVerifyNote('');
    const email = verifyEmail.trim();
    if (!email) { setVerifyError('Enter the email address this offer was sent to.'); return; }

    setVerifyBusy(true);
    try {
      await candidateOfferAPI.requestOtp(id, email);
      setVerifyStage('sent');
      // Deliberately non-committal: the server answers the same whether or not
      // the address matched, so this must not claim the code is on its way to
      // an address that was never on the offer.
      setVerifyNote('If that address matches this offer, a 6-digit code is on its way.');
    } catch (err) {
      setVerifyError(err.response?.data?.error || 'Could not send a code. Try again.');
    } finally {
      setVerifyBusy(false);
    }
  }

  async function submitCode() {
    setVerifyError('');
    const code = verifyCode.trim();
    if (!code) { setVerifyError('Enter the code from your email.'); return; }

    setVerifyBusy(true);
    try {
      await candidateOfferAPI.verifyOtp(id, verifyEmail.trim(), code);
      setVerifyStage('verified');
      setVerifyNote('');
    } catch (err) {
      setVerifyError(err.response?.data?.error || 'That code is not correct.');
    } finally {
      setVerifyBusy(false);
    }
  }

  async function handleSign() {
    setActionError('');
    const signatureValue = mode === 'draw' ? drawn : typed;
    if (!signatureValue || !fullName.trim() || !agree) {
      setActionError('Please complete your signature, name, and consent to continue.');
      return;
    }
    if (verifyStage !== 'verified') {
      setActionError('Verify your email first - the code confirms it is really you signing.');
      return;
    }
    setSubmitting(true);
    try {
      await candidateOfferAPI.sign(id, { signatureType: mode, signatureValue, fullName: fullName.trim() });
      load();
    } catch (err) {
      setActionError(err.response?.data?.error || 'Failed to sign offer');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDecline() {
    setSubmitting(true);
    try {
      await candidateOfferAPI.decline(id);
      setConfirmingDecline(false);
      load();
    } catch (err) {
      setActionError(err.response?.data?.error || 'Failed to decline');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-4">
        <div className="card w-full max-w-md text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-fail-50 text-fail-600">
            <AlertIcon className="h-7 w-7" />
          </div>
          <h2 className="font-display text-xl font-semibold text-ink-900">This link is not valid</h2>
          <p className="mt-2 text-sm text-ink-500">{error}</p>
        </div>
      </div>
    );
  }

  const signed = offer.status === 'signed';
  const declined = offer.status === 'declined';

  return (
    <div className="min-h-screen bg-gradient-to-b from-cobalt-50 to-paper px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Header */}
        <div className="card text-center">
          {offer.logo && !logoFailed ? (
            <img
              src={candidateOfferAPI.logoUrl(id, offer.logo.version)}
              alt={offer.companyName ? `${offer.companyName} logo` : 'Company logo'}
              onError={() => setLogoFailed(true)}
              className="block mx-auto mb-4 max-h-16 max-w-[240px] object-contain"
            />
          ) : (
            <div className="w-14 h-14 bg-cobalt-600 rounded-xl flex items-center justify-center text-white font-bold text-xl mx-auto mb-4">
              {(offer.companyName || 'H').slice(0, 2).toUpperCase()}
            </div>
          )}
          <h1 className="text-2xl font-bold text-ink-900">Offer of Employment</h1>
          <p className="text-ink-500 text-sm">{offer.companyName}</p>
        </div>

        {/* Status banners */}
        {signed && (
          <div className="alert alert-success">
            <CheckIcon className="mt-0.5 h-4 w-4" />
            <div>
              <p className="font-medium">Offer accepted &amp; signed</p>
              <p className="opacity-90">Signed on {new Date(offer.signature.signedAt).toLocaleString()}.</p>
            </div>
          </div>
        )}
        {declined && (
          <div className="alert alert-error">
            <XIcon className="mt-0.5 h-4 w-4" />
            <p className="font-medium">Offer declined</p>
          </div>
        )}

        {/* Offer letter */}
        <div className="card">
          <p className="text-ink-700 mb-4">Dear <strong>{offer.candidateName}</strong>,</p>
          <p className="text-ink-700 mb-4">
            We are delighted to offer you the position of <strong>{offer.position}</strong> at{' '}
            <strong>{offer.companyName}</strong>. Please review the details below.
          </p>

          <div className="mb-4">
            <DetailRow label="Position" value={offer.position} />
            <DetailRow label="Employment type" value={offer.employmentType} />
            <DetailRow label="Compensation" value={offer.salary} />
            <DetailRow label="Start date" value={offer.startDate} />
            <DetailRow label="Location" value={offer.location} />
          </div>

          {offer.customMessage && (
            <p className="text-ink-700 mb-4 whitespace-pre-line bg-ink-50 border border-ink-100 rounded-lg p-3 text-sm">
              {offer.customMessage}
            </p>
          )}

          <p className="text-ink-700">Sincerely,</p>
          <p className="font-semibold text-ink-900">{offer.recruiterName}</p>

          <a
            href={candidateOfferAPI.pdfUrl(id)}
            target="_blank" rel="noreferrer"
            className="inline-block mt-4 text-sm text-cobalt-600 hover:underline"
          >
            Download PDF {signed ? '(signed)' : ''}
          </a>
        </div>

        {/* Signature block */}
        {!signed && !declined && (
          <div className="card space-y-4">
            <h2 className="font-semibold text-ink-900">Sign to Accept</h2>

            <div className="flex gap-1 bg-ink-100 rounded-lg p-1 w-fit">
              {['type', 'draw'].map(m => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`px-4 py-1.5 text-sm rounded-md capitalize transition-colors ${mode === m ? 'bg-white shadow-sm text-ink-900 font-medium' : 'text-ink-500'}`}
                >
                  {m === 'type' ? 'Type' : 'Draw'}
                </button>
              ))}
            </div>

            {mode === 'type' ? (
              <div>
                <label className="label">Type your signature</label>
                <input
                  value={typed}
                  onChange={e => setTyped(e.target.value)}
                  className="input text-2xl"
                  style={{ fontFamily: 'cursive' }}
                  placeholder="Your name"
                />
              </div>
            ) : (
              <div>
                <label className="label">Draw your signature</label>
                <DrawPad onChange={setDrawn} />
              </div>
            )}

            <div>
              <label className="label">Full legal name</label>
              <input value={fullName} onChange={e => setFullName(e.target.value)} className="input" placeholder="Your full name" />
            </div>

            <label className="flex items-start gap-2 text-sm text-ink-600">
              <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-0.5" />
              <span>I agree that my electronic signature is the legal equivalent of my handwritten signature, and I accept the terms of this offer.</span>
            </label>

            {/* ── Identity ──
                Reading this page needs only the link. Signing needs proof the
                person doing it is the candidate the offer was sent to: anyone
                who was forwarded the link could otherwise produce a signature
                that looks exactly like a real one. The server enforces this;
                this step is how the candidate satisfies it. */}
            <div className="rounded-lg border border-ink-200 bg-ink-50/60 p-4">
              {verifyStage === 'verified' ? (
                <p className="flex items-center gap-2 text-sm font-medium text-pass-700">
                  <span aria-hidden="true">✓</span> Email verified - you can sign below.
                </p>
              ) : (
                <>
                  <p className="text-sm font-semibold text-ink-900">Confirm it is you</p>
                  <p className="mt-1 text-sm text-ink-600 text-pretty">
                    A signature is binding, so we send a short code to the address this offer was
                    issued to before accepting one.
                  </p>

                  {verifyStage === 'idle' ? (
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <input
                        type="email"
                        value={verifyEmail}
                        onChange={e => setVerifyEmail(e.target.value)}
                        className="input flex-1"
                        placeholder="The email this offer was sent to"
                        autoComplete="email"
                      />
                      <button
                        type="button"
                        onClick={requestCode}
                        disabled={verifyBusy}
                        className="btn-secondary whitespace-nowrap"
                      >
                        {verifyBusy ? 'Sending…' : 'Send code'}
                      </button>
                    </div>
                  ) : (
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <input
                        value={verifyCode}
                        onChange={e => setVerifyCode(e.target.value)}
                        className="input flex-1 font-mono tracking-[0.3em]"
                        placeholder="6-digit code"
                        inputMode="numeric"
                        maxLength={6}
                        autoComplete="one-time-code"
                      />
                      <button
                        type="button"
                        onClick={submitCode}
                        disabled={verifyBusy}
                        className="btn-secondary whitespace-nowrap"
                      >
                        {verifyBusy ? 'Checking…' : 'Verify'}
                      </button>
                      <button
                        type="button"
                        onClick={requestCode}
                        disabled={verifyBusy}
                        className="btn-ghost whitespace-nowrap text-xs"
                      >
                        Resend
                      </button>
                    </div>
                  )}

                  {verifyNote && <p className="mt-2 text-xs text-ink-500 text-pretty">{verifyNote}</p>}
                  {verifyError && <p className="field-error mt-2" role="alert">{verifyError}</p>}
                </>
              )}
            </div>

            {actionError && <p className="field-error" role="alert">{actionError}</p>}

            <div className="flex gap-3">
              <button
                onClick={handleSign}
                disabled={submitting || verifyStage !== 'verified'}
                title={verifyStage !== 'verified' ? 'Verify your email first' : ''}
                className="btn-primary flex-1 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submitting ? 'Submitting...' : 'Accept & Sign'}
              </button>
              <button
                onClick={() => setConfirmingDecline(true)}
                disabled={submitting || verifyStage !== 'verified'}
                title={verifyStage !== 'verified' ? 'Verify your email first' : ''}
                className="btn-secondary disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {confirmingDecline && (
          <ConfirmDialog
            title="Decline this offer?"
            confirmLabel={submitting ? 'Declining…' : 'Decline offer'}
            cancelLabel="Keep it open"
            loading={submitting}
            onCancel={() => setConfirmingDecline(false)}
            onConfirm={handleDecline}
          >
            <p className="text-sm text-ink-600 text-pretty">
              The hiring team is told straight away and this link stops working. If you change your
              mind afterwards you will need them to send a new offer.
            </p>
          </ConfirmDialog>
        )}
      </div>
    </div>
  );
}
