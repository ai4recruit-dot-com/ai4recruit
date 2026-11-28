import { useEffect, useRef, useState } from 'react';
import { createMicMonitor, createVoiceDetector, VOICE } from '../../lib/micMonitor.js';
import MicMeter from './MicMeter.jsx';
import {
  AlertIcon,
  ArrowRightIcon,
  CameraIcon,
  CheckIcon,
  MicIcon,
  SunIcon,
  UsersIcon,
  VolumeOffIcon,
  WifiIcon,
  WindowIcon,
} from '../ui/index.jsx';

/**
 * A ready check shown over the live interview room before the candidate
 * settles in: camera preview, a mic level meter, and quiet-room guidance.
 *
 * Presentation only. It reads the stream the room already acquired - it never
 * asks for media itself and never touches the peer connection or socket - so
 * the call's signalling is exactly what it was. That is also why it says the
 * candidate is already connected: the room joined on arrival, as it always has.
 */

const GUIDANCE = [
  { icon: VolumeOffIcon, text: 'Sit in a quiet room and close the door. Switch off TV, music and notifications.' },
  { icon: UsersIcon, text: 'Be alone. Nobody else should be in the room or prompting you.' },
  { icon: SunIcon, text: 'Face a light and keep your whole face in frame.' },
  { icon: MicIcon, text: 'Headphones help: they stop the interviewer hearing their own echo.' },
  { icon: WindowIcon, text: 'Close other apps that use the camera or microphone, such as Zoom or Teams.' },
];

function Row({ icon: Icon, label, ok, pending, detail }) {
  const tone = ok ? 'text-pass-500' : pending ? 'text-ink-400' : 'text-warn-500';
  return (
    <li className="flex items-center gap-3 py-2">
      <span className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md bg-ink-700 text-ink-200">
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-white">{label}</p>
        <p className={`truncate text-xs ${tone}`}>{detail}</p>
      </div>
      {ok
        ? <span className="grid h-5 w-5 place-items-center rounded-full bg-pass-500 text-white"><CheckIcon className="h-3 w-3" /></span>
        : <span className={`h-2 w-2 rounded-full ${pending ? 'bg-ink-500' : 'bg-warn-500'}`} />}
    </li>
  );
}

