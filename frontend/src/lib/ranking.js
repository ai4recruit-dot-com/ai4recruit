// How candidates are ranked against each other.
//
// 1. The exact score (the weighted one when the recruiter set weightages), not
//    the whole number shown on the card: 95.4 ranks above 94.6.
// 2. On a tie, skill by skill from the heaviest weightage down: whoever got
//    more of the most important skill right goes first. If that is level too,
//    the next skill decides, and so on. On an assessment without weightages
//    the skill with the most marks on offer counts as the most important.
// 3. Still level: whoever finished first.

/** The candidate's exact score, before it is rounded for display. */
export function exactScore(session) {
  const h = session?.score?.headlinePct;
  if (typeof h === 'number') return h;
  const total = Number(session?.totalPossible) || 0;
  return total > 0 ? ((Number(session?.totalScore) || 0) / total) * 100 : 0;
}

function share(row) {
  return row && row.total > 0 ? row.score / row.total : 0;
}

function finishedAt(session) {
  const t = Date.parse(session?.completedAt);
  return Number.isFinite(t) ? t : Infinity;
}

/** Skill rows of two attempts, most important first. */
function skillsInOrder(a, b) {
  const rowsA = a?.score?.topics || [];
  const rowsB = b?.score?.topics || [];
  const count = Math.max(rowsA.length, rowsB.length);
  const order = [];
  for (let i = 0; i < count; i++) {
    const weight = Number(rowsA[i]?.weight ?? rowsB[i]?.weight);
    const size = Math.max(Number(rowsA[i]?.total) || 0, Number(rowsB[i]?.total) || 0);
    order.push({ i, weight: Number.isFinite(weight) ? weight : null, size });
  }
  const weighted = order.some(o => o.weight !== null);
  order.sort((x, y) => (weighted
    ? (y.weight ?? 0) - (x.weight ?? 0)
    : y.size - x.size) || x.i - y.i);
  return order.map(o => [rowsA[o.i], rowsB[o.i]]);
}

/** Array.sort comparator: the better candidate comes first. */
export function compareCandidates(a, b) {
  const byScore = exactScore(b) - exactScore(a);
  if (Math.abs(byScore) > 1e-9) return byScore;

  for (const [rowA, rowB] of skillsInOrder(a, b)) {
    const bySkill = share(rowB) - share(rowA);
    if (Math.abs(bySkill) > 1e-9) return bySkill;
  }

  const byTime = finishedAt(a) - finishedAt(b);
  if (byTime) return byTime;
  return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
}
