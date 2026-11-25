import { useEffect, useRef, useState } from 'react';

const RADIUS = 45;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/* Palette tokens rather than raw hex, so the timer greys, ambers and reds are
   the same ones the rest of the product grades with. */
const TRACK = '#E3E8EF';        // ink-100
const NORMAL = '#1F3AE0';       // cobalt-600
const WARNING = '#D18F00';      // warn-500
const CRITICAL = '#D0342C';     // fail-600

function clockFace(seconds) {
  if (seconds < 60) return `${seconds}`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * `paused` stops the clock without resetting it.
 *
 * Added for the camera gate: when proctoring loses the camera the questions are
 * covered, and running the clock behind a screen the candidate cannot answer
 * through would charge them for a fault that is not theirs. Defaults to false,
 * so every existing use ticks exactly as before.
 */
export default function Timer({ seconds, onExpire, paused = false, key: resetKey }) {
  const [remaining, setRemaining] = useState(seconds);
  const intervalRef = useRef(null);
  const expiredRef = useRef(false);

  useEffect(() => {
    setRemaining(seconds);
    expiredRef.current = false;
  }, [seconds, resetKey]);

  useEffect(() => {
    clearInterval(intervalRef.current);
    if (paused) return undefined;

    intervalRef.current = setInterval(() => {
      setRemaining(prev => {
        if (prev <= 1) {
          clearInterval(intervalRef.current);
          if (!expiredRef.current) {
            expiredRef.current = true;
            setTimeout(onExpire, 0);
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(intervalRef.current);
  }, [seconds, resetKey, paused, onExpire]);

  const progress = seconds > 0 ? remaining / seconds : 0;
  const dashOffset = CIRCUMFERENCE * (1 - progress);
  const isWarning = remaining <= seconds * 0.3;
  const isCritical = remaining <= 10;
  const color = isCritical ? CRITICAL : isWarning ? WARNING : NORMAL;

  return (
    <div className="flex flex-col items-center gap-1">
      <div className={`relative h-20 w-20 sm:h-24 sm:w-24 ${isCritical ? 'motion-safe:animate-pulse' : ''}`}>
        <svg className="h-full w-full -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r={RADIUS} fill="none" stroke={TRACK} strokeWidth="8" />
          <circle
            cx="50" cy="50" r={RADIUS}
            fill="none" stroke={color} strokeWidth="8" strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            style={{ transition: 'stroke-dashoffset 1s linear, stroke 0.3s' }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="font-mono text-lg font-semibold tabular-nums sm:text-xl" style={{ color }}>
            {clockFace(remaining)}
            {remaining < 60 && <span className="text-xs">s</span>}
          </span>
        </div>
      </div>
      {/* Announced politely so a screen-reader user is warned without the
          count being read out every single second. */}
      <span className="text-2xs uppercase tracking-eyebrow text-ink-400" aria-live="polite">
        {isCritical ? 'Almost up' : 'Time left'}
      </span>
    </div>
  );
}
