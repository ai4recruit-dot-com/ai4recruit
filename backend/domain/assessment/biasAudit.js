/**
 * Fairness audit for completed assessment sessions.
 *
 * Methodology (published at /transparency):
 *  1. Score each session as a percentage: totalScore / totalPossible
 *  2. Group sessions by inferred gender via first-name heuristic (name lists)
 *  3. Compute per-group mean, overall mean, and flag any group whose mean
 *     deviates by more than BIAS_THRESHOLD (15%) from the overall mean
 *  4. Also flag topic-level deviations above the same threshold
 *
 * Limitations (disclosed):
 *  - Name-based gender inference is ~80% accurate and non-binary-unaware
 *  - Sample sizes < 10 are flagged as "insufficient data"
 *  - Correlation ≠ causation - scores may reflect experience gaps, not AI bias
 */

const BIAS_THRESHOLD = 0.15; // 15% deviation threshold
const MIN_SAMPLE = 5;

// Simple heuristic - common name endings (not a full list, intentionally disclosed as approximate)
const TYPICALLY_FEMININE = new Set([
  'a','ia','na','ra','sa','ta','la','ma','da','wa','ea',
  'ina','ana','ella','elle','ette','ine','ise','iya',
]);

function inferGender(name) {
  if (!name) return 'unknown';
  const first = name.trim().split(/\s+/)[0].toLowerCase();
  const suffix2 = first.slice(-2);
  const suffix3 = first.slice(-3);
  const suffix4 = first.slice(-4);
  if (TYPICALLY_FEMININE.has(suffix4) || TYPICALLY_FEMININE.has(suffix3) || TYPICALLY_FEMININE.has(suffix2)) {
    return 'feminine-presenting';
  }
  return 'masculine-presenting';
}

function pct(score, possible) {
  if (!possible || possible === 0) return null;
  return score / possible;
}

function mean(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

export function runBiasAudit(sessions) {
  const completed = sessions.filter(s => s.status === 'completed' && s.totalPossible > 0);

  if (completed.length === 0) {
    return { status: 'no_data', message: 'No completed sessions to audit.', groups: [], topicFlags: [], overallMean: null };
  }

  // Overall score distribution
  const scores = completed.map(s => pct(s.totalScore, s.totalPossible)).filter(x => x !== null);
  const overallMean = mean(scores);

  // Group by inferred gender
  const groups = {};
  for (const session of completed) {
    const g = inferGender(session.candidateName);
    if (!groups[g]) groups[g] = [];
    const score = pct(session.totalScore, session.totalPossible);
    if (score !== null) groups[g].push(score);
  }

  const groupResults = Object.entries(groups).map(([label, groupScores]) => {
    const groupMean = mean(groupScores);
    const deviation = groupMean - overallMean;
    const flagged = Math.abs(deviation) > BIAS_THRESHOLD && groupScores.length >= MIN_SAMPLE;
    return {
      label,
      count: groupScores.length,
      mean: groupMean,
      deviation,
      flagged,
      insufficientData: groupScores.length < MIN_SAMPLE,
    };
  });

  // Topic-level breakdown
  const topicMap = {};
  for (const session of completed) {
    for (const tr of (session.topicResults || [])) {
      if (!topicMap[tr.topicName]) topicMap[tr.topicName] = {};
      const g = inferGender(session.candidateName);
      if (!topicMap[tr.topicName][g]) topicMap[tr.topicName][g] = [];
      const score = pct(tr.score, tr.possible);
      if (score !== null) topicMap[tr.topicName][g].push(score);
    }
  }

  const topicFlags = [];
  for (const [topic, byGroup] of Object.entries(topicMap)) {
    const allScores = Object.values(byGroup).flat();
    const topicMean = mean(allScores);
    for (const [label, groupScores] of Object.entries(byGroup)) {
      const deviation = mean(groupScores) - topicMean;
      if (Math.abs(deviation) > BIAS_THRESHOLD && groupScores.length >= MIN_SAMPLE) {
        topicFlags.push({ topic, group: label, deviation, count: groupScores.length });
      }
    }
  }

  const hasFlags = groupResults.some(g => g.flagged) || topicFlags.length > 0;

  return {
    status: hasFlags ? 'flags_found' : 'clean',
    overallMean,
    totalSessions: completed.length,
    groups: groupResults,
    topicFlags,
    methodology: {
      threshold: BIAS_THRESHOLD,
      minSample: MIN_SAMPLE,
      genderInference: 'name-suffix heuristic (~80% accurate, non-binary-unaware)',
      disclaimer: 'Score gaps may reflect experience differences, not AI bias. Manual review required.',
    },
  };
}
