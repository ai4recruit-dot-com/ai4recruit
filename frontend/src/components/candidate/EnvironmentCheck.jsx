import { useCallback, useEffect, useRef, useState } from 'react';
import { requestProctorStream, requestMicStream, cameraFailure, micFailure } from '../../lib/camera.js';
import { createMicMonitor, createVoiceDetector, audioAnalysisSupported, VOICE } from '../../lib/micMonitor.js';
import { loadFaceDetector, detectorOptions, drawFaceBoxes, frameBrightness } from '../../lib/faceModels.js';
import MicMeter from './MicMeter.jsx';
import {
  AlertIcon,
  ArrowRightIcon,
  CameraIcon,
  ChatIcon,
  CheckIcon,
  EyeIcon,
  MicIcon,
  ShieldIcon,
  Spinner,
  SunIcon,
  UsersIcon,
  VolumeOffIcon,
  WindowIcon,
} from '../ui/index.jsx';

/**
 * The pre-start environment check for a proctored assessment.
 *
 * Everything the in-test proctoring will flag is checked here first, while it
 * costs the candidate nothing: a camera that works, one face - theirs - in a
 * frame that is lit, and a microphone that is allowed and actually hears
 * something. Start stays disabled until all of that holds and the candidate
 * has confirmed they are alone in a quiet room.
 *
 * The stream lives only as long as this screen. The assessment page acquires
 * its own, so unmounting (navigating to the questions) releases it.
 */

// The face model is a few hundred KB from a CDN. If it has not arrived by
// then, the face check is treated as unavailable rather than holding every
// candidate on a slow connection hostage to it.
const FACE_MODEL_TIMEOUT_MS = 20000;
const FACE_INTERVAL_MS = 700;
// Mean luma, 0-255. The in-test check flags 'camera-dark' below 22, so Start
// is blocked at the same line; "dim" is advice only.
const DARK_LUMA = 22;
const DIM_LUMA = 50;
// Background level (dBFS) above which the room is called noisy. Advice only:
// the test itself flags voices, not hum.
const NOISY_DB = -42;
// How long to listen for the mic test before suggesting what might be wrong.
const MIC_HINT_AFTER_MS = 8000;

const RULES = [
  { icon: VolumeOffIcon, title: 'A quiet room', body: 'No TV, music or conversation nearby. Close the door and windows.' },
  { icon: UsersIcon, title: 'You must be alone', body: 'Nobody else may be in the room, or come in, until you finish.' },
  { icon: EyeIcon, title: 'Nobody else in the frame', body: 'Only your face should be visible. Move photos or posters of people out of view.' },
  { icon: SunIcon, title: 'Face clearly visible and well lit', body: 'Face a light rather than a window. Keep your whole face in frame.' },
  { icon: ChatIcon, title: 'No talking to anyone', body: 'No calls, voice assistants or reading questions aloud. Speech is detected.' },
  { icon: WindowIcon, title: 'No other tabs or apps', body: 'Stay on this page until you finish. Switching away is recorded.' },
  {
    icon: ShieldIcon,
    title: 'Camera and microphone are monitored',
    body: 'Snapshots and sound levels are checked throughout, and every flag goes to the recruiter. Audio itself is never recorded.',
  },
];

function StatusDot({ state }) {
  if (state === 'ok') {
    return (
      <span className="grid h-5 w-5 flex-shrink-0 place-items-center rounded-full bg-pass-500 text-white">
        <CheckIcon className="h-3 w-3" />
      </span>
    );
  }
  if (state === 'pending') return <Spinner size="xs" className="flex-shrink-0" />;
  return (
    <span
      className={`grid h-5 w-5 flex-shrink-0 place-items-center rounded-full text-white ${
        state === 'warn' ? 'bg-warn-500' : 'bg-fail-500'
      }`}
    >
      <span className="text-[11px] font-bold leading-none">!</span>
    </span>
  );
}

function CheckRow({ icon: Icon, label, state, detail }) {
  const detailTone = {
    ok: 'text-pass-700',
    pending: 'text-ink-400',
    warn: 'text-warn-700',
    fail: 'text-fail-700',
  }[state];
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md border border-ink-100 bg-ink-50 text-ink-500">
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink-900">{label}</p>
        <p className={`truncate text-xs ${detailTone}`}>{detail}</p>
      </div>
      <StatusDot state={state} />
    </li>
  );
}