export default function InterviewLobby({
  stream,
  mediaState,
  mediaError,
  onRetryMedia,
  micOn,
  camOn,
  connected,
  counterpartName,
  onJoin,
}) {
  const videoRef = useRef(null);
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !stream) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => {});
  }, [stream, mediaState]);

  // Levels only, from the same audio track the call sends. Reading it through
  // an analyser does not change what the other side receives.
  useEffect(() => {
    if (!stream || mediaState !== 'live') return;
    const monitor = createMicMonitor(stream);
    if (!monitor) return;
    const detector = createVoiceDetector();
    const iv = setInterval(() => {
      const frame = monitor.read();
      if (!frame) return;
      const r = detector.push(frame, performance.now());
      setLevel(Math.round(frame.level * 24) / 24);
      if (r.signalSeen) setHeard(true);
    }, VOICE.sampleMs);
    return () => {
      clearInterval(iv);
      monitor.close();
    };
  }, [stream, mediaState]);

  const live = mediaState === 'live';

  return (
    <div
      className="fixed inset-0 z-[60] overflow-y-auto bg-ink-900/95 px-4 py-8 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="interview-lobby-title"
    >
      <div className="mx-auto w-full max-w-3xl animate-fade-up">
        <p className="eyebrow text-ink-400">Ready check</p>
        <h1 id="interview-lobby-title" className="mt-1 font-display text-2xl font-semibold text-white">
          Get ready for your interview
        </h1>
        <p className="mt-1 text-sm text-ink-300 text-pretty">
          You are already connected to the room - {counterpartName} can see and hear you as soon as
          they join. Take a moment to check your setup.
        </p>

        <div className="mt-6 grid gap-5 md:grid-cols-[1.3fr_1fr]">
          <div className="space-y-3">
            <div className="relative aspect-video overflow-hidden rounded-xl bg-black ring-1 ring-ink-700">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full -scale-x-100 object-cover"
                aria-label="Your camera preview"
              />
              {(!live || !camOn) && (
                <div className="absolute inset-0 grid place-items-center px-4 text-center">
                  <p className="text-sm text-ink-400">
                    {mediaState === 'requesting'
                      ? 'Starting your camera…'
                      : !live
                        ? 'Camera not started'
                        : 'Your camera is off'}
                  </p>
                </div>
              )}
              <span className="absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded bg-ink-900/70 px-2 py-0.5">
                <span className={`h-1.5 w-1.5 rounded-full ${live && camOn ? 'bg-pass-500' : 'bg-ink-400'}`} />
                <span className="font-mono text-[10px] font-medium tracking-eyebrow text-white">
                  {live && camOn ? 'PREVIEW' : 'OFF'}
                </span>
              </span>
            </div>

            <div className="rounded-xl bg-ink-800 p-3 ring-1 ring-ink-700">
              <div className="flex items-center justify-between gap-2">
                <p className="eyebrow text-ink-400">Microphone</p>
                {heard && micOn && (
                  <span className="flex items-center gap-1 text-xs font-medium text-pass-500">
                    <CheckIcon className="h-3.5 w-3.5" /> Working
                  </span>
                )}
              </div>
              <MicMeter level={level} active={live && micOn} size="lg" bars={24} variant="dark" className="mt-2" />
              <p className="mt-2 text-xs text-ink-400">
                {!live
                  ? 'Waiting for your microphone…'
                  : !micOn
                    ? 'You are muted - you can unmute from the top bar once you continue.'
                    : heard
                      ? 'We can hear you.'
                      : 'Say a few words - the bars should move.'}
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <ul className="divide-y divide-ink-700 rounded-xl bg-ink-800 px-3 ring-1 ring-ink-700">
              <Row
                icon={CameraIcon}
                label="Camera"
                ok={live && camOn}
                pending={mediaState === 'requesting' || mediaState === 'idle'}
                detail={live ? (camOn ? 'On' : 'Off') : mediaState === 'requesting' ? 'Starting…' : 'Not available'}
              />
              <Row
                icon={MicIcon}
                label="Microphone"
                ok={live && micOn && heard}
                pending={live && micOn && !heard}
                detail={!live ? 'Not available' : !micOn ? 'Muted' : heard ? 'Working' : 'Say something to test'}
              />
              <Row
                icon={WifiIcon}
                label="Interview room"
                ok={connected}
                pending={!connected}
                detail={connected ? 'Connected' : 'Connecting…'}
              />
            </ul>

            <div className="rounded-xl bg-ink-800 p-3 ring-1 ring-ink-700">
              <p className="eyebrow text-ink-400">For a smooth interview</p>
              <ul className="mt-2 space-y-2">
                {GUIDANCE.map(({ icon: Icon, text }) => (
                  <li key={text} className="flex gap-2.5 text-xs leading-relaxed text-ink-300">
                    <Icon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-cobalt-300" />
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {mediaError && (
          <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-warn-700/60 bg-warn-700/15 p-3 text-sm text-warn-100">
            <AlertIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <div className="min-w-0">
              <p>{mediaError}</p>
              <button
                type="button"
                onClick={onRetryMedia}
                className="mt-2 rounded-md bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                Try again
              </button>
            </div>
          </div>
        )}

        <div className="mt-6 flex flex-col items-center gap-2">
          <button type="button" onClick={onJoin} className="btn-primary btn-lg w-full sm:w-auto sm:px-10">
            Continue to interview <ArrowRightIcon />
          </button>
          {live && micOn && !heard && (
            <p className="text-xs text-ink-500">Your microphone has not picked anything up yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}
