// One person's data across the platform, found by email - for the rights a
// Data Principal has under the DPDP Act: a summary of what is held (s.11) and
// erasure (s.12). Also the retention sweep, which erases attempts on its own
// once their period has passed (s.8(7)).
//
// What erasure removes:
//   - their assessment attempts and invitations, with webcam snapshots and
//     case-study photos on Cloudinary
//   - their job applications: the row, resume text, AI profile and marks
//   - support queries they left
// What it keeps, and says so:
//   - signed offer letters: a contract both sides may need to rely on
//   - a recruiter account: closing one is a separate step, done by an operator
//   - interview records are listed, not deleted: they hold no answers or
//     recordings, only the name and email on the invitation

import { store, redis, norm, scanKeys } from '../../data/store.js';
import { runInClientDatabase, runInMainDatabase } from '../../data/tenant.js';
import { env } from '../../config/env.js';
import { deleteImage } from '../../services/media.js';
import { getOpening, deleteApplicant } from '../hiring/openings.js';

async function readAll(keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += 100) {
    // eslint-disable-next-line no-await-in-loop
    const docs = await redis.mget(...keys.slice(i, i + 100));
    out.push(...docs);
  }
  return out;
}

/** Applications by this email, across every opening. */
async function findApplications(email) {
  const target = norm(email);
  const seenKeys = await scanKeys('opening:*:seen');
  const found = [];
  await Promise.all(seenKeys.map(async (key) => {
    const openingId = key.slice('opening:'.length, -':seen'.length);
    const applicantId = await redis.hget(key, `e:${target}`);
    if (!applicantId) return;
    const opening = await getOpening(openingId);
    found.push({ openingId, applicantId: String(applicantId), title: opening?.title || '', recruiterId: opening?.recruiterId || '' });
  }));
  return found;
}

async function findByField(match, email) {
  const target = norm(email);
  const docs = await readAll(await scanKeys(match));
  return docs.filter(d => d && norm(d.candidateEmail) === target);
}

/** Webcam snapshots and case-study photos of one attempt. */
export async function deleteAttemptFiles(assessmentId, session) {
  const snapshots = (session?.proctoring?.snapshots || [])
    .map(s => (typeof s === 'string' ? s : s?.image))
    .filter(Boolean);
  const imageIds = (session?.topicResults || [])
    .flatMap(r => r?.answers || [])
    .flatMap(a => (Array.isArray(a?.imageIds) ? a.imageIds : []));
  const records = await Promise.all(imageIds.map(id => store.deleteAnswerImageRecord(assessmentId, id)));
  const urls = [...snapshots, ...records.map(r => r?.url).filter(Boolean)];
  await Promise.all(urls.map(url => deleteImage(url)));
  return urls.length;
}

/** Our own site's data and, when there is one, the client domains' database. */
const DATABASES = {
  main: runInMainDatabase,
  client: runInClientDatabase,
};

const ROW_ID = [
  a => a.assessmentId,
  a => `${a.openingId}/${a.applicantId}`,
  o => o.id,
  i => i.id,
];

/**
 * A client's earlier work is in both databases (domain/deployments/copyData.js).
 * One row each, with `dbs` naming where it is; the client's own copy is the one shown.
 */
function mergeCopies(rows, idOf) {
  const byId = new Map();
  for (const row of rows) {
    const other = byId.get(idOf(row));
    byId.set(idOf(row), !other ? row : {
      ...other,
      ...row,
      dbs: [...other.dbs, ...row.dbs],
      ...(row.sessions ? {
        invited: other.invited || row.invited,
        sessions: [...new Map([...other.sessions, ...row.sessions].map(s => [s.id, s])).values()],
      } : {}),
    });
  }
  return [...byId.values()];
}

/**
 * What the hiring records hold, across both databases. For a client, what its
 * account holds: on its own address, and from before it had one on our site.
 */
async function findHiringData(target, deployment) {
  const names = env.clientDatabaseUrl ? ['main', 'client'] : ['main'];
  const owner = norm(deployment?.ownerEmail);
  const parts = await Promise.all(names.map(db => DATABASES[db](async () => {
    const found = await Promise.all([
      store.findEmailInAssessments(target),
      findApplications(target),
      findByField('offer:*', target),
      findByField('interview:*', target),
    ]);
    return found.map(rows => rows
      .filter(row => !deployment || (owner && norm(row.recruiterId) === owner))
      .map(row => ({ ...row, dbs: [db] })));
  })));
  return ROW_ID.map((idOf, i) => mergeCopies(parts.flatMap(p => p[i]), idOf));
}

/**
 * Everything held about this email, without changing anything.
 *
 * With `deployment`, only what that client holds: the same person may have
 * applied to other companies on the platform, and that is not theirs to see.
 */
