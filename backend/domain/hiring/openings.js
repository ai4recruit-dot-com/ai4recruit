// Job openings and the people who applied to them.
//
// Kept out of the assessment document on purpose. An assessment is one Redis
// value that already strains at a few thousand attempts; applicants are a
// bigger crowd than test-takers (most are screened out before anyone is
// invited), so they get their own keys from the start:
//
//   opening:<id>               the opening: title, description, requirements
//   openings:<email>           set of a recruiter's opening ids
//   opening:<id>:applicants    hash  applicantId -> the row the list shows
//   opening:<id>:profiles      hash  applicantId -> what was read from the resume, and the full screening
//   opening:<id>:resumes       hash  applicantId -> the resume text
//   opening:<id>:marks         hash  applicantId -> the recruiter's decision and any invitation
//   opening:<id>:seen          hash  "e:<email>" / "t:<text hash>" -> applicantId, to catch repeats
//
// Two writers never share a field. Screening writes the applicant row and the
// profile; the recruiter writes marks. So a shortlist click landing while a
// resume is being scored cannot undo either.
//
// "job:" would have been the obvious prefix and is taken: jobs/queue.js keeps
// its background jobs there.
//
// Resume files themselves are not stored, only their text. Redis is the wrong
// place for PDFs, and the text is what screening reads.

import crypto from 'crypto';
import { redis, norm } from '../../data/store.js';
import {
  contactFromText, extractProfile, scoreProfile, yearsFromRoles, RESUME_MAX_CHARS, INSTRUCTION_RE, isContentFilterError,
} from './resumeScreen.js';

export const MAX_APPLICANTS = 1000;
/** Where an applicant came from. The first four are the job sites a link is posted on. */
export const SOURCES = ['linkedin', 'indeed', 'naukri', 'internshala', 'apply-link', 'email', 'upload', 'other'];
export const cleanSource = (s) => (SOURCES.includes(String(s || '').toLowerCase()) ? String(s).toLowerCase() : 'other');

const K = {
  opening: (id) => `opening:${id}`,
  index: (email) => `openings:${norm(email)}`,
  applicants: (id) => `opening:${id}:applicants`,
  profiles: (id) => `opening:${id}:profiles`,
  resumes: (id) => `opening:${id}:resumes`,
  marks: (id) => `opening:${id}:marks`,
  seen: (id) => `opening:${id}:seen`,
};

const textHash = (text) => crypto.createHash('sha1')
  .update(String(text || '').replace(/\s+/g, ' ').trim().toLowerCase())
  .digest('hex').slice(0, 20);

/* ── Openings ──────────────────────────────────────────────────────────── */

export async function getOpening(id) {
  if (!id || typeof id !== 'string' || id.length > 80) return null;
  return redis.get(K.opening(id));
}

export async function saveOpening(opening) {
  await redis.set(K.opening(opening.id), opening);
  await redis.sadd(K.index(opening.recruiterId), opening.id);
  return opening;
}

export async function listOpenings(email) {
  const ids = await redis.smembers(K.index(email));
  if (!ids?.length) return [];
  const docs = await redis.mget(...ids.map(K.opening));
  return docs.filter(Boolean);
}

export async function deleteOpening(opening) {
  await redis.del(
    K.opening(opening.id), K.applicants(opening.id), K.profiles(opening.id),
    K.resumes(opening.id), K.marks(opening.id), K.seen(opening.id),
  );
  await redis.srem(K.index(opening.recruiterId), opening.id);
}

/* ── Applicants ────────────────────────────────────────────────────────── */

const asObject = (h) => (h && typeof h === 'object' ? h : {});

/** Every applicant row, with the recruiter's marks folded in. */
export async function readApplicants(openingId) {
  const [rows, marks] = await Promise.all([
    redis.hgetall(K.applicants(openingId)),
    redis.hgetall(K.marks(openingId)),
  ]);
  const m = asObject(marks);
  return Object.values(asObject(rows))
    .filter(r => r && r.id)
    .map(r => ({ ...r, ...(m[r.id] || {}) }));
}

export async function countApplicants(openingId) {
  return Number(await redis.hlen(K.applicants(openingId))) || 0;
}

export async function readMarks(openingId) {
  return asObject(await redis.hgetall(K.marks(openingId)));
}

