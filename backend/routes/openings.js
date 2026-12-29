// Job openings: a job description, the resumes that came in for it, and a
// ranked list to shortlist from.
//
// Where the resumes come from
// ---------------------------
// LinkedIn, Indeed, Naukri and Internshala do not hand applicants to just
// anyone. Their applicant APIs are partner programmes (approval, contracts,
// sometimes a paid module), and scraping them breaks their terms and the
// applicants' consent. So this works with what every recruiter has today:
//
//   1. Resume files, or the applicant export, downloaded from the job site's
//      own dashboard and uploaded here.
//   2. A public apply link (/apply/<id>?src=linkedin) pasted as the external
//      "apply" URL on the job post. The applicant uploads their resume to us
//      directly and agrees to it being screened. The ?src= says which post
//      they came from.
//
// An official integration, when one is approved, only needs to call
// addApplicants() the same way.
//
// What the model does and does not decide
// ---------------------------------------
// It reads each resume and scores it - without seeing the person's name,
// contact details, location or school names (see resumeScreen.js). The
// recruiter shortlists. Nobody is invited or turned away by the model.

import crypto from 'crypto';
import { Router } from 'express';
import { store, redis, norm } from '../data/store.js';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit, clientIp } from '../middleware/rateLimit.js';
import { enforceOpeningQuota } from '../middleware/plan.js';
import { pageOf, textFilter } from '../shared/paging.js';
import { JD_MAX_CHARS } from '../domain/assessment/jdAutofill.js';
import { LlmNotConfiguredError } from '../services/llm.js';
import { companyLabel } from '../domain/billing/customer.js';
import { RESUME_MAX_CHARS, RESUME_MIN_CHARS, readRequirements } from '../domain/hiring/resumeScreen.js';
import {
  MAX_APPLICANTS, SOURCES, cleanSource,
  getOpening, saveOpening, listOpenings, deleteOpening,
  readApplicants, countApplicants, readMarks, readApplicant, addApplicants,
  deleteApplicant, writeMarks, requeue, kickScreening, isScreening,
} from '../domain/hiring/openings.js';

const router = Router();
router.use(requireAuth);

/** Resumes per upload request. The browser sends a big upload in batches of this. */
export const UPLOAD_BATCH = 25;
const MAX_SKILLS = 20;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Each resume is two model calls. An account uploading in a loop is AI spend
 * on our bill, so uploads are metered: 40 batches an hour is a thousand
 * resumes, more than any one person reads in a day.
 */
const uploadLimiter = rateLimit({
  name: 'resume-upload',
  max: 40,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || clientIp(req),
});
const openingCreateLimiter = rateLimit({
  name: 'opening-create',
  max: 30,
  windowSeconds: 60 * 60,
  keyFn: (req) => req.user?.email || clientIp(req),
});

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const skillList = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(','))
  .map(s => str(String(s), 60)).filter(Boolean))].slice(0, MAX_SKILLS);
const yearsOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 40 ? Math.round(n * 10) / 10 : undefined;
};

async function ownOpening(req, res) {
  const opening = await getOpening(req.params.id);
  if (!opening) { res.status(404).json({ error: 'Job opening not found' }); return null; }
  if (norm(opening.recruiterId) !== norm(req.user.email)) { res.status(403).json({ error: 'Forbidden' }); return null; }
  return opening;
}

/** How far screening has got, from the rows themselves. */
function tally(rows) {
  const t = { total: rows.length, queued: 0, screened: 0, failed: 0, flagged: 0, shortlisted: 0, rejected: 0, invited: 0, strong: 0 };
  const sources = {};
  for (const r of rows) {
    if (r.status === 'queued') t.queued += 1;
    else if (r.status === 'screened') t.screened += 1;
    else if (r.status === 'failed') t.failed += 1;
    else if (r.status === 'flagged') t.flagged += 1;
    if (r.decision === 'shortlisted') t.shortlisted += 1;
    if (r.decision === 'rejected') t.rejected += 1;
    if (r.invitedTo) t.invited += 1;
    if (r.verdict === 'strong') t.strong += 1;
    sources[r.source] = (sources[r.source] || 0) + 1;
  }
  return { ...t, sources };
}

const openingView = (o, extra = {}) => ({
  id: o.id,
  title: o.title,
  description: o.description,
  location: o.location || '',
  status: o.status || 'open',
  requirements: o.requirements || { mustHave: [], niceToHave: [], minYears: null },
  requirementsNote: o.requirementsNote || null,
  assessments: o.assessments || [],
  createdAt: o.createdAt,
  updatedAt: o.updatedAt || o.createdAt,
  ...extra,
});