export default function EnvironmentCheck({ onStart, submitting = false }) {
  const videoRef = useRef(null);
  const overlayRef = useRef(null);
  const streamRef = useRef(null);
  const cancelledRef = useRef(false);

  const [phase, setPhase] = useState('intro'); // intro | requesting | live | failed
  const [camFailure, setCamFailure] = useState(null);
  const [micError, setMicError] = useState(null);
  const [micRequesting, setMicRequesting] = useState(false);
  // Bumped when a new audio track is attached, so the mic loop re-binds.
  const [audioVersion, setAudioVersion] = useState(0);

  const [videoLive, setVideoLive] = useState(false);
  const [face, setFace] = useState('loading'); // loading | none | one | many | unavailable
  const [light, setLight] = useState(null); // null | dark | dim | good

  const [micLevel, setMicLevel] = useState(0);
  const [micHeard, setMicHeard] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [micSuspended, setMicSuspended] = useState(false);
  const [micHint, setMicHint] = useState(false);
  const [noise, setNoise] = useState(null); // null | quiet | noisy
  const [confirmed, setConfirmed] = useState(false);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
      stopStream();
    };
  }, [stopStream]);

  function resetMic() {
    setMicLevel(0);
    setMicHeard(false);
    setMicMuted(false);
    setMicHint(false);
    setNoise(null);
  }

  // Started from a tap, not on mount: several mobile browsers only show a
  // permission prompt for a real gesture, and it is what lets the audio
  // context start running.
  async function start() {
    setPhase('requesting');
    setCamFailure(null);
    setMicError(null);
    try {
      const { stream, micError: micErr } = await requestProctorStream({ width: 640, height: 480 });
      if (cancelledRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      stopStream();
      streamRef.current = stream;
      setVideoLive(false);
      resetMic();
      if (micErr) setMicError(micFailure(micErr));
      else if (!audioAnalysisSupported()) {
        setMicError({
          title: 'This browser cannot check your microphone',
          detail: 'Open this link in a current version of Chrome, Edge, Firefox or Safari.',
          canRetry: false,
        });
      }
      setAudioVersion(v => v + 1);
      setPhase('live');
    } catch (err) {
      setCamFailure(cameraFailure(err, { withMic: true }));
      setPhase('failed');
    }
  }

  async function retryMic() {
    setMicRequesting(true);
    try {
      const audio = await requestMicStream();
      const stream = streamRef.current;
      if (cancelledRef.current || !stream) {
        audio.getTracks().forEach(t => t.stop());
        return;
      }
      stream.getAudioTracks().forEach(t => { t.stop(); stream.removeTrack(t); });
      audio.getAudioTracks().forEach(t => stream.addTrack(t));
      setMicError(null);
      resetMic();
      setAudioVersion(v => v + 1);
    } catch (err) {
      setMicError(micFailure(err));
    } finally {
      setMicRequesting(false);
    }
  }

  // Attach the stream once the preview element exists, and notice if the
  // camera goes away while the candidate is still on this screen.
  useEffect(() => {
    if (phase !== 'live') return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    video.play().catch(() => {});

    const track = stream.getVideoTracks()[0];
    const onEnded = () => {
      if (cancelledRef.current) return;
      setVideoLive(false);
      setCamFailure({
        title: 'The camera stopped',
        detail: 'It was disconnected, or access was withdrawn. Reconnect it and run the check again.',
        canRetry: true,
      });
      setPhase('failed');
    };
    track?.addEventListener('ended', onEnded);
    return () => track?.removeEventListener('ended', onEnded);
  }, [phase]);

  // Face count + lighting, a little more often than the in-test check so the
  // status feels live. Two readings in a row are needed to change the face
  // state, so one odd frame neither blocks nor unblocks Start.
  useEffect(() => {
    if (phase !== 'live') return;
    let stopped = false;
    let timer = null;
    let faceapi = null;
    let current = null, pending = null, pendingCount = 0;
    const work = document.createElement('canvas');

    setFace('loading');
    setLight(null);
    const giveUp = setTimeout(() => { if (!faceapi && !stopped) setFace('unavailable'); }, FACE_MODEL_TIMEOUT_MS);
    loadFaceDetector()
      .then(api => { if (!stopped) faceapi = api; })
      .catch(() => { if (!stopped) setFace('unavailable'); });

    const tick = async () => {
      if (stopped) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2) {
        const luma = frameBrightness(video, work);
        const dark = luma < DARK_LUMA;
        setLight(dark ? 'dark' : luma < DIM_LUMA ? 'dim' : 'good');

        if (faceapi && !dark) {
          try {
            const dets = await faceapi.detectAllFaces(video, detectorOptions(faceapi));
            if (stopped) return;
            const seen = dets.length === 0 ? 'none' : dets.length === 1 ? 'one' : 'many';
            if (current === null) {
              current = seen;
              setFace(seen);
            } else if (seen === current) {
              pending = null;
              pendingCount = 0;
            } else {
              pendingCount = seen === pending ? pendingCount + 1 : 1;
              pending = seen;
              if (pendingCount >= 2) {
                current = seen;
                pending = null;
                pendingCount = 0;
                setFace(seen);
              }
            }
            drawFaceBoxes(overlayRef.current, video, dets.map(d => d.box), dets.length > 1 ? '#D0342C' : '#12A25E');
          } catch {
            // a failed frame - try the next one
          }
        } else if (dark) {
          drawFaceBoxes(overlayRef.current, video, []);
        }
      }
      timer = setTimeout(tick, FACE_INTERVAL_MS);
    };
    tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(giveUp);
    };
  }, [phase]);

  // Mic level, the "say something" test, and background noise. Levels only -
  // nothing is recorded.
  useEffect(() => {
    if (phase !== 'live') return;
    const stream = streamRef.current;
    const track = stream?.getAudioTracks()[0];
    if (!track) return;

    const monitor = createMicMonitor(stream);
    if (!monitor) return;
    const detector = createVoiceDetector();
    const startedAt = performance.now();
    let heard = false;

    const onEnded = () => {
      if (cancelledRef.current) return;
      setMicError({
        title: 'The microphone stopped',
        detail: 'It was disconnected, or access was withdrawn. Reconnect it, then try again.',
        canRetry: true,
      });
    };
    track.addEventListener('ended', onEnded);

    const iv = setInterval(() => {
      const now = performance.now();
      setMicMuted(track.muted || !track.enabled);
      setMicSuspended(monitor.state === 'suspended');
      const frame = monitor.read();
      if (!frame) return;
      const r = detector.push(frame, now);
      setMicLevel(Math.round(frame.level * 28) / 28);
      if (r.signalSeen && !heard) {
        heard = true;
        setMicHeard(true);
      }
      if (!heard && now - startedAt > MIC_HINT_AFTER_MS) setMicHint(true);
      if (now - startedAt > 4000 && r.ambient !== null) setNoise(r.ambient > NOISY_DB ? 'noisy' : 'quiet');
    }, VOICE.sampleMs);

    return () => {
      clearInterval(iv);
      track.removeEventListener('ended', onEnded);
      monitor.close();
    };
  }, [phase, audioVersion]);

  // ── Intro / failure ──
  if (phase !== 'live') {
    return (
      <div className="space-y-5">
        <div>
          <h2 className="font-display text-base font-semibold text-ink-900">Environment check</h2>
          <p className="mt-0.5 text-sm text-ink-500 text-pretty">
            This assessment is proctored with your camera and microphone. Before the timer starts we
            check that you are alone, clearly visible and in a quiet room.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {[
            { icon: CameraIcon, label: 'Camera', sub: 'One face, well lit' },
            { icon: MicIcon, label: 'Microphone', sub: 'Allowed and working' },
            { icon: VolumeOffIcon, label: 'Room', sub: 'Quiet, nobody else' },
          ].map(({ icon: Icon, label, sub }) => (
            <div key={label} className="rounded-lg border border-ink-100 bg-ink-50/60 px-2 py-3 text-center">
              <span className="mx-auto grid h-9 w-9 place-items-center rounded-full border border-ink-100 bg-white text-cobalt-600">
                <Icon className="h-4 w-4" />
              </span>
              <p className="mt-2 text-sm font-medium text-ink-900">{label}</p>
              <p className="mt-0.5 text-2xs text-ink-500">{sub}</p>
            </div>
          ))}
        </div>

        <div className="alert alert-warn">
          <VolumeOffIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div className="min-w-0">
            <p className="font-medium">Take this test alone, in a completely quiet room</p>
            <p className="mt-0.5 opacity-90 text-pretty">
              Talking, other voices and other faces are detected throughout and reported to the
              recruiter. Audio is never recorded - only sound levels are checked.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={start}
          disabled={phase === 'requesting'}
          className="btn-primary btn-lg w-full"
        >
          {phase === 'requesting'
            ? <><Spinner size="xs" tone="white" /> Waiting for permission…</>
            : <><CameraIcon /> Start camera &amp; microphone check</>}
        </button>
        {phase === 'requesting' && (
          <p className="text-center text-xs text-ink-500">
            Your browser will ask to use your camera and microphone - choose <strong>Allow</strong>.
          </p>
        )}

        {camFailure && (
          <div className="alert alert-error" role="alert">
            <AlertIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <div className="min-w-0">
              <p className="font-medium">{camFailure.title}</p>
              <p className="mt-1 text-sm leading-relaxed opacity-90 text-pretty">{camFailure.detail}</p>
              {camFailure.canRetry && (
                <button type="button" onClick={start} className="btn-secondary btn-sm mt-2.5">
                  Try again
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── Live check ──
  const faceRow = {
    loading: { state: 'pending', detail: 'Looking for your face…' },
    none: { state: 'fail', detail: 'No face detected' },
    one: { state: 'ok', detail: 'One person - you' },
    many: { state: 'fail', detail: 'More than one person detected' },
    unavailable: { state: 'warn', detail: 'Check unavailable - make sure only you are visible' },
  }[face];
  const lightRow = !light
    ? { state: 'pending', detail: 'Measuring…' }
    : light === 'dark'
      ? { state: 'fail', detail: 'Too dark - turn on a light in front of you' }
      : light === 'dim'
        ? { state: 'warn', detail: 'A little dim - face a light if you can' }
        : { state: 'ok', detail: 'Good' };
  const micRow = micError
    ? { state: 'fail', detail: micError.title }
    : micMuted
      ? { state: 'fail', detail: 'Muted' }
      : micHeard
        ? { state: 'ok', detail: 'Working - we can hear you' }
        : { state: 'pending', detail: 'Say something to test it' };
  const noiseRow = micError
    ? { state: 'pending', detail: 'Needs the microphone' }
    : !noise
      ? { state: 'pending', detail: 'Listening…' }
      : noise === 'noisy'
        ? { state: 'warn', detail: 'Noisy - find a quieter place' }
        : { state: 'ok', detail: 'Quiet' };

  const camOk = videoLive;
  const faceOk = face === 'one' || face === 'unavailable';
  const lightOk = !!light && light !== 'dark';
  const micOk = !micError && micHeard && !micMuted;
  const ready = camOk && faceOk && lightOk && micOk && confirmed;

  const pending = [
    !camOk && 'camera',
    face === 'loading' && 'face check',
    face === 'none' && 'your face in view',
    face === 'many' && 'only you in the frame',
    !lightOk && (light ? 'more light' : 'lighting check'),
    micError && 'microphone access',
    !micError && micMuted && 'unmuted microphone',
    !micError && !micMuted && !micHeard && 'microphone test',
    !confirmed && 'your confirmation',
  ].filter(Boolean);
  const checksPassing = pending.filter(p => p !== 'your confirmation').length === 0;
  const actionNeeded = [faceRow, lightRow, micRow].some(row => row.state === 'fail');

  // The one thing to fix next, explained. Ordered by what blocks hardest.
  let issue = null;
  if (micError) {
    issue = {
      tone: 'error',
      title: micError.title,
      body: micError.detail,
      action: micError.canRetry
        ? { label: micRequesting ? 'Asking…' : 'Try microphone again', onClick: retryMic, disabled: micRequesting }
        : null,
    };
  } else if (face === 'many') {
    issue = {
      tone: 'error',
      title: 'Another person is in view',
      body: 'You must be alone for this assessment - ask anyone nearby to leave the room. If nobody is there, '
        + 'a photo or poster behind you may be read as a face: move it out of view.',
    };
  } else if (light === 'dark') {
    issue = {
      tone: 'error',
      title: 'Your camera image is too dark',
      body: 'Turn on a light in front of you, and make sure nothing is covering the camera.',
    };
  } else if (face === 'none') {
    issue = {
      tone: 'error',
      title: 'We cannot see your face',
      body: 'Sit centred in front of the camera, face a light source, and remove anything covering your face.',
    };
  } else if (micMuted) {
    issue = {
      tone: 'error',
      title: 'Your microphone is muted',
      body: 'Check the mute switch on your headset or keyboard, and your computer\'s sound settings.',
    };
  } else if (micHint && !micHeard) {
    issue = {
      tone: 'warn',
      title: 'We cannot hear anything yet',
      body: 'Speak at a normal volume. If the bars do not move, make sure the right microphone is chosen in your '
        + 'browser\'s site settings (the padlock icon) and that it is not muted.',
    };
  } else if (noise === 'noisy') {
    issue = {
      tone: 'warn',
      title: 'It sounds noisy where you are',
      body: 'Voices and loud sound are flagged during the test. Close the door, switch off any TV or music, '
        + 'or move somewhere quieter.',
    };
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold text-ink-900">Environment check</h2>
          <p className="mt-0.5 text-sm text-ink-500">Fix anything marked below, then start.</p>
        </div>
        <span
          className={`badge whitespace-nowrap ${
            checksPassing ? 'badge-green' : actionNeeded ? 'badge-red' : 'badge-neutral'
          }`}
        >
          {checksPassing
            ? <><CheckIcon className="h-3.5 w-3.5" /> All checks passed</>
            : actionNeeded
              ? <><AlertIcon className="h-3.5 w-3.5" /> Action needed</>
              : <><Spinner size="xs" /> Checking</>}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-[1.3fr_1fr]">
        {/* Live preview. Mirrored like any self-view. */}
        <div
          className={`relative aspect-[4/3] overflow-hidden rounded-xl bg-ink-900 ${
            face === 'many' ? 'ring-4 ring-fail-500' : 'ring-1 ring-ink-200'
          }`}
        >
          <div className="absolute inset-0 -scale-x-100">
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              onPlaying={() => setVideoLive(true)}
              className="h-full w-full object-cover"
              aria-label="Camera preview"
            />
            <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
          </div>

          {/* Framing guide - where the face should sit. */}
          <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
            <div
              className={`aspect-[3/4] h-[72%] rounded-[50%] border-2 border-dashed transition-colors ${
                face === 'one' ? 'border-pass-500/70' : face === 'many' ? 'border-fail-500/80' : 'border-white/35'
              }`}
            />
          </div>

          <span className="absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded bg-ink-900/60 px-2 py-0.5">
            <span className={`h-1.5 w-1.5 rounded-full ${videoLive ? 'bg-fail-500 motion-safe:animate-pulse' : 'bg-ink-300'}`} />
            <span className="font-mono text-[10px] font-medium tracking-eyebrow text-white">
              {videoLive ? 'LIVE' : 'STARTING'}
            </span>
          </span>

          <div className="absolute inset-x-2.5 bottom-2.5 flex justify-center">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium shadow-sm ${
                face === 'one'
                  ? 'bg-pass-600 text-white'
                  : face === 'many' || face === 'none'
                    ? 'bg-fail-600 text-white'
                    : 'bg-ink-900/70 text-white'
              }`}
              role="status"
            >
              {face === 'many' ? <UsersIcon className="h-3.5 w-3.5" /> : <EyeIcon className="h-3.5 w-3.5" />}
              {face === 'one' && 'Face detected'}
              {face === 'none' && 'No face detected'}
              {face === 'many' && 'More than one person'}
              {face === 'loading' && 'Checking…'}
              {face === 'unavailable' && 'Face check unavailable'}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100 bg-white">
            <CheckRow
              icon={CameraIcon}
              label="Camera"
              state={camOk ? 'ok' : 'pending'}
              detail={camOk ? 'Live' : 'Starting…'}
            />
            <CheckRow icon={UsersIcon} label="Only you in frame" state={faceRow.state} detail={faceRow.detail} />
            <CheckRow icon={SunIcon} label="Lighting" state={lightRow.state} detail={lightRow.detail} />
            <CheckRow icon={MicIcon} label="Microphone" state={micRow.state} detail={micRow.detail} />
            <CheckRow icon={VolumeOffIcon} label="Room noise" state={noiseRow.state} detail={noiseRow.detail} />
          </ul>

          {/* The mic test: the bars have to move before Start unlocks. */}
          <div className="rounded-xl border border-ink-100 bg-ink-50/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="eyebrow">Microphone test</p>
              {micHeard && !micError && (
                <span className="flex items-center gap-1 text-xs font-medium text-pass-700">
                  <CheckIcon className="h-3.5 w-3.5" /> Heard you
                </span>
              )}
            </div>
            <MicMeter level={micLevel} active={!micError} size="lg" bars={20} className="mt-2" />
            <p className="mt-2 text-xs leading-relaxed text-ink-500 text-pretty">
              {micError
                ? 'The microphone is not available yet.'
                : micHeard
                  ? 'Your microphone is working. From here on, stay silent.'
                  : <>Say <span className="font-medium text-ink-700">"testing, one, two, three"</span> out loud - the bars should move.</>}
            </p>
            {micSuspended && !micError && (
              <p className="mt-1.5 text-xs text-warn-700">Tap anywhere on the page to start the level meter.</p>
            )}
          </div>
        </div>
      </div>

      {issue && (
        <div className={`alert ${issue.tone === 'warn' ? 'alert-warn' : 'alert-error'}`} role="alert">
          <AlertIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div className="min-w-0">
            <p className="font-medium">{issue.title}</p>
            <p className="mt-0.5 text-sm leading-relaxed opacity-90 text-pretty">{issue.body}</p>
            {issue.action && (
              <button
                type="button"
                onClick={issue.action.onClick}
                disabled={issue.action.disabled}
                className="btn-secondary btn-sm mt-2.5"
              >
                {issue.action.label}
              </button>
            )}
          </div>
        </div>
      )}

      {/* The rules, stated once more where they apply. */}
      <div className="rounded-xl border border-ink-100 p-4">
        <p className="eyebrow">Rules while the test runs</p>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {RULES.map(({ icon: Icon, title, body }, i) => (
            <li
              key={title}
              className={`flex gap-2.5 ${i === RULES.length - 1 ? 'sm:col-span-2' : ''}`}
            >
              <span className="mt-0.5 grid h-7 w-7 flex-shrink-0 place-items-center rounded-md border border-ink-100 bg-white text-cobalt-600">
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink-900">{title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-500 text-pretty">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <label
        className={`flex cursor-pointer select-none items-start gap-3 rounded-lg border p-3.5 transition-colors ${
          confirmed ? 'border-cobalt-200 bg-cobalt-50/60' : 'border-ink-200 hover:border-ink-300 hover:bg-ink-50/60'
        }`}
      >
        <input
          type="checkbox"
          checked={confirmed}
          onChange={e => setConfirmed(e.target.checked)}
          className="mt-0.5 h-4 w-4 flex-shrink-0 accent-cobalt-600"
        />
        <span className="text-sm text-ink-700">
          I am alone in a quiet room. Nobody will enter, speak to me or help me until I finish, and I
          understand that my camera and microphone are monitored and every flag is reported to the
          recruiter.
        </span>
      </label>

      <div>
        <button
          type="button"
          onClick={onStart}
          disabled={!ready || submitting}
          className="btn-primary btn-lg w-full"
        >
          {submitting
            ? <><Spinner size="xs" tone="white" /> Starting…</>
            : <>Start assessment <ArrowRightIcon /></>}
        </button>
        {!ready && !submitting && (
          <p className="mt-2 text-center text-xs text-ink-400">
            Still needed: {pending.join(', ')}
          </p>
        )}
      </div>
    </div>
  );
}
