import { useCallback, useEffect, useRef, useState } from 'react';
import { candidateAPI } from '../../api.js';
import { AlertIcon, CameraOffIcon } from '../ui/index.jsx';
import { requestCameraStream, cameraFailure } from '../../lib/camera.js';

/**
 * ProctorCam - live webcam preview + integrity monitoring for a proctored
 * assessment. It reports (and warns the candidate about):
 *   - leaving the assessment: tab switch, window blur/minimise, fullscreen exit
 *   - copy / paste / right-click
 *   - camera issues: covered/dark camera, no person, more than one person
 *   - head position: a bounding box is drawn over the detected head and a
 *     rough estimate of where they're looking flags sustained deviation
 * Every event is sent to the backend so the recruiter sees what happened and how
 * often. It never blocks the candidate - it only warns and records.
 *
 * When `cameraEnabled` is false (recruiter turned camera proctoring off for this
 * assessment), the camera is never requested and nothing camera-related runs -
 * only the behavioural checks (tab switch, copy/paste, fullscreen) stay active.
 */

const MESSAGES = {
  'tab-hidden': 'You switched tabs or minimised the window.',
  'window-blur': 'You moved away from the assessment window.',
  'fullscreen-exit': 'You left full screen.',
  copy: 'Copying is not permitted during the assessment.',
  paste: 'Pasting is not permitted during the assessment.',
  'right-click': 'Right-click is disabled during the assessment.',
  'no-face': 'No face detected - please stay visible to the camera.',
  'multiple-faces': 'More than one person is visible to the camera.',
  'camera-dark': 'Your camera is dark or covered.',
  'head-deviation': 'Please face the camera directly - you are looking away too much.',
  'camera-denied': 'The camera could not be started. This assessment is proctored, so this is recorded.',
  'camera-lost': 'Camera access stopped during the assessment. This has been recorded.',
};

// Face-detection model weights, served from a CDN. If this fails to load the
// face checks are simply skipped - the rest of proctoring still works.
const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';

// Maps a face-api detection box (in the video's native pixel space) onto the
// canvas overlaid on the displayed video. The video uses object-cover, so the
// two don't share a simple scale - this replicates cover's crop math.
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

/**
 * `requireCamera` turns proctoring from advisory into a gate.
 *
 * This component's original contract was that it warns and records but never
 * blocks. That is the right default for a nudge, and the wrong one for a
 * proctored exam: allow the camera at the consent screen, revoke it once the
 * questions load, and the rest of the attempt was unwatched. The events were
 * recorded, but the paper still got answered.
 *
 * With `requireCamera`, losing the camera covers the questions until it comes
 * back. Off by default, so nothing that mounts this today changes behaviour.
 *
 * `onStatusChange` reports 'starting' | 'requesting' | 'live' | 'denied' so the
 * page can pause its clock - blocking the screen while the timer runs would
 * charge the candidate for a fault that is not theirs.
 */
