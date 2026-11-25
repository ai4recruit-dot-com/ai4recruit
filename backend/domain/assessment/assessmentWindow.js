// The optional window an assessment is open for.
//
// A recruiter running a live drive wants everyone sitting the same paper at the
// same hour - "3 to 4, everybody" - rather than a link that works whenever each
// candidate gets round to it. That is what this describes: an absolute start
// and end, not a recurring daily slot, because the honest question is "which
// hour on which day".
//
// Optional throughout. An assessment with no window behaves exactly as it did
// before this existed, which is why every function here treats an absent window
// as "open" rather than as a missing configuration to complain about.
//
// This is separate from `expiresAt`. Expiry is the link's shelf life - after it
// the invitation is stale. A window is a sitting: it has a beginning as well as
// an end, and reaching the end finalises attempts that are already under way
// instead of only refusing new ones.

import { badRequest } from '../../shared/validate.js';

/** Milliseconds either side that we treat as "close enough" to the boundary. */
const CLOCK_SKEW_MS = 5_000;

function parseInstant(value, field) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw badRequest(`${field} is not a valid date and time`);
  }
  return date;
}

/**
 * Validates a window from a request body.
 *
 * Returns null when neither end is given - the ordinary case of an assessment
 * with no schedule. Half a window is rejected rather than guessed at: a start
 * with no end is an assessment that never closes, which is what leaving the
 * window off already means, and an end with no start reads as an expiry date
 * that would silently behave differently from the expiry field next to it.
 */
export function normalizeWindow(input) {
  if (!input || typeof input !== 'object') return null;

  const rawOpens = input.opensAt ?? null;
  const rawCloses = input.closesAt ?? null;

  const hasOpens = rawOpens !== null && rawOpens !== undefined && rawOpens !== '';
  const hasCloses = rawCloses !== null && rawCloses !== undefined && rawCloses !== '';

  if (!hasOpens && !hasCloses) return null;
  if (hasOpens !== hasCloses) {
    throw badRequest('A window needs both a start and an end time, or neither.');
  }

  const opensAt = parseInstant(rawOpens, 'Window start');
  const closesAt = parseInstant(rawCloses, 'Window end');

  if (closesAt.getTime() <= opensAt.getTime()) {
    throw badRequest('The window must end after it starts.');
  }
  if (closesAt.getTime() <= Date.now()) {
    throw badRequest('That window has already closed. Pick a time in the future.');
  }

  return { opensAt: opensAt.toISOString(), closesAt: closesAt.toISOString() };
}

/**
 * Where `now` sits relative to the assessment's window.
 *
 * `state` is 'none' when no window is set, so callers can tell "no schedule"
 * apart from "scheduled and currently open" without comparing dates again.
 */
export function windowState(assessment, now = new Date()) {
  const w = assessment?.window;
  if (!w?.opensAt || !w?.closesAt) {
    return { configured: false, state: 'none', opensAt: null, closesAt: null };
  }

  const t = now.getTime();
  const opens = new Date(w.opensAt).getTime();
  const closes = new Date(w.closesAt).getTime();

  let state = 'open';
  if (t + CLOCK_SKEW_MS < opens) state = 'before';
  else if (t - CLOCK_SKEW_MS >= closes) state = 'closed';

  return {
    configured: true,
    state,
    opensAt: w.opensAt,
    closesAt: w.closesAt,
    // How long is left, for the countdown the candidate sees. Never negative.
    secondsRemaining: state === 'open' ? Math.max(0, Math.round((closes - t) / 1000)) : 0,
  };
}

/** Has the window closed? True only when one is configured and has passed. */
export function isWindowClosed(assessment, now = new Date()) {
  return windowState(assessment, now).state === 'closed';
}

/**
 * The refusal for someone trying to start or continue outside the window, or
 * null when they may proceed.
 *
 * "Not yet" and "no longer" are different answers and are given different
 * codes: the first is worth waiting for and carries the time to come back, the
 * second is final.
 */
export function windowAccessError(assessment, now = new Date()) {
  const w = windowState(assessment, now);
  if (w.state === 'none' || w.state === 'open') return null;

  if (w.state === 'before') {
    return {
      status: 425,
      error: 'This assessment has not opened yet.',
      code: 'WINDOW_NOT_OPEN',
      opensAt: w.opensAt,
      closesAt: w.closesAt,
    };
  }

  return {
    status: 410,
    error: 'This assessment is closed. The scheduled window has ended.',
    code: 'WINDOW_CLOSED',
    opensAt: w.opensAt,
    closesAt: w.closesAt,
  };
}

/**
 * Finalises an attempt that was still running when the window closed.
 *
 * Mutates the session the way a last topic submission would: whatever was
 * answered stands, and nothing is invented for the topics that were not
 * reached. Scoring one of those as zero would be a claim the candidate failed
 * it rather than never saw it, and the two look identical afterwards.
 *
 * Returns true when it changed something, so the caller only writes when there
 * is a change to write.
 */
export function closeOutSession(session, closesAt) {
  if (!session || session.status === 'completed') return false;

  session.status = 'completed';
  session.completedAt = new Date().toISOString();
  session.closedByWindow = true;
  // The scheduled end, not the moment we noticed - a sweep that runs late must
  // not make the attempt look longer than it was allowed to be.
  session.windowClosedAt = closesAt || session.completedAt;
  return true;
}