/** Ranked: screened by score, then the ones still waiting, then failures; newest first within a tie. */
function ranked(rows, sort) {
  if (sort === 'newest') return [...rows].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const bucket = (r) => (r.status === 'screened' ? 0 : r.status === 'queued' ? 1 : 2);
  return [...rows].sort((a, b) => bucket(a) - bucket(b)
    || (b.score ?? -1) - (a.score ?? -1)
    || String(b.createdAt).localeCompare(String(a.createdAt)));
}

function filtered(rows, query) {
  const view = String(query.view || 'all');
  const match = textFilter(query.q);
  const source = query.source && SOURCES.includes(query.source) ? query.source : null;
  return rows.filter((r) => {
    if (source && r.source !== source) return false;
    if (view === 'shortlisted' && r.decision !== 'shortlisted') return false;
    if (view === 'rejected' && r.decision !== 'rejected') return false;
    if (view === 'undecided' && (r.decision || r.status !== 'screened')) return false;
    if (view === 'unscreened' && r.status === 'screened') return false;
    if (view === 'invited' && !r.invitedTo) return false;
    return match(r.name, r.email, r.currentTitle, (r.skills || []).join(' '), r.fileName);
  });
}

/** The row the list shows: no resume text, no full profile. */
const rowView = (r) => ({
  id: r.id,
  name: r.name || '',
  email: r.email || '',
  phone: r.phone || '',
  fileName: r.fileName || '',
  source: r.source,
  status: r.status,
  error: r.error || null,
  currentTitle: r.currentTitle || '',
  totalYears: r.totalYears ?? null,
  skills: r.skills || [],
  score: r.score ?? null,
  verdict: r.verdict || null,
  summary: r.summary || '',
  matchedSkills: r.matchedSkills || [],
  missingSkills: r.missingSkills || [],
  meetsMinYears: r.meetsMinYears ?? null,
  flag: r.flag || null,
  decision: r.decision || null,
  invitedTo: r.invitedTo || null,
  createdAt: r.createdAt,
});

/* ── Openings ──────────────────────────────────────────────────────────── */

router.get('/', async (req, res) => {
  try {
    const openings = await listOpenings(req.user.email);
    const rows = await Promise.all(openings.map(async (o) => {
      const [total, marks] = await Promise.all([countApplicants(o.id), readMarks(o.id)]);
      const shortlisted = Object.values(marks).filter(m => m?.decision === 'shortlisted').length;
      const invited = Object.values(marks).filter(m => m?.invitedTo).length;
      return openingView(o, { counts: { total, shortlisted, invited } });
    }));
    rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    res.json(rows.map(({ description, ...rest }) => rest));
  } catch (err) {
    console.error('[openings] list', err);
    res.status(500).json({ error: 'Your job openings could not be loaded.' });
  }
});

