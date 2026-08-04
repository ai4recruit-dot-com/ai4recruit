import { useCallback, useEffect, useRef, useState } from 'react';
import { candidateAPI } from '../api.js';

/**
 * ProctorCam — live webcam preview + integrity monitoring for a proctored
 * assessment. It reports (and warns the candidate about):
 *   - leaving the assessment: tab switch, window blur/minimise, fullscreen exit
 *   - copy / paste / right-click
 *   - camera issues: covered/dark camera, no person, more than one person
 * Every event is sent to the backend so the recruiter sees what happened and how
 * often. It never blocks the candidate — it only warns and records.
 */

const MESSAGES = {
  'tab-hidden': 'You switched tabs or minimised the window.',
  'window-blur': 'You moved away from the assessment window.',
  'fullscreen-exit': 'You left full screen.',
  copy: 'Copying is not permitted during the assessment.',
  paste: 'Pasting is not permitted during the assessment.',
  'right-click': 'Right-click is disabled during the assessment.',
  'no-face': 'No face detected — please stay visible to the camera.',
  'multiple-faces': 'More than one person is visible to the camera.',
  'camera-dark': 'Your camera is dark or covered.',
};

// Face-detection model weights, served from a CDN. If this fails to load the
// face checks are simply skipped — the rest of proctoring still works.
const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';

