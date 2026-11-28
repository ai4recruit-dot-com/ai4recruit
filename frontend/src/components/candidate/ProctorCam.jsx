import { useCallback, useEffect, useRef, useState } from 'react';
import { candidateAPI } from '../../api.js';
import {
  AlertIcon,
  CameraOffIcon,
  EyeIcon,
  MicIcon,
  MicOffIcon,
  UsersIcon,
  WindowIcon,
  XIcon,
} from '../ui/index.jsx';
import { requestProctorStream, requestMicStream, cameraFailure, micFailure } from '../../lib/camera.js';
import { createMicMonitor, createVoiceDetector, VOICE } from '../../lib/micMonitor.js';
import {
  loadFaceDetector,
  loadFaceLandmarks,
  detectorOptions,
  drawFaceBoxes,
  frameBrightness,
} from '../../lib/faceModels.js';
import MicMeter from './MicMeter.jsx';

/**
 * ProctorCam - live webcam + microphone preview and integrity monitoring for a
 * proctored assessment. It reports (and warns the candidate about):
 *   - leaving the assessment: tab switch, window blur/minimise, fullscreen exit
 *   - copy / paste / right-click
 *   - camera issues: covered/dark camera, no person, more than one person
 *   - head position: a bounding box is drawn over the detected head and a
 *     rough estimate of where they're looking flags sustained deviation
 *   - sound: sustained talking or loud noise in the room, and a microphone
 *     that is muted, silenced or disconnected. Only levels are analysed -
 *     audio is never recorded, stored or uploaded (see lib/micMonitor.js).
 * Every event is sent to the backend so the recruiter sees what happened and how
 * often. Apart from the gate below, it never blocks the candidate - it only
 * warns and records.
 *
 * When `cameraEnabled` is false (recruiter turned camera proctoring off for this
 * assessment), neither the camera nor the microphone is requested and nothing
 * media-related runs - only the behavioural checks (tab switch, copy/paste,
 * fullscreen) stay active.
 */

// What the candidate is told when each event fires. `fail` is a broken rule,
// `warn` a nudge.
const ALERTS = {
  'multiple-faces': { icon: UsersIcon, tone: 'fail', title: 'Another person detected', body: 'You must be alone for the whole assessment.' },
  'voice-detected': { icon: MicIcon, tone: 'fail', title: 'Speaking detected', body: 'The test must be taken in silence - do not talk to anyone or read aloud.' },
  'mic-off': { icon: MicOffIcon, tone: 'fail', title: 'Microphone is off', body: 'Unmute your microphone and keep it on until you finish.' },
  'no-face': { icon: EyeIcon, tone: 'fail', title: 'No face detected', body: 'Stay in front of the camera with your face clearly visible.' },
  'camera-dark': { icon: CameraOffIcon, tone: 'fail', title: 'Camera is dark or covered', body: 'Uncover the camera and make sure your face is lit.' },
  'head-deviation': { icon: EyeIcon, tone: 'warn', title: 'Looking away', body: 'Please face the screen - you are looking away too much.' },
  'camera-denied': { icon: CameraOffIcon, tone: 'fail', title: 'Camera could not start', body: 'This assessment is proctored, so this is recorded.' },
  'camera-lost': { icon: CameraOffIcon, tone: 'fail', title: 'Camera stopped', body: 'Camera access stopped during the assessment.' },
  'tab-hidden': { icon: WindowIcon, tone: 'fail', title: 'You left the assessment', body: 'You switched tabs or minimised the window.' },
  'window-blur': { icon: WindowIcon, tone: 'warn', title: 'You left the window', body: 'You moved away from the assessment window.' },
  'fullscreen-exit': { icon: WindowIcon, tone: 'warn', title: 'Full screen exited', body: 'You left full screen.' },
  copy: { icon: AlertIcon, tone: 'warn', title: 'Copying is not allowed', body: 'Copying is not permitted during the assessment.' },
  paste: { icon: AlertIcon, tone: 'warn', title: 'Pasting is not allowed', body: 'Pasting is not permitted during the assessment.' },
  'right-click': { icon: AlertIcon, tone: 'warn', title: 'Right-click is disabled', body: 'Right-click is disabled during the assessment.' },
};
const FALLBACK_ALERT = { icon: AlertIcon, tone: 'fail', title: 'Proctoring alert', body: 'Integrity event recorded.' };