router.post('/', openingCreateLimiter, enforceOpeningQuota, async (req, res) => {
  try {
    const title = str(req.body?.title, 160);
    const description = str(req.body?.description, JD_MAX_CHARS);
    if (!title) return res.status(400).json({ error: 'Give the job a title.' });
    if (description.length < 120) {
      return res.status(400).json({ error: 'Paste the full job description - screening reads it to score each resume.' });
    }

    // The requirements are read from the description, then the recruiter
    // edits them. Reading can fail (no AI configured, an odd JD); the opening
    // is still created and the requirements are typed in by hand.
    let requirements = { mustHave: [], niceToHave: [], minYears: null };
    let requirementsNote = null;
    try {
      const read = await readRequirements(title, description);
      requirements = {
        mustHave: skillList(read.mustHave),
        niceToHave: skillList(read.niceToHave),
        minYears: read.minYears,
      };
      requirementsNote = { read: true, inferred: read.inferred };
    } catch (err) {
      requirementsNote = {
        read: false,
        reason: err instanceof LlmNotConfiguredError
          ? 'Automatic reading is not available here. Add the must-have skills yourself.'
          : 'The description could not be read automatically. Add the must-have skills yourself.',
      };
    }

    const now = new Date().toISOString();
    const opening = await saveOpening({
      id: crypto.randomUUID(),
      recruiterId: norm(req.user.email),
      title,
      description,
      location: str(req.body?.location, 120),
      status: 'open',
      requirements,
      requirementsNote,
      assessments: [],
      createdAt: now,
      updatedAt: now,
    });
    res.status(201).json(openingView(opening, { counts: tally([]) }));
  } catch (err) {
    console.error('[openings] create', err);
    res.status(500).json({ error: 'The job opening could not be created.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const rows = await readApplicants(opening.id);
    const counts = tally(rows);
    // Screening that stopped when the server restarted is picked up again
    // here, which is when somebody would notice it had not finished.
    if (counts.queued && !isScreening(opening.id)) kickScreening(opening.id);
    res.json(openingView(opening, { counts, screening: counts.queued > 0 }));
  } catch (err) {
    console.error('[openings] get', err);
    res.status(500).json({ error: 'That job opening could not be loaded.' });
  }
});

router.patch('/:id', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const body = req.body || {};
    const next = { ...opening };

    if (body.title !== undefined) {
      const title = str(body.title, 160);
      if (!title) return res.status(400).json({ error: 'The title cannot be empty.' });
      next.title = title;
    }
    if (body.location !== undefined) next.location = str(body.location, 120);
    if (body.status !== undefined) {
      if (!['open', 'closed'].includes(body.status)) return res.status(400).json({ error: 'Status is open or closed.' });
      next.status = body.status;
    }
    let requirementsChanged = false;
    if (body.requirements !== undefined) {
      const r = body.requirements || {};
      const minYears = yearsOrNull(r.minYears);
      if (minYears === undefined) return res.status(400).json({ error: 'Minimum experience is a number of years, 0 to 40.' });
      const requirements = { mustHave: skillList(r.mustHave), niceToHave: skillList(r.niceToHave), minYears };
      requirementsChanged = JSON.stringify(requirements) !== JSON.stringify(opening.requirements || {});
      next.requirements = requirements;
    }
    next.updatedAt = new Date().toISOString();
    await saveOpening(next);
    res.json(openingView(next, { requirementsChanged }));
  } catch (err) {
    console.error('[openings] update', err);
    res.status(500).json({ error: 'The job opening could not be saved.' });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    await deleteOpening(opening);
    res.json({ deleted: true });
  } catch (err) {
    console.error('[openings] delete', err);
    res.status(500).json({ error: 'The job opening could not be deleted.' });
  }
});

/* ── Applicants ────────────────────────────────────────────────────────── */

/**
 * Resumes uploaded by the recruiter: text already pulled out of the PDF or
 * Word file in the browser, or one row of a job site's applicant export.
 */
router.post('/:id/applicants', uploadLimiter, async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: 'No resumes were sent.' });
    if (items.length > UPLOAD_BATCH) {
      return res.status(400).json({ error: `Send at most ${UPLOAD_BATCH} resumes at a time.` });
    }

    const usable = [];
    const skipped = [];
    for (const it of items) {
      const text = typeof it?.text === 'string' ? it.text.slice(0, RESUME_MAX_CHARS) : '';
      const label = str(it?.fileName, 160) || str(it?.name, 120) || 'Resume';
      if (text.replace(/\s+/g, '').length < RESUME_MIN_CHARS / 2) {
        skipped.push({ label, reason: 'No readable text. A scanned image needs to be saved as a text PDF first.' });
        continue;
      }
      const email = str(it?.email, 200).toLowerCase();
      usable.push({
        text,
        fileName: str(it?.fileName, 160),
        name: str(it?.name, 120),
        email: EMAIL_RE.test(email) ? email : '',
        phone: str(it?.phone, 40),
      });
    }

    const result = usable.length
      ? await addApplicants(opening, usable, { source: cleanSource(req.body?.source || 'upload') })
      : { added: [], duplicates: [], skipped: [] };
    if (result.added.length) kickScreening(opening.id);
    res.status(201).json({
      added: result.added.length,
      duplicates: result.duplicates,
      skipped: [...skipped, ...result.skipped],
    });
  } catch (err) {
    console.error('[openings] upload', err);
    res.status(500).json({ error: 'Those resumes could not be added.' });
  }
});

router.get('/:id/applicants', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const all = await readApplicants(opening.id);
    const list = ranked(filtered(all, req.query), req.query.sort);
    // Rank is the position among everyone screened, whatever the filter, so
    // "#3" means the same thing on every tab.
    const rankOf = new Map(ranked(all.filter(r => r.status === 'screened'), 'score').map((r, i) => [r.id, i + 1]));
    const page = pageOf(list, req.query);
    res.json({
      ...page,
      items: page.items.map(r => ({ ...rowView(r), rank: rankOf.get(r.id) || null })),
      counts: tally(all),
    });
  } catch (err) {
    console.error('[openings] applicants', err);
    res.status(500).json({ error: 'The applicants could not be loaded.' });
  }
});