export async function readApplicant(openingId, applicantId) {
  const [row, profile, resume, mark] = await Promise.all([
    redis.hget(K.applicants(openingId), applicantId),
    redis.hget(K.profiles(openingId), applicantId),
    redis.hget(K.resumes(openingId), applicantId),
    redis.hget(K.marks(openingId), applicantId),
  ]);
  if (!row) return null;
  return {
    ...row,
    ...(mark || {}),
    profile: profile?.profile || null,
    screening: profile?.screening || null,
    resumeText: resume?.t || '',
  };
}

/**
 * Adds applicants. Repeats - the same email, or the same resume text - are
 * reported rather than added, so uploading the same export twice does not
 * double the list.
 *
 * @param {Array<{fileName?, text, name?, email?, phone?, consentAt?}>} items
 */
export async function addApplicants(opening, items, { source }) {
  const added = [];
  const duplicates = [];
  const skipped = [];

  const existing = await countApplicants(opening.id);
  let room = MAX_APPLICANTS - existing;

  const seenNow = new Set();
  const seenKeys = items.flatMap((it) => {
    const email = norm(it.email) || contactFromText(it.text).email;
    return [email ? `e:${email}` : null, `t:${textHash(it.text)}`].filter(Boolean);
  });
  const known = seenKeys.length ? await redis.hmget(K.seen(opening.id), ...seenKeys) : null;
  const knownSet = new Set(Object.entries(asObject(known)).filter(([, v]) => v).map(([k]) => k));

  const rows = {};
  const resumes = {};
  const seenWrites = {};
  const now = new Date().toISOString();

  for (const it of items) {
    const label = it.fileName || it.name || it.email || 'Applicant';
    if (room <= 0) { skipped.push({ label, reason: `This opening already has ${MAX_APPLICANTS} applicants.` }); continue; }

    const text = String(it.text || '').slice(0, RESUME_MAX_CHARS);
    const found = contactFromText(text);
    const email = norm(it.email) || found.email;
    const keys = [email ? `e:${email}` : null, `t:${textHash(text)}`].filter(Boolean);
    if (keys.some(k => knownSet.has(k) || seenNow.has(k))) {
      duplicates.push({ label, email });
      continue;
    }
    keys.forEach(k => seenNow.add(k));

    const id = crypto.randomUUID();
    rows[id] = {
      id,
      name: String(it.name || '').trim().slice(0, 120),
      email,
      phone: String(it.phone || found.phone || '').trim().slice(0, 40),
      fileName: String(it.fileName || '').slice(0, 160),
      source,
      status: 'queued',
      createdAt: now,
      ...(it.consentAt ? { consentAt: it.consentAt } : {}),
    };
    resumes[id] = { t: text };
    keys.forEach((k) => { seenWrites[k] = id; });
    added.push({ id, label, email });
    room -= 1;
  }

  if (added.length) {
    // Text first, row second: the screener picks up rows, so a row must never
    // exist without the resume it points at.
    await redis.hset(K.resumes(opening.id), resumes);
    await redis.hset(K.seen(opening.id), seenWrites);
    await redis.hset(K.applicants(opening.id), rows);
  }
  return { added, duplicates, skipped };
}

export async function deleteApplicant(openingId, applicantId) {
  const row = await redis.hget(K.applicants(openingId), applicantId);
  if (!row) return false;
  await Promise.all([
    redis.hdel(K.applicants(openingId), applicantId),
    redis.hdel(K.profiles(openingId), applicantId),
    redis.hdel(K.resumes(openingId), applicantId),
    redis.hdel(K.marks(openingId), applicantId),
  ]);
  // Forget the repeat-check entries too, so the same person can apply again
  // after a deletion they asked for.
  const seen = asObject(await redis.hgetall(K.seen(openingId)));
  const stale = Object.entries(seen).filter(([, v]) => v === applicantId).map(([k]) => k);
  if (stale.length) await redis.hdel(K.seen(openingId), ...stale);
  return true;
}

/** Writes the recruiter's marks: { applicantId: { decision, decidedAt, invitedTo } }. */
export async function writeMarks(openingId, marks) {
  if (Object.keys(marks).length) await redis.hset(K.marks(openingId), marks);
}

/** Puts applicants back in the screening queue. `keepProfile` re-scores without re-reading the resume. */
export async function requeue(openingId, rows, { keepProfile = true } = {}) {
  if (!rows.length) return 0;
  const updates = {};
  for (const r of rows) {
    const { decision, decidedAt, invitedTo, ...row } = r; // marks live elsewhere
    updates[r.id] = { ...row, status: 'queued', error: null, rescore: keepProfile };
  }
  await redis.hset(K.applicants(openingId), updates);
  return rows.length;
}

