// Competency-based assessment: how each skill is tested, and how much it counts.
//
// Every skill on an assessment is a competency. The recruiter picks how it is
// tested - multiple choice, a coding challenge, a case study, or written
// answers ("Assess") - and how much of the final score it carries. Weights are
// whole percentages that add up to 100, so "Excel 60 / CRM 30 / Communication
// 10" reads exactly as the recruiter typed it.
//
// Scores are kept per skill as points (correct answers, passed tests, or the
// AI's marks out of 10 per answer). A skill's percentage is its points over
// its maximum; the weighted score is the sum of each percentage times its
// weight. The unweighted figure - all points over all maximums - is kept
// beside it, because that is what older assessments without weights show.

export const TOPIC_TYPES = ['mcq', 'code', 'case', 'written'];

/** Types whose answers are free text marked by the AI rather than a key. */
export const AI_GRADED_TYPES = new Set(['case', 'written']);

/** Marks available per case study or written answer. */
export const POINTS_PER_ANSWER = 10;

export const CASE_LIMITS = { minCount: 1, maxCount: 3, defaultCount: 1, defaultTime: 30 * 60 };
export const WRITTEN_LIMITS = { minCount: 1, maxCount: 10, defaultCount: 3, defaultTime: 5 * 60 };

export const typeOf = (topic) => (TOPIC_TYPES.includes(topic?.type) ? topic.type : 'mcq');

/** A whole percentage, or 0 when there is nothing to divide by. */
export function percent(score, total) {
  const t = Number(total) || 0;
  if (t <= 0) return 0;
  return Math.round(((Number(score) || 0) / t) * 1000) / 10;
}

/**
 * Reads the weights off the submitted topics.
 *
 * Returns { weights: number[] | null } - null when no topic carries a weight,
 * which is an unweighted assessment - or { error } when they are given but do
 * not make sense. Partial weighting is refused rather than guessed: a skill
 * left blank could mean 0 or "split the rest", and guessing wrong changes who
 * passes.
 */
export function readWeights(topics) {
  const list = Array.isArray(topics) ? topics : [];
  const given = list.map(t => t?.weight).map(w => (w === undefined || w === null || w === '' ? null : Number(w)));
  if (given.every(w => w === null)) return { weights: null };

  if (given.some(w => w === null)) {
    return { error: 'Give every skill a weightage, or leave all of them blank.' };
  }
  if (given.some(w => !Number.isInteger(w) || w < 0 || w > 100)) {
    return { error: 'Each weightage must be a whole number from 0 to 100.' };
  }
  const sum = given.reduce((s, w) => s + w, 0);
  if (sum !== 100) {
    return { error: `The skill weightages add up to ${sum}%. They must add up to exactly 100%.` };
  }
  return { weights: given };
}

/** Whether an assessment's topics carry weights. */
export function isWeighted(assessment) {
  return (assessment?.topics || []).some(t => Number.isFinite(t?.weight));
}

/**
 * Everything a results screen or the report needs about one attempt's score.
 *
 *   overallPct   all points over all maximums, unweighted
 *   weightedPct  sum of skill % x weight, or null on an unweighted assessment
 *   topics       one row per skill on the assessment, in order
 *   gradingPending  some written or case answers are still being marked
 *
 * Skills the candidate never reached are listed with `submitted: false` and
 * count as zero towards the weighted score, the same way an unanswered
 * question counts as wrong.
 */
export function scoreSummary(assessment, session) {
  const topics = assessment?.topics || [];
  const results = session?.topicResults || [];
  const weighted = isWeighted(assessment);

  let points = 0;
  let maxPoints = 0;
  let weightedPct = 0;
  let gradingPending = false;

  const rows = topics.map((topic, index) => {
    const result = results.find(r => r.topicIndex === index) || null;
    const type = typeOf(topic);
    const pending = !!result && AI_GRADED_TYPES.has(type) && result.grading?.status !== 'done';
    if (pending) gradingPending = true;

    const score = Number(result?.score) || 0;
    const total = Number(result?.total) || 0;
    const pct = result ? percent(score, total) : 0;
    const weight = weighted ? Number(topic.weight) || 0 : null;
    const contribution = weighted ? Math.round(pct * weight) / 100 : null;

    if (result) {
      points += score;
      maxPoints += total;
    }
    if (weighted) weightedPct += contribution;

    return {
      index,
      name: topic.name,
      type,
      submitted: !!result,
      score,
      total,
      pct,
      weight,
      contribution,
      gradingPending: pending,
      gradingFailed: !!result && result.grading?.status === 'failed',
    };
  });

  return {
    weighted,
    overallPct: percent(points, maxPoints),
    weightedPct: weighted ? Math.round(weightedPct * 10) / 10 : null,
    // The figure to lead with: the weighted one when there are weights.
    headlinePct: weighted ? Math.round(weightedPct * 10) / 10 : percent(points, maxPoints),
    points,
    maxPoints,
    gradingPending,
    topics: rows,
  };
}

/** What each test type is called on screen and in the report. */
export const TYPE_LABELS = {
  mcq: 'MCQ',
  code: 'Code challenge',
  case: 'Case study',
  written: 'Assess (written)',
};
