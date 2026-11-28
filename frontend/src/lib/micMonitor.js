// Listening to the microphone during a proctored attempt - levels only.
//
// Nothing here records audio. An AnalyserNode is read a few times a second for
// a loudness figure and two shape measurements, those numbers drive the level
// meter and the "someone is talking" check, and the samples are discarded. No
// buffer is kept, nothing is encoded, and nothing leaves the browser except
// the name of an event.

/**
 * Detection thresholds. Levels are dBFS of the RMS over one analyser window
 * (~43 ms): a quiet room sits around -60, normal speech at laptop distance
 * around -35 to -20.
 */
export const VOICE = {
  sampleMs: 100,
  // The decision looks at a rolling window and asks how much of it was voice.
  // 2.1 s of voiced sound inside 6 s is a sentence or an exchange; a cough,
  // a sneeze or a single "hmm" is well under a second.
  windowMs: 6000,
  activeFraction: 0.35,
  // A frame is loud when it clears an absolute floor, or this far above the
  // room's own background, whichever is higher - so a fan does not count.
  minDb: -45,
  overFloorDb: 12,
  // The background estimate may not creep above this. Without a ceiling,
  // steady talking would slowly teach it that talking is the background.
  floorCeilDb: -50,
  // Voiced speech is periodic (a pitch between ~75 and 400 Hz); keyboard
  // clicks, taps and fan noise are not. This is what keeps typing in a coding
  // round from reading as conversation.
  minPeriodicity: 0.5,
  // Sound that is not periodic still counts when it is this much louder and
  // not a click (peak far above RMS) - a TV, music, a loud room.
  loudNoiseOverDb: 15,
  maxCrest: 6,
  // One episode, one event: it ends after this much quiet, and a new one is
  // never reported sooner than the cooldown after the last.
  quietResetMs: 4000,
  cooldownMs: 30000,
  // Digital silence - what a muted OS input actually delivers. A working mic
  // always has some noise floor, so a flat line this long means it is off.
  flatDb: -100,
  flatMs: 10000,
  // The pre-start mic test: a sound this far over the background, above an
  // absolute minimum, for this many samples, proves the mic is live.
  signalOverFloorDb: 10,
  signalMinDb: -65,
  signalFrames: 3,
};

/**
 * Audio constraints for proctoring. Automatic gain is off because it rescales
 * the signal over time, which would make the same noise read differently from
 * one minute to the next. Noise suppression stays on: it removes steady hiss
 * and hum, which are not what is being listened for.
 */
export const MIC_CONSTRAINTS = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
};

/** dBFS -> 0..1 for a meter: -70 is empty, -20 is full. */
export function meterLevel(db) {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 70) / 50));
}

export function audioAnalysisSupported() {
  return typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
}

/**
 * Normalised autocorrelation peak over the human pitch range, on a 4x
 * decimated copy of the window to keep the cost trivial. ~0 for noise and
 * clicks, 0.6-0.9 for a voiced vowel.
 *
 * The peak is only searched for after the correlation has first dipped:
 * any smooth, low-frequency signal (rumble, hum) correlates highly with
 * itself at short lags, and that is not pitch.
 */
function periodicity(samples, sampleRate) {
  const step = 4;
  const n = Math.floor(samples.length / step);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * step;
    x[i] = (samples[o] + samples[o + 1] + samples[o + 2] + samples[o + 3]) / 4;
  }
  const rate = sampleRate / step;
  const minLag = Math.max(2, Math.floor(rate / 400));
  const maxLag = Math.min(n - 32, Math.ceil(rate / 75));
  let best = 0;
  let dipped = false;
  for (let lag = 1; lag <= maxLag; lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = 0; i + lag < n; i++) {
      const a = x[i], b = x[i + lag];
      xy += a * b; xx += a * a; yy += b * b;
    }
    const r = xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
    if (!dipped) { if (r < 0.2) dipped = true; continue; }
    if (lag >= minLag && r > best) best = r;
  }
  return best;
}

/**
 * Opens an analyser on the stream's audio track. Returns null when the
 * browser has no Web Audio or the stream has no audio.
 *
 * `read()` returns { db, peak, crest, periodicity, level } for the latest
 * window, or null while the audio context is suspended (a suspended context
 * reads as silence, and silence would look like a muted mic).
 */