/* ── Screening ─────────────────────────────────────────────────────────── */
//
// In this process, a few resumes at a time, not on jobs/queue.js. That queue
// runs one job at a time for everyone, and a thousand-resume screen would hold
// up every invitation email behind it. Progress lives on the rows themselves
// (queued -> screened / failed), so a restart loses nothing: whatever is still
// queued is picked up the next time someone opens the opening.

const CONCURRENCY = 4;
const running = new Map();

export function isScreening(openingId) {
  return running.has(openingId);
}

/** Starts screening an opening's queued applicants, unless that is already happening. */
export function kickScreening(openingId) {
  if (running.has(openingId)) return;
  const run = screenQueued(openingId)
    .catch(err => console.error(`[openings] screening ${openingId} stopped:`, err.message))
    .finally(() => running.delete(openingId));
  running.set(openingId, run);
}

async function screenQueued(openingId) {
  // Loops so that resumes uploaded while a batch was being screened are
  // picked up by the same run rather than left waiting for the next visit.
  for (let pass = 0; pass < 50; pass += 1) {
    // eslint-disable-next-line no-await-in-loop
    const opening = await getOpening(openingId);
    if (!opening) return;
    // eslint-disable-next-line no-await-in-loop
    const rows = Object.values(asObject(await redis.hgetall(K.applicants(openingId))))
      .filter(r => r?.status === 'queued');
    if (!rows.length) return;

    let next = 0;
    const worker = async () => {
      while (next < rows.length) {
        const row = rows[next];
        next += 1;
        // eslint-disable-next-line no-await-in-loop
        await screenOne(opening, row);
      }
    };
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));
  }
}

async function screenOne(opening, row) {
  const started = Date.now();
  try {
    const [resume, stored] = await Promise.all([
      redis.hget(K.resumes(opening.id), row.id),
      row.rescore ? redis.hget(K.profiles(opening.id), row.id) : null,
    ]);
    if (!resume?.t) throw new Error('The resume text is missing.');

    const aimedAtAi = INSTRUCTION_RE.test(resume.t);
    const profile = stored?.profile || await extractProfile(resume.t);
    // Counted again on a re-score too, so an older profile gets today's total.
    profile.totalYears = yearsFromRoles(profile.experience) ?? profile.totalYears;
    const screening = await scoreProfile(opening, profile);

    // Deleted while it was being read: do not bring it back.
    if (!(await redis.hget(K.applicants(opening.id), row.id))) return;

    const email = row.email || profile.email;
    await redis.hset(K.profiles(opening.id), { [row.id]: { profile, screening, at: new Date().toISOString() } });
    await redis.hset(K.applicants(opening.id), {
      [row.id]: {
        ...row,
        name: row.name || profile.name || '',
        email,
        phone: row.phone || profile.phone || '',
        currentTitle: profile.currentTitle,
        totalYears: profile.totalYears,
        skills: profile.skills.slice(0, 12),
        status: 'screened',
        rescore: false,
        error: null,
        score: screening.score,
        verdict: screening.verdict,
        summary: screening.summary,
        matchedSkills: screening.matchedSkills,
        missingSkills: screening.missingSkills,
        meetsMinYears: screening.meetsMinYears,
        flag: aimedAtAi ? 'instructions' : null,
        screenedAt: new Date().toISOString(),
        screenMs: Date.now() - started,
      },
    });
    // An email the model found that the upload did not: remember it, so the
    // same person sent again later is recognised.
    if (email && !row.email) {
      await redis.hsetnx(K.seen(opening.id), `e:${email}`, row.id).catch(() => {});
    }
  } catch (err) {
    console.error(`[openings] ${opening.id}/${row.id} could not be screened:`, err.message);
    if (!(await redis.hget(K.applicants(opening.id), row.id))) return;
    // The AI provider's own safety filter refused it - almost always a resume
    // with instructions hidden in it for the screener. Trying again gets the
    // same answer, so it is set aside for a person rather than marked failed.
    const refused = isContentFilterError(err);
    await redis.hset(K.applicants(opening.id), {
      [row.id]: {
        ...row,
        status: refused ? 'flagged' : 'failed',
        flag: refused ? 'instructions' : null,
        rescore: false,
        error: refused
          ? 'This resume contains text written to instruct the AI screener, so it was not scored. Read it yourself before deciding.'
          : 'This resume could not be read. Try screening it again.',
      },
    });
  }
}