// A mute this short is the platform hiccupping (a device switch, a screen
// lock), not the candidate - it is shown at once but reported only after this.
const MIC_OFF_GRACE_MS = 2000;

const MinimiseIcon = (props) => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <path d="M4 14h6v6" /><path d="M20 10h-6V4" /><path d="m14 10 7-7" /><path d="m3 21 7-7" />
  </svg>
);
const ExpandIcon = (props) => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <path d="M15 3h6v6" /><path d="M9 21H3v-6" /><path d="m21 3-7 7" /><path d="m3 21 7-7" />
  </svg>
);

function Chip({ tone = 'neutral', children }) {
  const tones = {
    ok: 'bg-pass-50 text-pass-700',
    warn: 'bg-warn-50 text-warn-700',
    fail: 'bg-fail-50 text-fail-700',
    neutral: 'bg-ink-50 text-ink-500',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium leading-tight ${tones[tone]}`}>
      {children}
    </span>
  );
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
 * With `requireCamera`, losing the camera - or the microphone, which a
 * proctored attempt also needs - covers the questions until it comes back.
 * Off by default, so nothing that mounts this today changes behaviour.
 *
 * `onStatusChange` reports 'starting' | 'requesting' | 'live' | 'denied' |
 * 'mic-denied' so the page can pause its clock - blocking the screen while the
 * timer runs would charge the candidate for a fault that is not theirs.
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
  const hasHadMicRef = useRef(false);
  // reportViolation is declared below this point; the ref lets the acquisition
  // path call it without reordering hooks.
  const reportViolationRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const streamRef = useRef(null);
  const faceapiRef = useRef(null);
  const faceReadyRef = useRef(false);
  const landmarksReadyRef = useRef(false);

  const [status, setStatus] = useState('starting'); // starting | requesting | live | denied
  // starting | requesting | live | muted | lost. 'muted' is still delivering a
  // track (flagged, not blocking); 'lost' has no usable track (blocking).
  const [micStatus, setMicStatus] = useState('starting');
  const [micError, setMicError] = useState(null);
  const [micLevel, setMicLevel] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  // Bumped whenever a new stream / audio track is attached, so the effects
  // that listen to a track re-bind to the new one instead of a stopped one.
  const [streamVersion, setStreamVersion] = useState(0);
  const [audioVersion, setAudioVersion] = useState(0);
  const [faceCount, setFaceCount] = useState(null);
  const [faceAvailable, setFaceAvailable] = useState(true);
  // Starts minimised on a phone, where the full panel would sit on the answers.
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);

  const [flags, setFlags] = useState(0);
  const [headTurns, setHeadTurns] = useState(0);
  const [headDeviating, setHeadDeviating] = useState(false);
  const [warning, setWarning] = useState(null); // { type, ts }

  // Report a violation: warn the candidate, send the event, and attach an
  // evidence snapshot so the recruiter can see the moment.
  const reportViolation = useCallback((type) => {
    setFlags(f => f + 1);
    setWarning({ type, ts: Date.now() });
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
  // screen the candidate cannot answer through. A lost microphone blocks
  // exactly like a lost camera.
  const micBlocking = micStatus === 'lost' || micStatus === 'requesting';
  const reportedStatus = !cameraEnabled
    ? 'disabled'
    : status !== 'live'
      ? status
      : micBlocking ? 'mic-denied' : 'live';
  useEffect(() => {
    onStatusChange?.(reportedStatus);
  }, [reportedStatus, onStatusChange]);

  // Auto-dismiss the warning banner.
  useEffect(() => {
    if (!warning) return;
    const t = setTimeout(() => setWarning(null), 6000);
    return () => clearTimeout(t);
  }, [warning]);

  // Acquire the camera and microphone together (skipped entirely when camera
  // proctoring is off).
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
      const { stream, micError: micErr } = await requestProctorStream({ width: 320, height: 240 });

      if (cancelledRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return false;
      }

      // A retry replaces the stream; the old one's tracks (a still-live mic,
      // say) would otherwise keep the devices open behind it.
      const old = streamRef.current;
      if (old && old !== stream) old.getTracks().forEach(t => t.stop());

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      if (micErr) {
        setMicError(micFailure(micErr));
        setMicStatus('lost');
        if (hasHadMicRef.current) reportViolationRef.current?.('mic-off');
      } else {
        setMicError(null);
        setMicStatus('live');
      }
      setStreamVersion(v => v + 1);
      setAudioVersion(v => v + 1);
      setStatus('live');
      return true;
    } catch (err) {
      // Kept, not discarded: the reason is the whole point.
      const failure = cameraFailure(err, { withMic: true });
      setCameraError(failure);
      setStatus('denied');

      // Recorded only once the assessment is genuinely running. The first
      // attempt happens on mount, while the candidate may still be looking at
      // the permission dialog, and flagging that would punish hesitation.
      if (hasHadCameraRef.current) reportViolationRef.current?.('camera-denied');
      return false;
    }
  }, []);

  // The microphone on its own, for when only it was lost: re-asking for the
  // camera too would blank the video for no reason.
  const requestMic = useCallback(async () => {
    setMicStatus('requesting');
    setMicError(null);
    try {
      const audio = await requestMicStream();
      const stream = streamRef.current;
      if (cancelledRef.current || !stream) {
        audio.getTracks().forEach(t => t.stop());
        if (!cancelledRef.current) setMicStatus('lost');
        return false;
      }
      stream.getAudioTracks().forEach(t => { t.stop(); stream.removeTrack(t); });
      audio.getAudioTracks().forEach(t => stream.addTrack(t));
      setMicStatus('live');
      setAudioVersion(v => v + 1);
      return true;
    } catch (err) {
      setMicError(micFailure(err));
      setMicStatus('lost');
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
  }, [status, streamVersion, reportViolation]);

  // Listen to the microphone: level meter, sustained speech / noise, and a mic
  // that is muted, silenced or gone. Levels only - nothing is recorded.
  //
  // Speech is reported once per episode (see createVoiceDetector), so a long
  // conversation is one flag, not one per second of it.
  useEffect(() => {
    if (!cameraEnabled) return;
    const stream = streamRef.current;
    const track = stream?.getAudioTracks?.()[0];
    if (!track) return;
    hasHadMicRef.current = true;

    const monitor = createMicMonitor(stream);
    const detector = createVoiceDetector();
    const off = { muted: false, disabled: false, flat: false };
    let offSince = null;
    let offReported = false;
    let lastOff = false;
    let ended = false;
    const startedAt = performance.now();
    // A retry stops the old track before this effect is torn down, and a
    // stopped track reads as ended. That is a swap, not the mic going away.
    const isCurrent = () => streamRef.current?.getAudioTracks?.()[0] === track;

    const onEnded = () => {
      if (ended || cancelledRef.current || !isCurrent()) return;
      ended = true;
      setMicStatus('lost');
      setMicError({
        title: 'The microphone stopped',
        detail: 'It was disconnected, or access was withdrawn. Reconnect it, then allow it again to continue.',
        canRetry: true,
      });
      setErrorDismissed(false);
      reportViolation('mic-off');
    };
    track.addEventListener('ended', onEnded);

    const iv = setInterval(() => {
      if (!isCurrent()) return;
      const now = performance.now();
      if (track.readyState === 'ended') { onEnded(); return; }

      // Some browsers report a fresh track as muted for a moment while the
      // device spins up; give it a beat before believing it.
      if (now - startedAt > 1500) {
        off.muted = track.muted;
        off.disabled = !track.enabled;
      }

      const frame = monitor ? monitor.read() : null;
      if (frame) {
        const r = detector.push(frame, now);
        for (const e of r.events) {
          if (e === 'voice-detected') reportViolation('voice-detected');
          else if (e === 'mic-silent') off.flat = true;
          else if (e === 'mic-restored') off.flat = false;
        }
        // Quantised to the meter's bars, so a level that would draw the same
        // does not re-render.
        setMicLevel(Math.round(frame.level * 14) / 14);
        setSpeaking(r.episode || r.fraction >= VOICE.activeFraction / 2);
      }

      const isOff = off.muted || off.disabled || off.flat;
      if (isOff) {
        if (offSince === null) offSince = now;
        if (!offReported && now - offSince >= MIC_OFF_GRACE_MS) {
          offReported = true;
          reportViolation('mic-off');
        }
      } else {
        offSince = null;
        offReported = false;
      }
      if (isOff !== lastOff) {
        lastOff = isOff;
        setMicStatus(s => (s === 'lost' || s === 'requesting' ? s : isOff ? 'muted' : 'live'));
      }
    }, VOICE.sampleMs);

    return () => {
      clearInterval(iv);
      track.removeEventListener('ended', onEnded);
      monitor?.close();
      setMicLevel(0);
      setSpeaking(false);
    };
  }, [cameraEnabled, audioVersion, reportViolation]);

  // Load the face-detection + landmark models once (best effort). The
  // detector is usually already warm from the environment check.
  useEffect(() => {
    if (!cameraEnabled) return;
    let cancelled = false;
    loadFaceDetector()
      .then(api => {
        if (cancelled) return;
        faceapiRef.current = api;
        faceReadyRef.current = true;
        setFaceAvailable(true);
      })
      // Face checks unavailable - behavioural and audio checks still run.
      .catch(() => { if (!cancelled) setFaceAvailable(false); });
    loadFaceLandmarks()
      .then(api => {
        if (cancelled) return;
        faceapiRef.current = api;
        landmarksReadyRef.current = true;
      })
      .catch(() => {});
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
      const isDark = frameBrightness(video, work) < 22;
      darkStreak = isDark ? darkStreak + 1 : 0;
      if (darkStreak >= 2 && !state.dark) { state.dark = true; reportViolation('camera-dark'); }
      if (!isDark && state.dark) state.dark = false;

      // Face presence / count (only when the frame isn't dark and the model loaded).
      if (faceReadyRef.current && !isDark) {
        try {
          const faceapi = faceapiRef.current;
          const dets = await faceapi.detectAllFaces(video, detectorOptions(faceapi));
          const n = dets.length;
          setFaceCount(n);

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
          .detectSingleFace(video, detectorOptions(faceapi))
          .withFaceLandmarks(true);

        if (!result) {
          drawFaceBoxes(overlay, video, []);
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

        drawFaceBoxes(overlay, video, [box], state.deviated ? '#D0342C' : '#12A25E');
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

  const alert = warning ? (ALERTS[warning.type] || FALLBACK_ALERT) : null;
  const AlertGlyph = alert?.icon;

  const cameraDown = status !== 'live' && status !== 'starting';

  // Advisory mode (no gate): whichever device is down, camera first.
  const advisory = status === 'denied' && cameraError
    ? { error: cameraError, retry: requestCamera, retryLabel: 'Allow camera', badge: 'Camera off - fix', busy: status === 'requesting' }
    : micStatus === 'lost' && micError
      ? { error: micError, retry: requestMic, retryLabel: 'Allow microphone', badge: 'Mic off - fix', busy: false }
      : null;

  const faceChip = !faceAvailable
    ? { tone: 'neutral', label: 'Face check off' }
    : faceCount === null
      ? { tone: 'neutral', label: 'Face …' }
      : faceCount === 0
        ? { tone: 'fail', label: 'No face' }
        : faceCount === 1
          ? { tone: 'ok', label: 'Face OK' }
          : { tone: 'fail', label: `${faceCount} people` };

  const micChip = micStatus === 'live'
    ? (speaking ? { tone: 'fail', label: 'Speaking' } : { tone: 'ok', label: 'Quiet' })
    : micStatus === 'muted'
      ? { tone: 'fail', label: 'Mic muted' }
      : micStatus === 'lost'
        ? { tone: 'fail', label: 'Mic off' }
        : { tone: 'neutral', label: 'Mic …' };

  const micUnhealthy = micStatus === 'muted' || micStatus === 'lost';

  return (
    <>
      {/* Candidate warning banner. Keyed on the event so a second warning
          restarts the countdown bar rather than inheriting the first one's. */}
      {alert && (
        <div
          key={warning.ts}
          role="alert"
          className="fixed left-1/2 top-4 z-[60] w-[92%] max-w-md -translate-x-1/2 animate-fade-up"
        >
          <div
            className={`overflow-hidden rounded-xl text-white shadow-lg ${
              alert.tone === 'warn' ? 'bg-warn-700' : 'bg-fail-600'
            }`}
          >
            <div className="flex items-start gap-3 px-4 py-3">
              <span className="mt-0.5 grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-white/15">
                <AlertGlyph className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{alert.title}</p>
                <p className="mt-0.5 text-sm leading-snug opacity-90 text-pretty">{alert.body}</p>
                <p className="mt-1.5 font-mono text-[10px] uppercase tracking-eyebrow opacity-75">
                  Recorded · shared with the recruiter
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWarning(null)}
                aria-label="Dismiss"
                className="-mr-1 flex-shrink-0 rounded p-1 opacity-70 hover:bg-white/10 hover:opacity-100"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="h-1 bg-white/20" aria-hidden="true">
              <div className="h-full origin-left bg-white/70 animate-[grow-bar_6s_linear_reverse_both]" />
            </div>
          </div>
        </div>
      )}

      {/* The gate. Covers the questions while the camera or microphone is not
          running, for a proctored assessment that asked for one. */}
      {cameraEnabled && requireCamera && (cameraDown || micBlocking) && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-900/80 px-4 backdrop-blur-sm"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="camera-gate-title"
        >
          <div className="w-full max-w-md rounded-card bg-white p-6 shadow-lg">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-warn-50 text-warn-600">
              {cameraDown ? <CameraOffIcon className="h-5 w-5" /> : <MicOffIcon className="h-5 w-5" />}
            </span>

            <h2 id="camera-gate-title" className="mt-4 font-display text-lg font-semibold text-ink-900">
              {cameraDown
                ? (status === 'requesting'
                  ? 'Waiting for camera and microphone permission'
                  : cameraError?.title || 'Camera access is required')
                : (micStatus === 'requesting'
                  ? 'Waiting for microphone permission'
                  : micError?.title || 'Microphone access is required')}
            </h2>

            <p className="mt-2 text-sm leading-relaxed text-ink-600 text-pretty">
              {cameraDown
                ? (status === 'requesting'
                  ? 'Your browser is asking for permission. Choose Allow to carry on.'
                  : cameraError?.detail
                    || 'This assessment is proctored with your camera and microphone, so it cannot continue without them.')
                : (micStatus === 'requesting'
                  ? 'Your browser is asking for permission. Choose Allow to carry on.'
                  : micError?.detail
                    || 'This assessment listens for voices in the room, so it cannot continue without a microphone.')}
            </p>

            <p className="mt-3 rounded-lg bg-ink-50 px-3 py-2 text-xs leading-relaxed text-ink-600">
              Your timer is paused while this is open. The assessment continues as soon as the{' '}
              {cameraDown ? 'camera' : 'microphone'} is back.
            </p>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              {cameraDown && cameraError?.canRetry !== false && (
                <button
                  type="button"
                  onClick={requestCamera}
                  disabled={status === 'requesting'}
                  className="btn-primary flex-1 justify-center disabled:opacity-60"
                >
                  {status === 'requesting' ? 'Asking…' : 'Allow camera & microphone'}
                </button>
              )}
              {!cameraDown && micError?.canRetry !== false && (
                <button
                  type="button"
                  onClick={requestMic}
                  disabled={micStatus === 'requesting'}
                  className="btn-primary flex-1 justify-center disabled:opacity-60"
                >
                  {micStatus === 'requesting' ? 'Asking…' : 'Allow microphone'}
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

      {/* Camera or mic trouble, when it is only advisory. Above the widget
          rather than inside it, because a message nobody can read is not a
          message. */}
      {cameraEnabled && !requireCamera && advisory && !errorDismissed && (
        <div
          role="alert"
          className="fixed bottom-4 left-4 right-4 z-[55] sm:left-auto sm:right-4 sm:w-80"
        >
          <div className="rounded-card border border-warn-100 bg-warn-50 p-3.5 shadow-lg">
            <div className="flex items-start gap-2.5">
              <AlertIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-warn-600" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-warn-700">{advisory.error.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-warn-700 text-pretty">
                  {advisory.error.detail}
                </p>
                <p className="mt-1.5 text-xs text-warn-700/80">
                  You can carry on with the assessment either way - this is recorded for the recruiter.
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {advisory.error.canRetry && (
                    <button
                      type="button"
                      onClick={advisory.retry}
                      disabled={advisory.busy}
                      className="rounded-lg bg-warn-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-warn-700 disabled:opacity-60"
                    >
                      {advisory.busy ? 'Asking…' : advisory.retryLabel}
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

      {/* Live proctor widget - hidden entirely when camera proctoring is off.
          Minimising shrinks it rather than hiding the video, because face
          detection reads frames from that same element. */}
      {cameraEnabled && (
        <div className="fixed bottom-4 right-4 z-50">
          <div
            className={`overflow-hidden rounded-card border bg-white shadow-lg transition-[width] duration-200 ${
              compact ? 'w-32' : 'w-52'
            } ${faceCount > 1 || speaking || micUnhealthy ? 'border-fail-500' : 'border-ink-200'}`}
          >
            <div className="relative bg-ink-900">
              {/* Mirrored like any self-view; snapshots are drawn from the
                  element's frames, so the recruiter still sees it unmirrored. */}
              <div className="relative -scale-x-100">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className={`w-full object-cover ${compact ? 'h-20' : 'h-32'}`}
                />
                <canvas ref={overlayCanvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
              </div>
              <canvas ref={canvasRef} className="hidden" />
              {headDeviating && (
                <div className="pointer-events-none absolute inset-0 border-2 border-fail-500 motion-safe:animate-pulse" />
              )}
              <div className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded bg-ink-900/60 px-1.5 py-0.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    status === 'live' ? 'bg-fail-500 motion-safe:animate-pulse' : 'bg-ink-300'
                  }`}
                />
                <span className="font-mono text-[10px] font-medium tracking-eyebrow text-white">
                  {status === 'live' ? 'REC' : status === 'denied' ? 'NO CAM' : status === 'requesting' ? 'ASK…' : '···'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCompact(c => !c)}
                aria-label={compact ? 'Expand proctoring panel' : 'Minimise proctoring panel'}
                title={compact ? 'Expand' : 'Minimise'}
                className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded bg-ink-900/60 text-white/80 hover:bg-ink-900/80 hover:text-white"
              >
                {compact ? <ExpandIcon /> : <MinimiseIcon />}
              </button>
            </div>

            {/* Live mic level. Turns red while speech is being flagged, so the
                candidate can see what the warning was about. */}
            <div className="flex items-center gap-2 border-t border-ink-100 px-2 py-1.5">
              {micUnhealthy
                ? <MicOffIcon className="h-3.5 w-3.5 text-fail-600" />
                : <MicIcon className={`h-3.5 w-3.5 ${speaking ? 'text-fail-600' : 'text-ink-500'}`} />}
              <MicMeter
                level={micLevel}
                active={micStatus === 'live'}
                alert={speaking}
                size="sm"
                bars={compact ? 8 : 14}
                className="flex-1"
              />
            </div>

            {!compact && (
              <div className="flex flex-wrap gap-1 border-t border-ink-100 px-2 py-1.5">
                <Chip tone={faceChip.tone}>{faceChip.label}</Chip>
                <Chip tone={micChip.tone}>{micChip.label}</Chip>
              </div>
            )}

            {/* Dismissing the panel should not be a one-way door - the badge
                brings it back, which is also the only affordance a candidate
                has if they change their mind about the camera. */}
            {advisory && errorDismissed && (
              <button
                type="button"
                onClick={() => setErrorDismissed(false)}
                className="w-full border-t border-warn-100 bg-warn-50 px-2 py-1.5 text-[10px] font-semibold text-warn-700 hover:bg-warn-100"
              >
                {advisory.badge}
              </button>
            )}
            <div className="flex items-center justify-between gap-1 border-t border-ink-100 px-2 py-1.5 text-[10px]">
              <span className="font-mono uppercase tracking-eyebrow text-ink-400">
                {compact ? 'Live' : 'Proctoring'}
              </span>
              <span className="flex items-center gap-1.5 font-medium tabular-nums">
                {!compact && headTurns > 0 && (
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
