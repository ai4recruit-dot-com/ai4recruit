// One client's hiring figures, read from the client database. Used by the
// client's own admin panel and, as counts only, by the super admin.
// Call inside runForDeployment(): that is what selects the database.

import { store } from '../../data/store.js';
import { listOpenings, countApplicants } from '../hiring/openings.js';
import { buildStudents, assessmentRows, matchesStage } from './students.js';

// Overview, students and assessments are three views of the same records, and
// a list is paged through quickly, so the shaped result is kept briefly.
const CACHE_MS = 20_000;
const CACHE_MAX = 50;
const cache = new Map();

/** { students, assessments } for the account a client domain is linked to. */
export function loadHiring(email) {
  const hit = cache.get(email);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const value = (async () => {
    const list = await store.getAssessmentsByRecruiter(email);
    const full = [];
    for (let i = 0; i < list.length; i += 10) {
      // eslint-disable-next-line no-await-in-loop
      full.push(...await Promise.all(list.slice(i, i + 10).map(a => store.getAssessment(a.id))));
    }
    const records = full.filter(Boolean);
    return { students: buildStudents(records), assessments: assessmentRows(records) };
  })();
  cache.delete(email);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(email, { at: Date.now(), value });
  value.catch(() => cache.delete(email));
  return value;
}

/** After an erasure: the next read must not show the person again. */
export const forgetHiring = (email) => cache.delete(email);

/** Counts only: no name, email or score of any student. */
export async function hiringStats(email) {
  const [{ students, assessments }, interviews, offers, openings] = await Promise.all([
    loadHiring(email), store.getInterviews(email), store.getOffers(email), listOpenings(email),
  ]);
  const applicants = await Promise.all(openings.map(o => countApplicants(o.id)));
  const weekAgo = Date.now() - 7 * 86_400_000;
  const count = (stage) => students.filter(s => matchesStage(s, stage)).length;

  return {
    students: {
      total: students.length,
      invited: count('invited'),
      inProgress: count('in-progress'),
      completed: count('completed'),
      shortlisted: count('shortlisted'),
      activeThisWeek: students.filter(s => new Date(s.lastActivityAt || 0).getTime() >= weekAgo).length,
    },
    assessments: { total: assessments.length },
    jobs: { total: openings.length, applicants: applicants.reduce((n, c) => n + c, 0) },
    interviews: { total: interviews.length },
    offers: { total: offers.length, signed: offers.filter(o => o.status === 'signed').length },
    generatedAt: new Date().toISOString(),
  };
}