/**
 * The ids a quick selection picks: the top N by score, and/or everyone at or
 * above a score. Answered here rather than in the browser because the
 * browser only holds the page it is showing.
 */
router.get('/:id/applicants/ids', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const all = await readApplicants(opening.id);
    let list = ranked(filtered(all, req.query), 'score').filter(r => r.status === 'screened');
    const minScore = Number(req.query.minScore);
    if (req.query.minScore !== undefined && req.query.minScore !== '' && Number.isFinite(minScore)) {
      list = list.filter(r => (r.score ?? 0) >= minScore);
    }
    const top = Math.floor(Number(req.query.top));
    if (Number.isFinite(top) && top > 0) list = list.slice(0, top);
    res.json({ ids: list.map(r => r.id) });
  } catch (err) {
    console.error('[openings] ids', err);
    res.status(500).json({ error: 'That selection could not be made.' });
  }
});

/** The people to invite: shortlisted and not yet sent to an assessment. */
router.get('/:id/shortlist', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const all = await readApplicants(opening.id);
    const people = ranked(all.filter(r => r.decision === 'shortlisted'), 'score').map(r => ({
      id: r.id, name: r.name || '', email: r.email || '', score: r.score ?? null, invitedTo: r.invitedTo || null,
    }));
    res.json({ people });
  } catch (err) {
    console.error('[openings] shortlist', err);
    res.status(500).json({ error: 'The shortlist could not be loaded.' });
  }
});

router.get('/:id/applicants/:applicantId', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const a = await readApplicant(opening.id, String(req.params.applicantId).slice(0, 80));
    if (!a) return res.status(404).json({ error: 'Applicant not found' });
    res.json({ ...rowView(a), profile: a.profile, screening: a.screening, resumeText: a.resumeText, consentAt: a.consentAt || null });
  } catch (err) {
    console.error('[openings] applicant', err);
    res.status(500).json({ error: 'That applicant could not be loaded.' });
  }
});

router.delete('/:id/applicants/:applicantId', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const done = await deleteApplicant(opening.id, String(req.params.applicantId).slice(0, 80));
    if (!done) return res.status(404).json({ error: 'Applicant not found' });
    res.json({ deleted: true });
  } catch (err) {
    console.error('[openings] delete applicant', err);
    res.status(500).json({ error: 'That applicant could not be removed.' });
  }
});

/** Shortlist, reject, or clear the mark, for many at once. */
router.post('/:id/applicants/decision', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
    const decision = req.body?.decision ?? null;
    if (!ids.length || ids.length > MAX_APPLICANTS) return res.status(400).json({ error: 'Pick who to mark.' });
    if (![null, 'shortlisted', 'rejected'].includes(decision)) return res.status(400).json({ error: 'Unknown decision.' });

    const [all, marks] = await Promise.all([readApplicants(opening.id), readMarks(opening.id)]);
    const known = new Set(all.map(r => r.id));
    const now = new Date().toISOString();
    const updates = {};
    for (const id of ids) {
      if (!known.has(id)) continue;
      updates[id] = { ...(marks[id] || {}), decision, decidedAt: decision ? now : null };
    }
    await writeMarks(opening.id, updates);
    res.json({ updated: Object.keys(updates).length, decision });
  } catch (err) {
    console.error('[openings] decision', err);
    res.status(500).json({ error: 'Those marks could not be saved.' });
  }
});

/**
 * Screens again: the ones that failed, or everyone after the requirements
 * changed. Re-scoring reuses what was already read from each resume, so it is
 * one model call per person, not two.
 */
router.post('/:id/rescreen', uploadLimiter, async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const mode = req.body?.mode === 'all' ? 'all' : 'failed';
    const all = await readApplicants(opening.id);
    const rows = all.filter(r => (mode === 'all' ? r.status !== 'queued' : r.status === 'failed'));
    const queued = await requeue(opening.id, rows, { keepProfile: true });
    if (queued) kickScreening(opening.id);
    res.json({ queued });
  } catch (err) {
    console.error('[openings] rescreen', err);
    res.status(500).json({ error: 'Screening could not be restarted.' });
  }
});

/**
 * Records that shortlisted applicants were invited to an assessment, after
 * the invitations themselves went out through the assessment's own invite
 * route (quota, plan and email all handled there).
 */