export async function findPersonalData(email, { deployment = null } = {}) {
  const target = norm(email);
  const [[assessments, applications, offers, interviews], supportQueries, account] = await Promise.all([
    findHiringData(target, deployment),
    store.listSupportQueries().then(list => list.filter(q => norm(q.email) === target
      && (!deployment || q.deploymentId === deployment.id))),
    deployment ? null : store.getUser(target),
  ]);
  return {
    email: target,
    assessments: assessments.map(a => ({
      dbs: a.dbs,
      assessmentId: a.assessmentId,
      position: a.position,
      companyName: a.companyName,
      recruiterId: a.recruiterId,
      invited: a.invited,
      attempts: a.sessions.map(s => ({
        id: s.id,
        name: s.candidateName || '',
        status: s.status,
        startedAt: s.startedAt || null,
        completedAt: s.completedAt || null,
        snapshots: (s.proctoring?.snapshots || []).length,
        events: (s.proctoring?.events || []).length,
        consent: s.consent || null,
      })),
    })),
    applications,
    offers: offers.map(o => ({ id: o.id, position: o.position || o.role || '', status: o.status || '', signedAt: o.signature?.signedAt || o.signedAt || null })),
    interviews: interviews.map(i => ({ id: i.id, title: i.title || i.position || '', scheduledAt: i.scheduledAt || null })),
    supportQueries: supportQueries.map(q => ({ id: q.id, subject: q.subject || '', createdAt: q.createdAt })),
    recruiterAccount: account ? { company: account.companyName || account.company || '', createdAt: account.createdAt || null } : null,
  };
}

/**
 * Erases this email's assessment attempts, invitations, applications and
 * support queries. Returns counts of what went, and what was kept and why.
 * With `deployment`, only what that client holds.
 */
export async function erasePersonalData(email, { deployment = null } = {}) {
  const target = norm(email);
  const found = await findPersonalData(target, { deployment });
  // Counted once, however many copies there were.
  const attempts = new Set();
  let files = 0;

  for (const a of found.assessments) {
    for (const db of a.dbs) {
      // eslint-disable-next-line no-await-in-loop
      await DATABASES[db](async () => {
        const removed = await store.removeEmailFromAssessment(a.assessmentId, target);
        const counts = await Promise.all(removed.map(s => deleteAttemptFiles(a.assessmentId, s)));
        removed.forEach((s, i) => { if (!attempts.has(s.id)) { attempts.add(s.id); files += counts[i]; } });
      });
    }
  }

  let applications = 0;
  for (const app of found.applications) {
    // eslint-disable-next-line no-await-in-loop
    const gone = await Promise.all(app.dbs.map(db => DATABASES[db](() => deleteApplicant(app.openingId, app.applicantId))));
    if (gone.some(Boolean)) applications += 1;
  }

  for (const q of found.supportQueries) {
    // eslint-disable-next-line no-await-in-loop
    await store.deleteSupportQuery(q.id);
  }

  return {
    erasedAt: new Date().toISOString(),
    assessments: found.assessments.length,
    attempts: attempts.size,
    files,
    applications,
    supportQueries: found.supportQueries.length,
    kept: {
      offers: found.offers.length,
      interviews: found.interviews.length,
      recruiterAccount: !!found.recruiterAccount,
    },
  };
}

/**
 * The retention sweep. Attempts that ended more than `candidateDays` ago are
 * erased with their files; webcam snapshots and activity events of attempts
 * that ended more than `proctoringDays` ago are deleted, the scores kept.
 * Applications older than `candidateDays` are erased too. A value of 0 turns
 * that part off.
 */
export async function sweepRetention({ candidateDays = 0, proctoringDays = 0, now = Date.now() } = {}) {
  const day = 24 * 60 * 60 * 1000;
  const candidateCutoff = candidateDays > 0 ? now - candidateDays * day : null;
  const proctoringCutoff = proctoringDays > 0 ? now - proctoringDays * day : null;
  const result = { attemptsErased: 0, evidenceCleared: 0, applicationsErased: 0, files: 0 };
  if (!candidateCutoff && !proctoringCutoff) return result;

  for (const id of await store.listAssessmentIds()) {
    // eslint-disable-next-line no-await-in-loop
    const doc = await store.getAssessment(id, { invites: false });
    for (const s of doc?.sessions || []) {
      const ended = Date.parse(s.completedAt || s.startedAt);
      if (!Number.isFinite(ended)) continue;
      if (candidateCutoff && ended < candidateCutoff) {
        // eslint-disable-next-line no-await-in-loop
        await store.removeSession(id, s);
        // eslint-disable-next-line no-await-in-loop
        result.files += await deleteAttemptFiles(id, s);
        result.attemptsErased += 1;
        continue;
      }
      const evidence = (s.proctoring?.snapshots || []).length + (s.proctoring?.events || []).length;
      if (proctoringCutoff && s.status === 'completed' && ended < proctoringCutoff && evidence > 0) {
        let cleared = [];
        // eslint-disable-next-line no-await-in-loop
        await store.updateSession(id, s.id, (live) => {
          if (!live.proctoring) return;
          cleared = live.proctoring.snapshots || [];
          live.proctoring.eventCountBeforePurge = (live.proctoring.events || []).length;
          live.proctoring.snapshots = [];
          live.proctoring.events = [];
          live.proctoring.purgedAt = new Date(now).toISOString();
        });
        // eslint-disable-next-line no-await-in-loop
        result.files += await deleteAttemptFiles(id, { proctoring: { snapshots: cleared } });
        result.evidenceCleared += 1;
      }
    }
  }

  if (candidateCutoff) {
    for (const key of await scanKeys('opening:*:applicants')) {
      const openingId = key.slice('opening:'.length, -':applicants'.length);
      // eslint-disable-next-line no-await-in-loop
      const rows = Object.values(await redis.hgetall(key) || {});
      for (const row of rows) {
        const at = Date.parse(row?.createdAt);
        if (row?.id && Number.isFinite(at) && at < candidateCutoff) {
          // eslint-disable-next-line no-await-in-loop
          if (await deleteApplicant(openingId, row.id)) result.applicationsErased += 1;
        }
      }
    }
  }
  return result;
}