export default function ProctorCam({ assessmentId, sessionId }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const faceapiRef = useRef(null);
  const faceReadyRef = useRef(false);

  const [status, setStatus] = useState('starting'); // starting | live | denied
  const [flags, setFlags] = useState(0);
  const [warning, setWarning] = useState(null); // { type, message, ts }

  // Report a violation: warn the candidate, send the event, and attach an
  // evidence snapshot so the recruiter can see the moment.
  const reportViolation = useCallback((type) => {
    setFlags(f => f + 1);
    setWarning({ type, message: MESSAGES[type] || 'Integrity event recorded.', ts: Date.now() });
    candidateAPI.sendProctorData(assessmentId, sessionId, { event: { type } }).catch(() => {});
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video && canvas && video.readyState >= 2) {
      canvas.width = 320;
      canvas.height = 240;
      canvas.getContext('2d').drawImage(video, 0, 0, 320, 240);
      candidateAPI
        .sendProctorData(assessmentId, sessionId, { snapshot: canvas.toDataURL('image/jpeg', 0.5) })
        .catch(() => {});
    }
  }, [assessmentId, sessionId]);

  // Auto-dismiss the warning banner.
  useEffect(() => {
    if (!warning) return;
    const t = setTimeout(() => setWarning(null), 6000);
    return () => clearTimeout(t);
  }, [warning]);

  // Acquire the camera.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } });
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setStatus('live');
      } catch {
        setStatus('denied');
      }
    })();
    return () => {
      cancelled = true;
      if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    };
  }, []);

  // Load the face-detection model once (best effort).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const faceapi = await import('@vladmandic/face-api');
        await faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL);
        if (cancelled) return;
        faceapiRef.current = faceapi;
        faceReadyRef.current = true;
      } catch {
        // Face checks unavailable — behavioural + darkness checks still run.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Baseline snapshots every 20s for a visual record.
  useEffect(() => {
    if (status !== 'live') return;
    function snap() {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;
      canvas.width = 320;
      canvas.height = 240;
      canvas.getContext('2d').drawImage(video, 0, 0, 320, 240);
      candidateAPI
        .sendProctorData(assessmentId, sessionId, { snapshot: canvas.toDataURL('image/jpeg', 0.5) })
        .catch(() => {});
    }
    const t0 = setTimeout(snap, 3000);
    const iv = setInterval(snap, 20000);
    return () => { clearTimeout(t0); clearInterval(iv); };
  }, [status, assessmentId, sessionId]);

  // Camera analysis every 4s: darkness + face presence/count. Uses short streaks
  // so a brief glitch doesn't raise a flag, and reports once per episode.
  useEffect(() => {
    if (status !== 'live') return;
    const work = document.createElement('canvas');
    const state = { dark: false, noFace: false, multi: false };
    let darkStreak = 0, noFaceStreak = 0, multiStreak = 0;

    const iv = setInterval(async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;

      // Darkness / covered camera.
      work.width = 64; work.height = 48;
      const ctx = work.getContext('2d');
      ctx.drawImage(video, 0, 0, 64, 48);
      const { data } = ctx.getImageData(0, 0, 64, 48);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      const avg = sum / (data.length / 4);
      const isDark = avg < 22;
      darkStreak = isDark ? darkStreak + 1 : 0;
      if (darkStreak >= 2 && !state.dark) { state.dark = true; reportViolation('camera-dark'); }
      if (!isDark && state.dark) state.dark = false;

      // Face presence / count (only when the frame isn't dark and the model loaded).
      if (faceReadyRef.current && !isDark) {
        try {
          const faceapi = faceapiRef.current;
          const dets = await faceapi.detectAllFaces(
            video,
            new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 })
          );
          const n = dets.length;

          noFaceStreak = n === 0 ? noFaceStreak + 1 : 0;
          if (noFaceStreak >= 2 && !state.noFace) { state.noFace = true; reportViolation('no-face'); }
          if (n > 0 && state.noFace) state.noFace = false;

          multiStreak = n > 1 ? multiStreak + 1 : 0;
          if (multiStreak >= 2 && !state.multi) { state.multi = true; reportViolation('multiple-faces'); }
          if (n <= 1 && state.multi) state.multi = false;
        } catch {
          // ignore a failed frame
        }
      }
    }, 4000);
    return () => clearInterval(iv);
  }, [status, reportViolation]);

  // Behavioural events.
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) reportViolation('tab-hidden'); };
    // Only count a window blur that isn't already a tab-hidden (avoids double counting on minimise).
    const onBlur = () => { if (!document.hidden) reportViolation('window-blur'); };
    const onFullscreen = () => {
      if (document.fullscreenElement) window.__proctorWasFs = true;
      else if (window.__proctorWasFs) reportViolation('fullscreen-exit');
    };
    const onCopy = () => reportViolation('copy');
    const onPaste = () => reportViolation('paste');
    const onContext = () => reportViolation('right-click');

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('copy', onCopy);
    document.addEventListener('paste', onPaste);
    document.addEventListener('contextmenu', onContext);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('contextmenu', onContext);
    };
  }, [reportViolation]);

  return (
    <>
      {/* Candidate warning banner */}
      {warning && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] w-[90%] max-w-md">
          <div className="bg-red-600 text-white rounded-lg shadow-xl px-4 py-3 text-sm flex items-start gap-2.5">
            <span className="text-lg leading-none">⚠️</span>
            <div>
              <p className="font-semibold">Proctoring alert</p>
              <p className="text-red-50">{warning.message} This has been recorded.</p>
            </div>
          </div>
        </div>
      )}

      {/* Live camera widget */}
      <div className="fixed bottom-4 right-4 z-50">
        <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden w-40">
          <div className="relative bg-black">
            <video ref={videoRef} muted playsInline className="w-full h-28 object-cover" />
            <canvas ref={canvasRef} className="hidden" />
            <div className="absolute top-1 left-1 flex items-center gap-1">
              <span className={`w-2 h-2 rounded-full ${status === 'live' ? 'bg-red-500 animate-pulse' : 'bg-gray-400'}`} />
              <span className="text-[10px] text-white font-medium drop-shadow">
                {status === 'live' ? 'REC' : status === 'denied' ? 'No cam' : '...'}
              </span>
            </div>
          </div>
          <div className="px-2 py-1 text-[10px] text-gray-500 flex items-center justify-between">
            <span>Proctoring</span>
            {flags > 0 && <span className="text-amber-600 font-medium">{flags} flag{flags !== 1 ? 's' : ''}</span>}
          </div>
        </div>
      </div>
    </>
  );
}