export function createMicMonitor(stream) {
  if (!audioAnalysisSupported()) return null;
  const track = stream?.getAudioTracks?.()[0];
  if (!track) return null;

  const Ctx = window.AudioContext || window.webkitAudioContext;
  let ctx;
  try { ctx = new Ctx(); } catch { return null; }

  const source = ctx.createMediaStreamSource(new MediaStream([track]));
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  // Routed to the output through a zero gain: some engines (Safari) do not
  // pull audio through a graph that ends nowhere. Gain 0 means no feedback.
  const sink = ctx.createGain();
  sink.gain.value = 0;
  source.connect(analyser);
  analyser.connect(sink);
  sink.connect(ctx.destination);

  const buf = new Float32Array(analyser.fftSize);
  const bytes = analyser.getFloatTimeDomainData ? null : new Uint8Array(analyser.fftSize);

  // Browsers start an AudioContext suspended until the page has had a user
  // gesture. Any later tap or key press is enough to wake it.
  const resume = () => { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); };
  resume();
  window.addEventListener('pointerdown', resume, true);
  window.addEventListener('keydown', resume, true);

  function read() {
    if (ctx.state !== 'running') return null;
    if (bytes) {
      analyser.getByteTimeDomainData(bytes);
      for (let i = 0; i < bytes.length; i++) buf[i] = (bytes[i] - 128) / 128;
    } else {
      analyser.getFloatTimeDomainData(buf);
    }
    let sum = 0, peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      sum += v * v;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(sum / buf.length);
    const db = rms > 0 ? 20 * Math.log10(rms) : -Infinity;
    return {
      db,
      peak,
      crest: rms > 0 ? peak / rms : 0,
      // Only worth computing when there is something to classify.
      periodicity: db > -70 ? periodicity(buf, ctx.sampleRate) : 0,
      level: meterLevel(db),
    };
  }

  function close() {
    window.removeEventListener('pointerdown', resume, true);
    window.removeEventListener('keydown', resume, true);
    try { source.disconnect(); analyser.disconnect(); sink.disconnect(); } catch { /* already gone */ }
    ctx.close().catch(() => {});
  }

  return { read, close, resume, get state() { return ctx.state; } };
}

/**
 * Turns a stream of analyser frames into decisions. Pure logic - no audio, no
 * timers - so the episode and throttle rules can be reasoned about (and run)
 * on their own.
 *
 * push(frame, nowMs) returns:
 *   loud        this frame counts as voice / loud sound
 *   episode     a reported episode is still going
 *   floor       background estimate (dBFS)
 *   ambient     background, uncapped - for telling the candidate the room is noisy
 *   signalSeen  latched once a clear sound has been heard (pre-start mic test)
 *   events      'voice-detected' | 'mic-silent' | 'mic-restored'
 */
export function createVoiceDetector(overrides = {}) {
  const cfg = { ...VOICE, ...overrides };
  const size = Math.max(1, Math.round(cfg.windowMs / cfg.sampleMs));
  const ring = new Uint8Array(size);
  let idx = 0, active = 0;
  let floor = null, ambient = null;
  let episode = false, quietSince = null, lastReport = -Infinity;
  let flatSince = null, flat = false;
  let signalRun = 0, signalSeen = false;

  function track(est, db, ceil) {
    if (est === null) return Math.min(ceil, Math.max(-100, db));
    // Falls quickly, rises slowly (~10 s), so a burst of sound barely moves it.
    const next = db < est ? est + (db - est) * 0.3 : est + (db - est) * 0.01;
    return Math.min(ceil, Math.max(-100, next));
  }

  return {
    push(frame, now) {
      const events = [];
      const db = frame && Number.isFinite(frame.db) ? frame.db : -Infinity;

      if (Number.isFinite(db)) {
        floor = track(floor, db, cfg.floorCeilDb);
        ambient = track(ambient, db, 0);
      }

      const threshold = Math.max(cfg.minDb, (floor ?? -100) + cfg.overFloorDb);
      const voiced = db >= threshold && (frame?.periodicity || 0) >= cfg.minPeriodicity;
      const loudNoise = db >= threshold + cfg.loudNoiseOverDb && (frame?.crest || 99) <= cfg.maxCrest;
      const loud = voiced || loudNoise;

      active += (loud ? 1 : 0) - ring[idx];
      ring[idx] = loud ? 1 : 0;
      idx = (idx + 1) % size;
      // Divided by the full window, not the frames seen so far, so the first
      // second of a session cannot trip it on a handful of frames.
      const fraction = active / size;

      if (!episode && fraction >= cfg.activeFraction && now - lastReport >= cfg.cooldownMs) {
        episode = true;
        lastReport = now;
        quietSince = null;
        events.push('voice-detected');
      }
      if (episode) {
        if (loud) quietSince = null;
        else if (quietSince === null) quietSince = now;
        if (quietSince !== null && now - quietSince >= cfg.quietResetMs) episode = false;
      }

      if (db <= cfg.flatDb) {
        if (flatSince === null) flatSince = now;
        if (!flat && now - flatSince >= cfg.flatMs) { flat = true; events.push('mic-silent'); }
      } else {
        flatSince = null;
        if (flat) { flat = false; events.push('mic-restored'); }
      }

      if (!signalSeen) {
        const heard = db >= cfg.signalMinDb && floor !== null && db >= floor + cfg.signalOverFloorDb;
        signalRun = heard ? signalRun + 1 : signalRun;
        if (signalRun >= cfg.signalFrames) signalSeen = true;
      }

      return { loud, episode, fraction, floor, ambient, threshold, signalSeen, flat, events };
    },
  };
}
