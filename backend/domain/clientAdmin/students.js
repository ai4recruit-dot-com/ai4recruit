// The people in one company's hiring, for that company's own admin panel.
//
// A student is an email address: the same person invited to three assessments
// is one row with three attempts. Built from the invitations and attempts of
// one recruiter's assessments, so nothing here can reach another company.
//
// Pure: the route reads the records, this only shapes them.

const norm = (email) => String(email || '').trim().toLowerCase();

/** The later of two ISO dates, either of which may be missing. */
const later = (a, b) => (!a ? b || null : !b ? a : (new Date(a) >= new Date(b) ? a : b));

/** 0-100, or null when there is nothing to divide by. */
export function percentOf(score, possible) {
  const total = Number(possible);
  return total > 0 ? Math.round((Number(score) || 0) / total * 100) : null;
}

/** 'completed' beats 'in-progress' beats 'invited': how far the person has got. */
const RANK = { invited: 0, 'in-progress': 1, completed: 2 };
const stageOf = (status) => (status === 'completed' ? 'completed' : 'in-progress');

/**
 * One row per person, most recent activity first.
 *
 * @param {Array} assessments records with `sessions` and `invites` attached
 */
export function buildStudents(assessments = []) {
  const byEmail = new Map();
  const rowFor = (email, name) => {
    let row = byEmail.get(email);
    if (!row) {
      row = { email, name: '', stage: 'invited', lastActivityAt: null, attempts: [] };
      byEmail.set(email, row);
    }
    if (!row.name && name) row.name = String(name).trim();
    return row;
  };

  for (const a of assessments) {
    if (!a?.id) continue;
    const attempted = new Set();

    for (const s of a.sessions || []) {
      const email = norm(s?.candidateEmail);
      if (!email) continue;
      attempted.add(email);
      const row = rowFor(email, s.candidateName);
      const stage = stageOf(s.status);
      row.attempts.push({
        assessmentId: a.id,
        position: a.position || 'Assessment',
        stage,
        invitedAt: null,
        startedAt: s.startedAt || null,
        completedAt: s.completedAt || null,
        percent: stage === 'completed' ? percentOf(s.totalScore, s.totalPossible) : null,
        decision: s.decision || null,
      });
      row.lastActivityAt = later(row.lastActivityAt, s.completedAt || s.startedAt);
    }

    for (const i of a.invites || []) {
      const email = norm(i?.candidateEmail);
      if (!email) continue;
      const row = rowFor(email, i.candidateName);
      if (attempted.has(email)) {
        const own = row.attempts.find(x => x.assessmentId === a.id);
        if (own) own.invitedAt = i.invitedAt || null;
        continue;
      }
      row.attempts.push({
        assessmentId: a.id, position: a.position || 'Assessment', stage: 'invited',
        invitedAt: i.invitedAt || null, startedAt: null, completedAt: null, percent: null, decision: null,
      });
      row.lastActivityAt = later(row.lastActivityAt, i.invitedAt);
    }
  }

  const rows = [...byEmail.values()];
  for (const row of rows) {
    row.name = row.name || row.email;
    for (const x of row.attempts) if (RANK[x.stage] > RANK[row.stage]) row.stage = x.stage;
    const scores = row.attempts.map(x => x.percent).filter(p => p !== null);
    row.bestPercent = scores.length ? Math.max(...scores) : null;
    row.shortlisted = row.attempts.some(x => x.decision === 'shortlisted');
    row.attempts.sort((x, y) => new Date(y.completedAt || y.startedAt || y.invitedAt || 0)
      - new Date(x.completedAt || x.startedAt || x.invitedAt || 0));
  }
  return rows.sort((x, y) => new Date(y.lastActivityAt || 0) - new Date(x.lastActivityAt || 0));
}

export const STAGES = ['invited', 'in-progress', 'completed', 'shortlisted'];

export function matchesStage(row, stage) {
  if (!stage) return true;
  return stage === 'shortlisted' ? row.shortlisted : row.stage === stage;
}

/** One row per assessment, with counts only. */
export function assessmentRows(assessments = []) {
  return assessments.map((a) => {
    const sessions = a.sessions || [];
    const done = sessions.filter(s => s.status === 'completed');
    const scores = done.map(s => percentOf(s.totalScore, s.totalPossible)).filter(p => p !== null);
    const people = new Set([...sessions, ...(a.invites || [])].map(x => norm(x?.candidateEmail)).filter(Boolean));
    return {
      id: a.id,
      position: a.position || 'Assessment',
      createdAt: a.createdAt || null,
      students: people.size,
      started: sessions.length,
      completed: done.length,
      averagePercent: scores.length ? Math.round(scores.reduce((n, p) => n + p, 0) / scores.length) : null,
    };
  }).sort((x, y) => new Date(y.createdAt || 0) - new Date(x.createdAt || 0));
}