router.post('/:id/applicants/invited', async (req, res) => {
  try {
    const opening = await ownOpening(req, res);
    if (!opening) return;
    const assessmentId = str(req.body?.assessmentId, 80);
    const owns = assessmentId
      && await redis.sismember(`assessments:${norm(req.user.email)}`, assessmentId);
    if (!owns) return res.status(403).json({ error: 'That assessment is not yours.' });

    const emails = new Set((Array.isArray(req.body?.emails) ? req.body.emails : []).map(e => norm(e)));
    const [all, marks] = await Promise.all([readApplicants(opening.id), readMarks(opening.id)]);
    const now = new Date().toISOString();
    const updates = {};
    for (const r of all) {
      if (!r.email || !emails.has(norm(r.email))) continue;
      updates[r.id] = { ...(marks[r.id] || {}), invitedTo: { assessmentId, at: now } };
    }
    await writeMarks(opening.id, updates);
    if (!(opening.assessments || []).includes(assessmentId)) {
      await saveOpening({ ...opening, assessments: [...(opening.assessments || []), assessmentId], updatedAt: now });
    }
    res.json({ marked: Object.keys(updates).length });
  } catch (err) {
    console.error('[openings] invited', err);
    res.status(500).json({ error: 'The invitations could not be recorded.' });
  }
});

export default router;

/* ── The public apply page ─────────────────────────────────────────────── */
//
// The link a recruiter pastes as the "apply" URL on a job post. No account:
// the applicant gives a name, an email and a resume, and agrees to it being
// screened for this job. That agreement is recorded with the application.

export const publicApplyRouter = Router();

const applyLimiter = rateLimit({ name: 'apply', max: 10, windowSeconds: 60 * 60 });
const applyEmailLimiter = rateLimit({
  name: 'apply-email',
  // Counts attempts, not applications: a form sent back for a missing tick
  // or an unreadable file is an attempt too.
  max: 5,
  windowSeconds: 24 * 60 * 60,
  keyFn: (req) => `${String(req.params.id).slice(0, 80)}:${norm(req.body?.email)}`,
});

publicApplyRouter.get('/:id', async (req, res) => {
  try {
    const opening = await getOpening(String(req.params.id));
    if (!opening) return res.status(404).json({ error: 'This job is not on the site any more.' });
    const owner = await store.getUser(opening.recruiterId).catch(() => null);
    const full = (await countApplicants(opening.id)) >= MAX_APPLICANTS;
    res.json({
      id: opening.id,
      title: opening.title,
      company: companyLabel(owner) || '',
      description: opening.description,
      location: opening.location || '',
      open: opening.status !== 'closed' && !full,
    });
  } catch (err) {
    console.error('[apply] get', err);
    res.status(500).json({ error: 'This job could not be loaded.' });
  }
});

publicApplyRouter.post('/:id', applyLimiter, applyEmailLimiter, async (req, res) => {
  try {
    const opening = await getOpening(String(req.params.id));
    if (!opening) return res.status(404).json({ error: 'This job is not on the site any more.' });
    if (opening.status === 'closed') return res.status(410).json({ error: 'This job is no longer taking applications.' });

    const name = str(req.body?.name, 120);
    const email = str(req.body?.email, 200).toLowerCase();
    const phone = str(req.body?.phone, 40);
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, RESUME_MAX_CHARS) : '';
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (req.body?.consent !== true) {
      return res.status(400).json({ error: 'Tick the box to agree to your resume being screened for this job.' });
    }
    if (text.replace(/\s+/g, '').length < RESUME_MIN_CHARS / 2) {
      return res.status(400).json({
        error: 'Your resume has no readable text. If it is a scanned image, save it as a text PDF and try again.',
      });
    }

    const result = await addApplicants(opening, [{
      text, name, email, phone,
      fileName: str(req.body?.fileName, 160),
      consentAt: new Date().toISOString(),
    }], { source: cleanSource(req.body?.source || 'apply-link') });

    if (result.duplicates.length) {
      return res.status(409).json({ error: 'You have already applied for this job.', code: 'ALREADY_APPLIED' });
    }
    if (!result.added.length) {
      return res.status(410).json({ error: 'This job is no longer taking applications.' });
    }
    kickScreening(opening.id);
    res.status(201).json({ applied: true });
  } catch (err) {
    console.error('[apply] post', err);
    res.status(500).json({ error: 'Your application could not be sent. Try again in a minute.' });
  }
});
