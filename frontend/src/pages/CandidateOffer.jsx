import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { candidateOfferAPI } from '../api.js';

function DetailRow({ label, value }) {
  if (!value) return null;
  return (
    <div className="flex justify-between py-2 border-b border-gray-100 text-sm">
      <span className="text-gray-500">{label}</span>
      <span className="font-medium text-gray-900 text-right">{value}</span>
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
        className="w-full border border-gray-300 rounded-lg bg-white touch-none cursor-crosshair"
        onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end}
        onTouchStart={start} onTouchMove={move} onTouchEnd={end}
      />
      <button type="button" onClick={clear} className="text-xs text-gray-500 hover:text-gray-700 mt-1">Clear signature</button>
    </div>
  );
}

export default function CandidateOffer() {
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
  const [actionError, setActionError] = useState('');

  function load() {
    candidateOfferAPI.get(id)
      .then(o => { setOffer(o); setFullName(o.candidateName || ''); setTyped(o.candidateName || ''); })
      .catch(() => setError('Offer not found or link is invalid.'))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  async function handleSign() {
    setActionError('');
    const signatureValue = mode === 'draw' ? drawn : typed;
    if (!signatureValue || !fullName.trim() || !agree) {
      setActionError('Please complete your signature, name, and consent to continue.');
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
    if (!window.confirm('Are you sure you want to decline this offer?')) return;
    setSubmitting(true);
    try {
      await candidateOfferAPI.decline(id);
      load();
    } catch (err) {
      setActionError(err.response?.data?.error || 'Failed to decline');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="card max-w-md w-full mx-4 text-center">
          <div className="text-5xl mb-4">❌</div>
          <h2 className="text-xl font-semibold text-gray-800 mb-2">Invalid Link</h2>
          <p className="text-gray-500">{error}</p>
        </div>
      </div>
    );
  }

  const signed = offer.status === 'signed';
  const declined = offer.status === 'declined';

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 py-10 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Header */}
        <div className="card text-center">
          <div className="w-14 h-14 bg-blue-600 rounded-xl flex items-center justify-center text-white font-bold text-xl mx-auto mb-4">
            {(offer.companyName || 'H').slice(0, 2).toUpperCase()}
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Offer of Employment</h1>
          <p className="text-gray-500 text-sm">{offer.companyName}</p>
        </div>

        {/* Status banners */}
        {signed && (
          <div className="p-4 bg-green-50 border border-green-200 rounded-lg text-green-700 flex items-center gap-3">
            <span className="text-2xl">✅</span>
            <div>
              <strong>Offer accepted & signed.</strong>
              <p className="text-sm">Signed on {new Date(offer.signature.signedAt).toLocaleString()}.</p>
            </div>
          </div>
        )}
        {declined && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 flex items-center gap-3">
            <span className="text-2xl">✖</span>
            <div><strong>Offer declined.</strong></div>
          </div>
        )}

        {/* Offer letter */}
        <div className="card">
          <p className="text-gray-700 mb-4">Dear <strong>{offer.candidateName}</strong>,</p>
          <p className="text-gray-700 mb-4">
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
            <p className="text-gray-700 mb-4 whitespace-pre-line bg-gray-50 border border-gray-100 rounded-lg p-3 text-sm">
              {offer.customMessage}
            </p>
          )}

          <p className="text-gray-700">Sincerely,</p>
          <p className="font-semibold text-gray-900">{offer.recruiterName}</p>

          <a
            href={candidateOfferAPI.pdfUrl(id)}
            target="_blank" rel="noreferrer"
            className="inline-block mt-4 text-sm text-blue-600 hover:underline"
          >
            Download PDF {signed ? '(signed)' : ''}
          </a>
        </div>

        {/* Signature block */}
        {!signed && !declined && (
          <div className="card space-y-4">
            <h2 className="font-semibold text-gray-900">Sign to Accept</h2>

            <div className="flex gap-1 bg-gray-100 rounded-lg p-1 w-fit">
              {['type', 'draw'].map(m => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`px-4 py-1.5 text-sm rounded-md capitalize transition-colors ${mode === m ? 'bg-white shadow-sm text-gray-900 font-medium' : 'text-gray-500'}`}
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

            <label className="flex items-start gap-2 text-sm text-gray-600">
              <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-0.5" />
              <span>I agree that my electronic signature is the legal equivalent of my handwritten signature, and I accept the terms of this offer.</span>
            </label>

            {actionError && <p className="text-sm text-red-600">{actionError}</p>}

            <div className="flex gap-3">
              <button onClick={handleSign} disabled={submitting} className="btn-primary flex-1">
                {submitting ? 'Submitting...' : 'Accept & Sign'}
              </button>
              <button onClick={handleDecline} disabled={submitting} className="btn-secondary">
                Decline
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
