import { store } from '../data/store.js';
import { gradeWrittenAnswers, gradeCaseAnswer } from './answerGrader.js';
import { POINTS_PER_ANSWER } from '../domain/assessment/competency.js';

/**
 * Marks a submitted case-study or written topic in the background.
 *
 * The candidate is never kept waiting for the AI: the answers are saved with
 * `grading.status = 'pending'` and the next topic loads straight away. This
 * runs after the response has gone, writes the marks onto the session, and
 * moves the session's running total by the difference.
 *
 * If the process restarts mid-way the topic simply stays pending; loading the
 * results picks up anything pending for too long (see `healPendingGrades`),
 * and the recruiter can press Re-grade on anything that failed.
 */

const inFlight = new Set();
const STALE_PENDING_MS = 5 * 60 * 1000;

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

export function topicItems(topic, setIndex, key) {
  const sets = Array.isArray(topic?.[key]) ? topic[key] : [];
  return sets[setIndex] || sets[0] || [];
}

/** Re-totals one topic result after its answers' marks changed. */
export function retotal(session, result) {
  const before = Number(result.score) || 0;
  result.score = round1((result.answers || []).reduce((s, a) => s + (Number(a.score) || 0), 0));
  result.total = (result.answers || []).length * POINTS_PER_ANSWER;
  session.totalScore = round1((Number(session.totalScore) || 0) + result.score - before);
}

export async function gradeTopicResult(assessmentId, sessionId, topicIndex, { force = false } = {}) {
  const key = `${assessmentId}:${sessionId}:${topicIndex}`;
  if (inFlight.has(key)) return { skipped: 'in-flight' };
  inFlight.add(key);

  try {
    const assessment = await store.getAssessmentDoc(assessmentId);
    const session = assessment ? await store.getSession(assessmentId, sessionId) : null;
    const result = (session?.topicResults || []).find(r => r.topicIndex === topicIndex);
    const topic = assessment?.topics?.[topicIndex];
    if (!result || !topic) return { skipped: 'missing' };
    if (!force && result.grading?.status === 'done') return { skipped: 'done' };

    const ctx = { skill: topic.name, position: assessment.position, provider: assessment.aiProvider || undefined };
    const setIndex = Number.isInteger(result.setIndex) ? result.setIndex : 0;
    let marks;
    let used = {};

    if (result.type === 'written') {
      const defs = topicItems(topic, setIndex, 'questionSets');
      const items = result.answers.map(a => {
        const def = defs.find(q => q.id === a.questionId) || {};
        return { question: a.question, kind: def.kind, idealAnswer: def.idealAnswer, keyPoints: def.keyPoints, answer: a.answer };
      });
      const graded = await gradeWrittenAnswers({ ...ctx, items });
      marks = graded.grades;
      used = { provider: graded.provider, model: graded.model };
    } else if (result.type === 'case') {
      const defs = topicItems(topic, setIndex, 'caseSets');
      marks = [];
      // One case at a time: each may carry photos, and one oversized request
      // failing should not take the others' marks with it.
      for (const a of result.answers) {
        const def = defs.find(c => c.id === a.caseId) || { title: a.title, scenario: '', tasks: [], rubric: [] };
        const images = (await Promise.all((a.imageIds || []).map(id => store.getAnswerImage(assessmentId, id))))
          .map(rec => rec?.dataUrl)
          .filter(Boolean);
        // eslint-disable-next-line no-await-in-loop
        const graded = await gradeCaseAnswer({ ...ctx, caseStudy: def, answer: a.answer, images });
        marks.push(graded);
        if (graded.provider) used = { provider: graded.provider, model: graded.model };
      }
    } else {
      return { skipped: 'not-ai-graded' };
    }

    await store.updateSession(assessmentId, sessionId, (s) => {
      const r = (s.topicResults || []).find(x => x.topicIndex === topicIndex);
      if (!r) return;
      r.answers = r.answers.map((a, i) => {
        // A mark the recruiter set by hand is theirs; a re-grade does not undo it.
        if (a.manual) return a;
        const { provider, model, ...m } = marks[i] || {};
        return { ...a, ...m, score: round1(m.score) };
      });
      retotal(s, r);
      r.grading = {
        status: 'done',
        gradedAt: new Date().toISOString(),
        provider: used.provider || null,
        model: used.model || null,
        needsReview: r.answers.some(a => a.needsReview) || undefined,
      };
    });
    return { graded: true };
  } catch (err) {
    console.error(`[grading] ${key} failed:`, err.message);
    await store.updateSession(assessmentId, sessionId, (s) => {
      const r = (s.topicResults || []).find(x => x.topicIndex === topicIndex);
      if (r) r.grading = { status: 'failed', error: String(err.message || err).slice(0, 300), at: new Date().toISOString() };
    }).catch(() => {});
    return { failed: err.message };
  } finally {
    inFlight.delete(key);
  }
}

/** Fire and forget: the caller has already answered the candidate. */
export function gradeInBackground(assessmentId, sessionId, topicIndex) {
  setImmediate(() => {
    gradeTopicResult(assessmentId, sessionId, topicIndex).catch(err => console.error('[grading]', err.message));
  });
}

/**
 * Restarts marking that was pending when the server went down. Called when a
 * recruiter loads results, which is when an unfinished mark would be noticed.
 */
export function healPendingGrades(assessment) {
  const now = Date.now();
  for (const s of assessment?.sessions || []) {
    for (const r of s.topicResults || []) {
      if (r.grading?.status !== 'pending') continue;
      const queued = new Date(r.grading.queuedAt || r.submittedAt || 0).getTime();
      if (now - queued > STALE_PENDING_MS) gradeInBackground(assessment.id, s.id, r.topicIndex);
    }
  }
}
