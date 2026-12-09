// Enforcing on the server what the assessment page only enforced in the browser.
//
// Two gaps, both the same shape: the client behaved correctly and the API took
// its word for it.
//
//   1. ORDER. The session record carries `currentTopicIndex`, but nothing ever
//      read it. So a candidate could ask for topic 3's questions before
//      touching topic 1 - collecting every question in the paper up front,
//      then answering them at leisure in whatever order suited them. The UI
//      always goes in order, which is exactly why nobody noticed.
//
//   2. TIME. The per-question countdown and the per-topic limit lived entirely
//      in a setTimeout. Nothing recorded when the questions were handed over
//      and nothing checked how long the answers took to come back, so a
//      candidate could take an hour over a ten-minute topic.
//
// Neither fix changes the honest path: a candidate working through the paper in
// order, at the intended pace, sees no difference at all.

/**
 * The only topic this session may be served next.
 *
 * The lowest index that has not been submitted. Deliberately derived from
 * `topicResults` rather than trusted from `currentTopicIndex`: the results are
 * the record of what actually happened, and the counter is a convenience that
 * could drift.
 */
export function nextTopicDue(assessment, session) {
  const done = new Set((session?.topicResults || []).map(r => r.topicIndex));
  const total = (assessment?.topics || []).length;
  for (let i = 0; i < total; i += 1) {
    if (!done.has(i)) return i;
  }
  return total;      // everything is finished
}

/**
 * May this session be served `idx` right now?
 *
 * Returns null when it may, or an { error, code } to answer with.
 */
export function topicAccessError(assessment, session, idx) {
  const total = (assessment?.topics || []).length;

  if (!Number.isInteger(idx) || idx < 0 || idx >= total) {
    return { status: 404, error: 'Topic not found', code: 'TOPIC_NOT_FOUND' };
  }

  if ((session?.topicResults || []).some(r => r.topicIndex === idx)) {
    return {
      status: 400,
      error: 'This topic has already been submitted',
      code: 'TOPIC_ALREADY_SUBMITTED',
    };
  }

  const due = nextTopicDue(assessment, session);
  if (idx !== due) {
    // Says which one is next rather than just refusing, so a client that has
    // genuinely lost its place can recover instead of guessing.
    return {
      status: 409,
      error: 'Sections must be completed in order.',
      code: 'TOPIC_OUT_OF_SEQUENCE',
      nextTopicIndex: due,
    };
  }

  return null;
}

/**
 * How long this topic is allowed to take, in seconds.
 *
 * A code topic carries its own limit. An MCQ topic is priced per question, so
 * the allowance is the per-question time multiplied by the number served.
 */
export function topicAllowanceSeconds(topic, questionCount) {
  if (!topic) return null;
  if (topic.type === 'code') return Number(topic.timeLimit) || 45 * 60;
  // A case study is timed as a whole, like a coding topic.
  if (topic.type === 'case') return Number(topic.timeLimit) || 30 * 60;

  const perQuestion = Number(topic.timePerQuestion) || 0;
  const count = Number(questionCount) || 0;
  if (!perQuestion || !count) return null;
  return perQuestion * count;
}

/**
 * A grace margin on top of the allowance.
 *
 * The clock starts when the server hands the questions over, but the candidate
 * only sees them once they have downloaded and rendered - and the submit has
 * to travel back. Without slack, a slow connection would be recorded as
 * cheating. 25%, floored at 60 seconds, is generous enough that no honest
 * attempt trips it and tight enough that an hour over a ten-minute topic still
 * does.
 */
export function graceSeconds(allowance) {
  return Math.max(60, Math.round(allowance * 0.25));
}

/**
 * Was this submission late, and by how much?
 *
 * Returns null when it was in time, or details when it was not. Reporting
 * rather than refusing is deliberate: a hard rejection would throw away a
 * candidate's real work over a network stall, and the recruiter - who can see
 * the flag alongside the score - is better placed to judge than a timeout is.
 */
export function lateness(servedAt, allowanceSeconds, now = Date.now()) {
  if (!servedAt || !allowanceSeconds) return null;

  const elapsed = Math.round((now - new Date(servedAt).getTime()) / 1000);
  if (!Number.isFinite(elapsed) || elapsed < 0) return null;

  const limit = allowanceSeconds + graceSeconds(allowanceSeconds);
  if (elapsed <= limit) return null;

  return {
    elapsedSeconds: elapsed,
    allowanceSeconds,
    graceSeconds: graceSeconds(allowanceSeconds),
    overBySeconds: elapsed - limit,
  };
}