export default function ProctorCam({
  assessmentId,
  sessionId,
  cameraEnabled = true,
  requireCamera = false,
  onStatusChange,
}) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  // Why the camera is not running, when it is not. Null while it is fine.
  const [cameraError, setCameraError] = useState(null);
  const [errorDismissed, setErrorDismissed] = useState(false);
  // A ref rather than a local, because requestCamera outlives the effect that
  // first called it and still has to know if the component went away.
  const cancelledRef = useRef(false);
  // True once the camera has worked at least once, so a failure on the very
  // first attempt - while the permission dialog may still be open - is not
  // recorded as a violation.
  const hasHadCameraRef = useRef(false);
  // reportViolation is declared below this point; the ref lets the acquisition
  // path call it without reordering hooks.
  const reportViolationRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const streamRef = useRef(null);
  const faceapiRef = useRef(null);
  const faceReadyRef = useRef(false);
  const landmarksReadyRef = useRef(false);

  const [status, setStatus] = useState('starting'); // starting | requesting | live | denied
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

  // Kept current so requestCamera, which is defined earlier, can reach it.
  useEffect(() => { reportViolationRef.current = reportViolation; }, [reportViolation]);

  // Tell the page, so it can pause a timer it would otherwise run behind a
  // screen the candidate cannot answer through.
  useEffect(() => {
    onStatusChange?.(cameraEnabled ? status : 'disabled');
  }, [status, cameraEnabled, onStatusChange]);

  // Auto-dismiss the warning banner.
  useEffect(() => {
    if (!warning) return;
    const t = setTimeout(() => setWarning(null), 6000);
    return () => clearTimeout(t);
  }, [warning]);

  // Acquire the camera (skipped entirely when camera proctoring is off).
  //
  // Extracted from the effect so the retry button can call the same code. On a
  // phone that button is not a nicety: once a permission prompt has been
  // dismissed, no browser will raise it again by itself, and several mobile
  // browsers only prompt at all when the request comes from a real tap.
  const requestCamera = useCallback(async () => {
    setStatus('requesting');
    setCameraError(null);
    setErrorDismissed(false);

    try {
      const stream = await requestCameraStream({ width: 320, height: 240 });

      if (cancelledRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return false;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setStatus('live');
      return true;
    } catch (err) {
      // Kept, not discarded: the reason is the whole point.
      const failure = cameraFailure(err);
      setCameraError(failure);
      setStatus('denied');

      // Recorded only once the assessment is genuinely running. The first
      // attempt happens on mount, while the candidate may still be looking at
      // the permission dialog, and flagging that would punish hesitation.
      if (hasHadCameraRef.current) reportViolationRef.current?.('camera-denied');
      return false;
    }
  }, []);

  useEffect(() => {
    if (!cameraEnabled) return;
    cancelledRef.current = false;
    requestCamera();
    return () => {
      cancelledRef.current = true;
      if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    };
  }, [cameraEnabled, requestCamera]);

  // Watch the live track. Revoking camera permission from the address bar, or
  // another app seizing the device, ends the track - and that is the only
  // notice the browser gives. Without this the widget goes dark and the
  // recruiter's report shows nothing at all.
  useEffect(() => {
    if (status !== 'live') return;
    hasHadCameraRef.current = true;

    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track) return;

    const onEnded = () => {
      // Not on the way out: unmounting stops the tracks itself, and that is
      // not something the candidate did.
      if (cancelledRef.current) return;
      setStatus('denied');
      setCameraError({
        title: 'The camera stopped',
        detail: 'Camera access ended during the assessment. Allow it again to continue being proctored.',
        canRetry: true,
      });
      setErrorDismissed(false);
      reportViolation('camera-lost');
    };

    track.addEventListener('ended', onEnded);
    return () => track.removeEventListener('ended', onEnded);
  }, [status, reportViolation]);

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
        // Face + head-pose checks unavailable - behavioural checks still run.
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
  // estimate - it looks at where the nose tip sits inside the face box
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

  // Behavioural events - these run regardless of camera proctoring, since they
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

      {/* The gate. Covers the questions while the camera is not running, for a
          proctored assessment that asked for one. */}
      {cameraEnabled && requireCamera && status !== 'live' && status !== 'starting' && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-900/80 px-4 backdrop-blur-sm"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="camera-gate-title"
        >
          <div className="w-full max-w-md rounded-card bg-white p-6 shadow-lg">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-warn-50 text-warn-600">
              <CameraOffIcon className="h-5 w-5" />
            </span>

            <h2 id="camera-gate-title" className="mt-4 font-display text-lg font-semibold text-ink-900">
              {status === 'requesting'
                ? 'Waiting for camera permission'
                : cameraError?.title || 'Camera access is required'}
            </h2>

            <p className="mt-2 text-sm leading-relaxed text-ink-600 text-pretty">
              {status === 'requesting'
                ? 'Your browser is asking for permission. Choose Allow to carry on.'
                : cameraError?.detail
                  || 'This assessment is webcam-proctored, so it cannot continue without a camera.'}
            </p>

            <p className="mt-3 rounded-lg bg-ink-50 px-3 py-2 text-xs leading-relaxed text-ink-600">
              Your timer is paused while this is open. The assessment continues as soon as the camera
              is back.
            </p>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              {cameraError?.canRetry !== false && (
                <button
                  type="button"
                  onClick={requestCamera}
                  disabled={status === 'requesting'}
                  className="btn-primary flex-1 justify-center disabled:opacity-60"
                >
                  {status === 'requesting' ? 'Asking…' : 'Allow camera'}
                </button>
              )}
            </div>

            <p className="mt-4 text-xs text-ink-400 text-pretty">
              Stuck? Reply to your invitation email and the recruiter can switch proctoring off or
              send a fresh invitation.
            </p>
          </div>
        </div>
      )}

      {/* Camera trouble, when it is only advisory. Above the widget rather than
          inside it, because a message nobody can read is not a message. */}
      {cameraEnabled && !requireCamera && status === 'denied' && cameraError && !errorDismissed && (
        <div
          role="alert"
          className="fixed bottom-4 left-4 right-4 z-[55] sm:left-auto sm:right-4 sm:w-80"
        >
          <div className="rounded-card border border-warn-100 bg-warn-50 p-3.5 shadow-lg">
            <div className="flex items-start gap-2.5">
              <AlertIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-warn-600" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-warn-700">{cameraError.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-warn-700 text-pretty">
                  {cameraError.detail}
                </p>
                <p className="mt-1.5 text-xs text-warn-700/80">
                  You can carry on with the assessment either way - this is recorded for the recruiter.
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {cameraError.canRetry && (
                    <button
                      type="button"
                      onClick={requestCamera}
                      disabled={status === 'requesting'}
                      className="rounded-lg bg-warn-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-warn-700 disabled:opacity-60"
                    >
                      {status === 'requesting' ? 'Asking…' : 'Allow camera'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setErrorDismissed(true)}
                    className="rounded-lg px-2 py-1.5 text-xs font-medium text-warn-700 hover:bg-warn-100"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live camera widget - hidden entirely when camera proctoring is off */}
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
                  {status === 'live' ? 'REC' : status === 'denied' ? 'NO CAM' : status === 'requesting' ? 'ASK…' : '···'}
                </span>
              </div>
            </div>
            {/* Dismissing the panel should not be a one-way door - the badge
                brings it back, which is also the only affordance a candidate
                has if they change their mind about the camera. */}
            {status === 'denied' && errorDismissed && (
              <button
                type="button"
                onClick={() => setErrorDismissed(false)}
                className="w-full border-t border-warn-100 bg-warn-50 px-2 py-1.5 text-[10px] font-semibold text-warn-700 hover:bg-warn-100"
              >
                Camera off - fix
              </button>
            )}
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
