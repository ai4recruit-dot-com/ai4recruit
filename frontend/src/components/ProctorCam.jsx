import { useCallback, useEffect, useRef, useState } from 'react';
import { candidateAPI } from '../api.js';
import { AlertIcon } from './ui.jsx';

/**
 * ProctorCam — live webcam preview + integrity monitoring for a proctored
 * assessment. It reports (and warns the candidate about):
 *   - leaving the assessment: tab switch, window blur/minimise, fullscreen exit
 *   - copy / paste / right-click
 *   - camera issues: covered/dark camera, no person, more than one person
 *   - head position: a bounding box is drawn over the detected head and a
 *     rough estimate of where they're looking flags sustained deviation
 * Every event is sent to the backend so the recruiter sees what happened and how
 * often. It never blocks the candidate — it only warns and records.
 *
 * When `cameraEnabled` is false (recruiter turned camera proctoring off for this
 * assessment), the camera is never requested and nothing camera-related runs —
 * only the behavioural checks (tab switch, copy/paste, fullscreen) stay active.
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
  'head-deviation': 'Please face the camera directly — you are looking away too much.',
};

// Face-detection model weights, served from a CDN. If this fails to load the
// face checks are simply skipped — the rest of proctoring still works.
const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';

// Maps a face-api detection box (in the video's native pixel space) onto the
// canvas overlaid on the displayed video. The video uses object-cover, so the
// two don't share a simple scale — this replicates cover's crop math.
function drawFaceBox(canvas, video, box, color) {
  const dw = video.clientWidth, dh = video.clientHeight;
  if (!canvas || !dw || !dh) return;
  if (canvas.width !== dw) canvas.width = dw;
  if (canvas.height !== dh) canvas.height = dh;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, dw, dh);
  if (!box) return;
  const vw = video.videoWidth || 320, vh = video.videoHeight || 240;
  const scale = Math.max(dw / vw, dh / vh);
  const rw = vw * scale, rh = vh * scale;
  const ox = (dw - rw) / 2, oy = (dh - rh) / 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.strokeRect(box.x * scale + ox, box.y * scale + oy, box.width * scale, box.height * scale);
}

export default function ProctorCam({ assessmentId, sessionId, cameraEnabled = true }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const streamRef = useRef(null);
  const faceapiRef = useRef(null);
  const faceReadyRef = useRef(false);
  const landmarksReadyRef = useRef(false);

  const [status, setStatus] = useState('starting'); // starting | live | denied
  const [flags, setFlags] = useState(0);
  const [headTurns, setHeadTurns] = useState(0);
  const [headDeviating, setHeadDeviating] = useState(false);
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

  // Acquire the camera (skipped entirely when camera proctoring is off).
  useEffect(() => {
    if (!cameraEnabled) return;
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
  }, [cameraEnabled]);

  // Load the face-detection + landmark models once (best effort).
  useEffect(() => {
    if (!cameraEnabled) return;
    let cancelled = false;
    (async () => {
      try {
        const faceapi = await import('@vladmandic/face-api');
        await faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL);
        await faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_MODEL_URL);
        if (cancelled) return;
        faceapiRef.current = faceapi;
        faceReadyRef.current = true;
        landmarksReadyRef.current = true;
      } catch {
        // Face + head-pose checks unavailable — behavioural checks still run.
      }
    })();
    return () => { cancelled = true; };
  }, [cameraEnabled]);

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

  // Head-pose tracking every 1s: draws a bounding box over the head and flags
  // sustained deviation. This is a lightweight proxy, not a real 3D pose
  // estimate — it looks at where the nose tip sits inside the face box
  // (centred when facing the camera, shifted toward an edge when the head
  // turns or tilts) since a proper pose solve needs camera calibration we
  // don't have in the browser.
  useEffect(() => {
    if (status !== 'live' || !cameraEnabled) return;
    const state = { deviated: false };
    let devStreak = 0, okStreak = 0;

    const iv = setInterval(async () => {
      const video = videoRef.current;
      const overlay = overlayCanvasRef.current;
      if (!video || !overlay || video.readyState < 2 || !landmarksReadyRef.current) return;

      try {
        const faceapi = faceapiRef.current;
        const result = await faceapi
          .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 }))
          .withFaceLandmarks(true);

        if (!result) {
          drawFaceBox(overlay, video, null);
          return;
        }

        const { detection, landmarks } = result;
        const box = detection.box;
        const nose = landmarks.getNose();
        const noseTip = nose[Math.floor(nose.length / 2)];
        const hRatio = (noseTip.x - box.x) / box.width;
        const vRatio = (noseTip.y - box.y) / box.height;
        const isDeviated = hRatio < 0.32 || hRatio > 0.68 || vRatio < 0.32 || vRatio > 0.78;

        devStreak = isDeviated ? devStreak + 1 : 0;
        okStreak = isDeviated ? 0 : okStreak + 1;

        if (devStreak >= 2 && !state.deviated) {
          state.deviated = true;
          setHeadDeviating(true);
          setHeadTurns(n => n + 1);
          reportViolation('head-deviation');
        } else if (okStreak >= 2 && state.deviated) {
          state.deviated = false;
          setHeadDeviating(false);
        }

        drawFaceBox(overlay, video, box, state.deviated ? '#D0342C' : '#12A25E');
      } catch {
        // ignore a failed frame
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [status, cameraEnabled, reportViolation]);

  // Behavioural events — these run regardless of camera proctoring, since they
  // don't need the webcam at all.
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
        <div
          role="alert"
          className="fixed left-1/2 top-4 z-[60] w-[90%] max-w-md -translate-x-1/2 animate-fade-up"
        >
          <div className="flex items-start gap-2.5 rounded-lg bg-fail-600 px-4 py-3 text-sm text-white shadow-lg">
            <AlertIcon className="mt-0.5 h-4 w-4" />
            <div className="min-w-0">
              <p className="font-medium">Proctoring alert</p>
              <p className="opacity-90">{warning.message} This has been recorded.</p>
            </div>
          </div>
        </div>
      )}

      {/* Live camera widget — hidden entirely when camera proctoring is off */}
      {cameraEnabled && (
        <div className="fixed bottom-4 right-4 z-50">
          <div className="w-40 overflow-hidden rounded-card border border-ink-200 bg-white shadow-lg">
            <div className="relative bg-ink-900">
              <video ref={videoRef} muted playsInline className="h-28 w-full object-cover" />
              <canvas ref={canvasRef} className="hidden" />
              <canvas ref={overlayCanvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
              {headDeviating && (
                <div className="pointer-events-none absolute inset-0 border-2 border-fail-500 motion-safe:animate-pulse" />
              )}
              <div className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded bg-ink-900/50 px-1.5 py-0.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    status === 'live' ? 'bg-fail-500 motion-safe:animate-pulse' : 'bg-ink-300'
                  }`}
                />
                <span className="font-mono text-[10px] font-medium tracking-eyebrow text-white">
                  {status === 'live' ? 'REC' : status === 'denied' ? 'NO CAM' : '···'}
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-1 border-t border-ink-100 px-2 py-1.5 text-[10px]">
              <span className="font-mono uppercase tracking-eyebrow text-ink-400">Proctoring</span>
              <span className="flex items-center gap-1.5 font-medium tabular-nums">
                {headTurns > 0 && (
                  <span className="text-warn-600">{headTurns} turn{headTurns !== 1 ? 's' : ''}</span>
                )}
                {flags > 0 && <span className="text-fail-600">{flags} flag{flags !== 1 ? 's' : ''}</span>}
                {headTurns === 0 && flags === 0 && <span className="text-pass-600">OK</span>}
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
