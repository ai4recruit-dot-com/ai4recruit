import crypto from 'crypto';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { store } from '../data/store.js';
import { generateQuestions } from '../services/questionGenerator.js';
import { selectChallenges, getChallengesForTopic } from '../domain/assessment/questionBank.js';
import { requireAuth } from '../middleware/auth.js';
import {
  enforceAssessmentQuota, enforceCandidateQuota, requireTopicFeatures, requireFeature,
} from '../middleware/plan.js';
import { singleFlight } from '../middleware/singleFlight.js';
import { jdDraftLimiter } from '../middleware/rateLimit.js';
import { draftFromJobDescription } from '../domain/assessment/jdAutofill.js';
import { LlmNotConfiguredError } from '../services/llm.js';
import { normalizeWindow, windowState } from '../domain/assessment/assessmentWindow.js';
import {
  hasFeature, featureUpgradeError, candidateAllowance, allowancePeriod,
} from '../domain/billing/plans.js';
import { reviewCandidateRows, summarise, MAX_ROWS } from '../domain/assessment/candidateRows.js';
import { solutionsFor } from '../domain/assessment/challengeSolutions.js';
import { renderAnswerKeyPdf, answerKeyFileName } from '../pdf/answerKeyPdf.js';
import { renderReportBuffer, reportFileName } from './report.js';
import { sendEmail, emailShell, button } from '../services/mailer.js';
import { primaryFrontendUrl } from '../config/env.js';
import { smartLink } from '../config/appLinks.js';

const FRONTEND_URL = primaryFrontendUrl;

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  try {
    const mine = await store.getAssessmentsByRecruiter(req.user.email);
    res.json(mine.map(a => ({
      id: a.id,
      position: a.position,
      yearsOfExperience: a.yearsOfExperience ?? null,
      experienceLevel: a.experienceLevel || null,
      focusArea: a.focusArea || null,
      passingScore: a.passingScore ?? null,
      topics: a.topics.map(t => ({ name: t.name, timePerQuestion: t.timePerQuestion })),
      createdAt: a.createdAt,
      sessionCount: (a.sessions || []).length,
      completedCount: (a.sessions || []).filter(s => s.status === 'completed').length,
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch assessments' });
  }
});

const MAX_YEARS = 40;

function normalizeDifficulty(d) {
  if (!d || typeof d !== 'object') return undefined;
  const easy = Math.max(0, Number(d.easy) || 0);
  const medium = Math.max(0, Number(d.medium) || 0);
  const hard = Math.max(0, Number(d.hard) || 0);
  if (easy + medium + hard === 0) return undefined;
  return { easy, medium, hard };
}

// Map a raw years-of-experience number onto the seniority buckets the question
// generator uses to calibrate its prompt. Exact years are also passed through
// so the AI can fine-tune within a bucket.
function bucketForYears(years) {
  if (years === null || years === undefined) return undefined;
  if (years <= 2) return 'junior';
  if (years <= 5) return 'mid';
  if (years <= 8) return 'senior';
  return 'lead';
}

// Escapes candidate/recruiter-supplied text before it goes into an email body.
function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

// A short "what to expect" block for the invitation email, built from the
// assessment's real shape so the candidate knows before they click whether they
// need a webcam and how long to set aside.
function assessmentBrief(assessment) {
  const topics = Array.isArray(assessment.topics) ? assessment.topics : [];
  const countOf = t =>
    Array.isArray(t.questionSets) ? (t.questionSets[0]?.length || 0)
      : Array.isArray(t.challengeSets) ? (t.challengeSets[0]?.length || 0)
        : (t.questions?.length ?? t.challenges?.length ?? 0);

  const mcq = topics.filter(t => (t.type || 'mcq') !== 'code');
  const code = topics.filter(t => t.type === 'code');
  const mcqCount = mcq.reduce((n, t) => n + countOf(t), 0);
  const codeCount = code.reduce((n, t) => n + countOf(t), 0);
  const seconds =
    mcq.reduce((n, t) => n + (t.timePerQuestion || 0) * countOf(t), 0) +
    code.reduce((n, t) => n + (t.timeLimit || 0), 0);

  const parts = [];
  if (mcqCount) parts.push(`${mcqCount} multiple-choice question${mcqCount === 1 ? '' : 's'}`);
  if (codeCount) parts.push(`${codeCount} coding challenge${codeCount === 1 ? '' : 's'}`);

  const rows = [
    ['Format', parts.join(' and ') || 'Technical assessment'],
    ['Topics', topics.map(t => escapeHtml(t.name)).join(', ') || '-'],
    ['Time needed', seconds >= 3600
      ? `about ${Math.floor(seconds / 3600)} hr ${Math.round((seconds % 3600) / 60)} min`
      : `about ${Math.max(1, Math.ceil(seconds / 60))} min`],
    ['Proctoring', assessment.cameraEnabled !== false
      ? 'Webcam required - snapshots and tab-switching are recorded'
      : 'No webcam needed - tab-switching and copy/paste are recorded'],
    ['Attempts', 'One only - you cannot restart once you begin'],
  ];

  return `<table style="border-collapse:collapse;font-size:14px;margin:16px 0">${rows
    .map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;white-space:nowrap">${k}</td><td style="padding:4px 0;color:#14181f">${v}</td></tr>`)
    .join('')}</table>`;
}

// How many parallel sets an assessment carries.
//
// One, normally: every candidate sits the same paper, so there is one set to
// store and one to serve. Ten only when the recruiter has asked for variation,
// in which case a candidate is handed one of them at random.
//
// Either way a single larger pool is generated per skill and the sets are
// sampled from it, rather than making ten AI calls.
export const NUM_SETS = 10;
const SINGLE_SET = 1;
const POOL_MULTIPLIER = 3;   // generate ~3x the questions, then sample sets from them
const POOL_CAP = 40;         // don't ask the model for an unbounded pile in one go
const JD_MAX_CHARS = 12000;  // cap on stored/forwarded job-description text

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1); // crypto, not Math.random - same rule as the OTP
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Build NUM_SETS question sets by sampling `perSet` from the shared pool. Ids are
// reassigned 1..perSet within each set so serving and scoring stay index-aligned.
function buildQuestionSets(pool, perSet, numSets) {
  const size = Math.min(perSet, pool.length);
  return Array.from({ length: numSets }, () =>
    shuffle(pool).slice(0, size).map((q, i) => ({ ...q, id: i + 1 }))
  );
}

// Vary code challenges per set from the curated bank, as far as the bank allows.
function buildChallengeSets(topicName, perSet, numSets) {
  const pool = getChallengesForTopic(topicName) || [];
  if (!pool.length) {
    const fallback = selectChallenges(topicName, perSet);
    return Array.from({ length: numSets }, () => fallback);
  }
  const size = Math.min(perSet, pool.length);
  return Array.from({ length: numSets }, () => shuffle(pool).slice(0, size));
}

/**
 * Builds each topic's questions.
 *
 * `varyQuestions` decides how many sets are stored, not just which one is
 * served. Ten sets were kept on every assessment even when nine of them could
 * never be shown - ten times the questions in the document, and a standing
 * invitation for something to serve one of the hidden nine by accident. One
 * paper means one set on disk.
 */
export async function buildTopics(topics, position, defaults, { varyQuestions = false } = {}) {
  const sets = varyQuestions ? NUM_SETS : SINGLE_SET;

  return Promise.all(
    topics.map(async (t) => {
      if (t.type === 'code') {
        const perSet = Math.max(1, Number(t.challengeCount) || 3);
        return {
          name: t.name,
          type: 'code',
          timeLimit: t.timeLimit || 45 * 60,
          challengeSets: buildChallengeSets(t.name, perSet, sets),
          setCount: sets,
        };
      }
      // Each MCQ skill carries its own difficulty mix; its per-set question count
      // is the sum of easy + medium + hard.
      const difficulty = normalizeDifficulty(t.difficulty);
      const count = difficulty ? difficulty.easy + difficulty.medium + difficulty.hard : 10;

      // Generate one shared pool (~POOL_MULTIPLIER x count, capped), then sample
      // each set from it. Difficulty is scaled up by the same factor so the pool
      // keeps roughly the requested easy/medium/hard proportions.
      const poolTarget = Math.min(count * POOL_MULTIPLIER, POOL_CAP);
      const factor = poolTarget / count;
      const poolDifficulty = difficulty
        ? {
            easy: Math.max(0, Math.round(difficulty.easy * factor)),
            medium: Math.max(0, Math.round(difficulty.medium * factor)),
            hard: Math.max(0, Math.round(difficulty.hard * factor)),
          }
        : undefined;

      const focusArea =
        typeof t.focusArea === 'string' && t.focusArea.trim() ? t.focusArea.trim().slice(0, 500) : undefined;

      const pool = await generateQuestions(t.name, position, {
        experienceLevel: defaults.experienceLevel,
        yearsOfExperience: defaults.yearsOfExperience,
        focusArea,
        difficulty: poolDifficulty,
        jobDescription: defaults.jobDescription,
        fromJobDescription: !!t.fromJobDescription,
      });

      return {
        name: t.name,
        type: 'mcq',
        timePerQuestion: Number(t.timePerQuestion),
        focusArea: focusArea || null,
        difficulty: difficulty || null,
        fromJobDescription: t.fromJobDescription || undefined,
        questionSets: buildQuestionSets(pool, count, sets),
        setCount: sets,
      };
    })
  );
}

// Quota is checked and reserved before the route body runs. Generation makes
// several AI calls and takes tens of seconds, so counting afterwards would
// leave the whole window open for a second request to slip through.
router.post(
  '/',
  // One generation at a time per account, ahead of the quota check so a
  // request refused for being second never spends (and then refunds) a slot.
  // Generation takes tens of seconds, and a second tab was enough to buy two
  // assessments - or, on an unlimited plan, to pay for two AI runs - for one
  // deliberate action.
  singleFlight('assessment-create', {
    ttlSeconds: 180,
    message: 'An assessment is already being generated on this account. '
      + 'It takes up to a minute - wait for it to finish before starting another.',
  }),
  requireTopicFeatures,
  enforceAssessmentQuota,
  async (req, res) => {
  const {
    position,
    topics,
    expiresAt,
    yearsOfExperience,
    instructions,
    passingScore,
    jobDescription,
    cameraEnabled,
    varyQuestions,
    window: windowInput,
  } = req.body;

  if (!position || !Array.isArray(topics) || topics.length === 0) {
    return res.status(400).json({ error: 'position and topics are required' });
  }
  for (const t of topics) {
    if (!t.name) {
      return res.status(400).json({ error: 'Each skill needs a name' });
    }
    if (t.type === 'code') continue;
    if (!t.timePerQuestion) {
      return res.status(400).json({ error: `Skill "${t.name}" needs a time per question` });
    }
    if (!normalizeDifficulty(t.difficulty)) {
      return res.status(400).json({ error: `Skill "${t.name}" needs at least one question (easy, medium or hard)` });
    }
  }

  let years = null;
  if (yearsOfExperience !== undefined && yearsOfExperience !== null && yearsOfExperience !== '') {
    years = Number(yearsOfExperience);
    if (!Number.isFinite(years) || years < 0 || years > MAX_YEARS) {
      return res.status(400).json({ error: `yearsOfExperience must be between 0 and ${MAX_YEARS}` });
    }
    years = Math.round(years);
  }
  const bucket = bucketForYears(years);

  const jd = typeof jobDescription === 'string' ? jobDescription.trim().slice(0, JD_MAX_CHARS) : '';

  // A schedule is a paid feature, but sending no schedule is not - so this
  // refuses only an account that actually asked for one.
  let schedule = null;
  try {
    schedule = normalizeWindow(windowInput);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
  if (schedule && !hasFeature(req.account, 'timed-window')) {
    // Built from the catalogue like every other gate, so the plans it names
    // stay right if timed-window ever moves between them.
    const refusal = featureUpgradeError(req.account, 'timed-window');
    return res.status(403).json({
      ...refusal,
      error: `${refusal.error} Create the assessment without a window, or upgrade.`,
    });
  }

  const defaults = {
    experienceLevel: bucket,
    yearsOfExperience: years,
    jobDescription: jd || undefined,
  };

  try {
    const varied = varyQuestions === true;
    const topicsWithQuestions = await buildTopics(topics, position, defaults, { varyQuestions: varied });

    const assessment = {
      id: uuidv4(),
      position,
      recruiterId: req.user.email,
      yearsOfExperience: years,
      experienceLevel: bucket || null,
      difficulty: null,
      instructions: (instructions && instructions.trim()) || null,
      passingScore:
        passingScore === undefined || passingScore === null || passingScore === ''
          ? null
          : Math.min(100, Math.max(0, Number(passingScore))),
      cameraEnabled: cameraEnabled !== false,
      topics: topicsWithQuestions,
      setCount: varied ? NUM_SETS : SINGLE_SET,
      // Everyone sits the same paper unless the recruiter deliberately asks
      // otherwise. The sets are still generated and stored, so switching this
      // on later costs nothing and an assessment already in flight keeps the
      // sets it was built with - but only set 0 is served while this is false,
      // which is what makes a single answer key meaningful.
      varyQuestions: varied,
      window: schedule,
      sessions: [],
      createdAt: new Date().toISOString(),
      expiresAt: expiresAt || null,
    };

    await store.saveAssessment(assessment);
    res.status(201).json({ id: assessment.id, message: 'Assessment created successfully' });
  } catch (err) {
    console.error('Question generation error:', err);
    res.status(500).json({ error: `Failed to generate questions: ${err.message}` });
  }
});

/**
 * Read a job description and propose the assessment to build from it.
 *
 * Deliberately separate from creation. The recruiter sees the draft, changes
 * what they disagree with, and only then generates questions - which is the
 * expensive, slow, irreversible half. Folding the two together would mean a
 * misread JD costs a full generation run and a spent assessment slot.
 *
 * Rate-limited because each call is a model request that nothing else charges
 * for: without a limit, a loop over one JD is free AI usage on our bill.
 */
router.post('/draft-from-jd', jdDraftLimiter, async (req, res) => {
  try {
    const draft = await draftFromJobDescription(req.body?.jobDescription, {
      position: typeof req.body?.position === 'string' ? req.body.position.trim() : '',
    });

    if (!draft.skills.length) {
      return res.status(422).json({
        error: 'No skills could be read from that job description. '
          + 'It may be mostly about the company rather than the role - add the skills yourself below.',
        code: 'NO_SKILLS_FOUND',
        draft,
      });
    }

    res.json({ draft });
  } catch (err) {
    if (err instanceof LlmNotConfiguredError) {
      return res.status(503).json({
        error: 'Automatic reading is unavailable on this deployment. Fill the form in below - '
          + 'the job description is still used when the questions are generated.',
        code: 'LLM_NOT_CONFIGURED',
      });
    }
    if (err.status === 400) return res.status(400).json({ error: err.message });

    console.error('[jd-draft]', err);
    res.status(502).json({
      error: 'That job description could not be read automatically. Fill the form in below - '
        + 'the description is still used when the questions are generated.',
      code: 'JD_DRAFT_FAILED',
    });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    res.json({
      id: assessment.id,
      position: assessment.position,
      experienceLevel: assessment.experienceLevel || null,
      focusArea: assessment.focusArea || null,
      difficulty: assessment.difficulty || null,
      instructions: assessment.instructions || null,
      passingScore: assessment.passingScore ?? null,
      cameraEnabled: assessment.cameraEnabled !== false,
      // Whether everyone sits the same paper, and the scheduled sitting if one
      // was set. The pipeline needs both: the first decides whether a single
      // answer key means anything, the second whether the link is live yet.
      varyQuestions: assessment.varyQuestions === true,
      window: windowState(assessment),
      createdAt: assessment.createdAt,
      topics: assessment.topics.map(t => ({
        name: t.name,
        type: t.type || 'mcq',
        timePerQuestion: t.timePerQuestion,
        experienceLevel: t.experienceLevel || null,
        focusArea: t.focusArea || null,
        difficulty: t.difficulty || null,
        questionCount: Array.isArray(t.questionSets)
          ? (t.questionSets[0]?.length || 0)
          : Array.isArray(t.challengeSets)
            ? (t.challengeSets[0]?.length || 0)
            : Array.isArray(t.questions)
              ? t.questions.length
              : Array.isArray(t.challenges)
                ? t.challenges.length
                : undefined,
        setCount: assessment.setCount || t.setCount || 1,
      })),
      invites: assessment.invites || [],
      sessions: (assessment.sessions || []).map(s => ({
        id: s.id,
        candidateName: s.candidateName,
        candidateEmail: s.candidateEmail,
        status: s.status,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
        topicResults: s.topicResults || [],
        totalScore: s.totalScore,
        totalPossible: s.totalPossible,
        // When the report was emailed, so the pipeline can show who has had
        // theirs and a bulk send does not go out twice by accident.
        reportSentAt: s.reportSentAt || null,
        // An attempt the window ended for, rather than one the candidate
        // finished. The difference matters when reading a partial score.
        closedByWindow: !!s.closedByWindow,
        proctoring: s.proctoring
          ? {
              tabSwitches: s.proctoring.tabSwitches || 0,
              eventCount: (s.proctoring.events || []).length,
              snapshotCount: (s.proctoring.snapshots || []).length,
              events: s.proctoring.events || [],
              snapshots: s.proctoring.snapshots || [],
            }
          : null,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch assessment' });
  }
});

router.post('/:id/topics', async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const { topics } = req.body;
    if (!Array.isArray(topics) || topics.length === 0) {
      return res.status(400).json({ error: 'topics array is required' });
    }

    const defaults = {
      experienceLevel: assessment.experienceLevel || undefined,
      focusArea: assessment.focusArea || undefined,
      difficulty: assessment.difficulty || undefined,
    };

    const newTopics = await buildTopics(topics, assessment.position, defaults, {
      varyQuestions: assessment.varyQuestions === true,
    });

    assessment.topics.push(...newTopics);
    await store.saveAssessment(assessment);
    res.json({ message: 'Topics added successfully', topicCount: assessment.topics.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add topics' });
  }
});

/**
 * The invitation email, shared by the single invite and the bulk upload so the
 * two cannot drift into saying different things.
 */
function sendInviteEmail(assessment, invite, recruiterName) {
  // The candidate may open this on a phone with the app installed, so the
  // emailed URL is the smart link: it offers the app and falls back to the
  // website. With deep links switched off smartLink() returns the plain web
  // URL, which is exactly what this line used to be.
  const webLink = `${FRONTEND_URL}/assess/${assessment.id}`;
  const link = smartLink(`/assess/${assessment.id}`);

  return sendEmail({
    to: invite.candidateEmail,
    subject: `You've been invited to complete an assessment - ${assessment.position}`,
    html: emailShell(`
      <h2 style="margin-top:0">Assessment Invitation</h2>
      <p>Hi ${escapeHtml(invite.candidateName)},</p>
      <p>You've been invited by <strong>${escapeHtml(recruiterName)}</strong> to complete a technical assessment for the <strong>${escapeHtml(assessment.position)}</strong> role.</p>
      ${assessmentBrief(assessment)}
      ${windowNotice(assessment)}
      <p>Click below to begin. You'll verify your email with a one-time code before starting, and the full instructions are shown on the first page.</p>
      ${button(link, 'Start Assessment →')}
      <p style="color:#6b7280;font-size:13px">Or paste this link into your browser:<br>${webLink}</p>
    `),
  });
}

/**
 * The sitting time, spelled out in the invitation.
 *
 * A scheduled assessment that does not say when it opens is a link that simply
 * does not work when the candidate tries it, so this is not decoration.
 */
function windowNotice(assessment) {
  const w = assessment.window;
  if (!w?.opensAt || !w?.closesAt) return '';

  const fmt = (iso) => new Date(iso).toLocaleString('en-US', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });

  return `
    <div style="border:1px solid #fde68a;background:#fffbeb;border-radius:8px;padding:12px 14px;margin:16px 0">
      <p style="margin:0 0 4px;font-weight:600;color:#92400e">This assessment is open for a set time only</p>
      <p style="margin:0;color:#92400e;font-size:14px">
        Opens ${escapeHtml(fmt(w.opensAt))}<br>
        Closes ${escapeHtml(fmt(w.closesAt))}
      </p>
      <p style="margin:8px 0 0;color:#92400e;font-size:13px">
        You must start and finish inside this window. Anything you have submitted when it closes is saved and scored.
      </p>
    </div>`;
}

router.post('/:id/invite', enforceCandidateQuota, async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const { candidateName, candidateEmail } = req.body;
    if (!candidateName || !candidateEmail) {
      return res.status(400).json({ error: 'candidateName and candidateEmail are required' });
    }

    const invite = {
      candidateName: candidateName.trim(),
      candidateEmail: candidateEmail.trim().toLowerCase(),
      invitedAt: new Date().toISOString(),
    };
    await store.addInvite(assessment.id, invite);

    const emailResult = await sendInviteEmail(assessment, invite, req.user.name);

    res.status(201).json({ invite, emailSent: emailResult.sent, emailReason: emailResult.reason || null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to invite candidate' });
  }
});

/**
 * Invite everyone in an uploaded spreadsheet.
 *
 * The whole upload is admitted or refused as one. Inviting as many as the
 * allowance happens to cover and quietly dropping the rest would leave the
 * recruiter believing a drive had gone out when half of it had not, and the
 * half that did cannot be recalled.
 */
router.post('/:id/invite/bulk', requireFeature('bulk-invite'), async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const rows = req.body?.candidates;
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'Upload a file with at least one candidate row.' });
    }
    if (rows.length > MAX_ROWS) {
      return res.status(400).json({
        error: `That file has ${rows.length} rows. Upload at most ${MAX_ROWS} at a time.`,
        code: 'TOO_MANY_ROWS',
      });
    }

    const already = new Set(
      (assessment.invites || []).map(i => String(i.candidateEmail || '').trim().toLowerCase())
    );
    const { valid, rejected, duplicates } = reviewCandidateRows(rows, already);

    if (!valid.length) {
      return res.status(400).json({
        error: 'No row in that file could be invited. Every row needs both a name and a valid email.',
        code: 'NO_VALID_ROWS',
        rejected,
        duplicates,
      });
    }

    // One decision for the whole batch, inside the account lock. The bucket
    // comes from the account: a day on Starter, a month on the paid plans.
    const period = allowancePeriod(req.account || await store.getUser(req.user.email));
    const reservation = await store.reserveQuota(
      req.user.email,
      'candidate',
      (fresh) => candidateAllowance(fresh).limit,
      period,
      valid.length,
    );

    if (reservation?.missing) {
      return res.status(401).json({ error: 'This account no longer exists.' });
    }
    if (!reservation.ok) {
      return res.status(403).json({
        error: `That file would invite ${valid.length} candidates but only `
          + `${reservation.remaining} ${reservation.remaining === 1 ? 'is' : 'are'} left in your `
          + `${candidateAllowance(req.account).cadence === 'day' ? 'daily' : 'monthly'} allowance. `
          + (candidateAllowance(req.account).cadence === 'day'
            ? 'More become available tomorrow, or choose a plan for a monthly allowance.'
            : 'Upgrade for a higher limit, or upload a shorter list - the allowance resets next month.'),
        code: 'CANDIDATE_QUOTA_EXCEEDED',
        usage: { used: reservation.used, limit: reservation.limit, remaining: reservation.remaining, period },
        requested: valid.length,
        upgradeUrl: '/pricing',
      });
    }

    const invitedAt = new Date().toISOString();
    const results = [];
    let sent = 0;
    let failed = 0;

    for (const row of valid) {
      const invite = { candidateName: row.name, candidateEmail: row.email, invitedAt };
      try {
        // eslint-disable-next-line no-await-in-loop
        await store.addInvite(assessment.id, invite);
        // eslint-disable-next-line no-await-in-loop
        const mail = await sendInviteEmail(assessment, invite, req.user.name);
        if (mail.sent) sent += 1; else failed += 1;
        results.push({
          row: row.row,
          email: row.email,
          name: row.name,
          status: mail.sent ? 'invited' : 'not-emailed',
          reason: mail.reason || null,
        });
      } catch (err) {
        failed += 1;
        results.push({ row: row.row, email: row.email, name: row.name, status: 'failed', reason: err.message });
      }
    }

    // Rows that never became an invitation give their allowance back. The
    // reservation covered the batch as planned, not as it turned out.
    if (failed) {
      store.refundQuota(req.user.email, 'candidate', period, failed).catch(
        e => console.error('[quota] bulk invite refund failed:', e.message)
      );
    }

    res.status(201).json({
      summary: summarise({ sent, failed, rejected: rejected.length, duplicates: duplicates.length }),
      sent,
      failed,
      invited: results,
      rejected,
      duplicates,
      usage: { used: reservation.used - failed, limit: reservation.limit, period },
    });
  } catch (err) {
    console.error('[bulk-invite]', err);
    res.status(500).json({ error: 'Failed to invite from that file' });
  }
});

/**
 * Set or clear the sitting window after the assessment exists.
 *
 * Recruiters routinely build the assessment first and agree the slot later, so
 * requiring it at creation would mean rebuilding one to schedule it.
 */
router.patch('/:id/schedule', requireFeature('timed-window'), async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    let schedule;
    try {
      schedule = normalizeWindow(req.body?.window);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }

    // Moving the window while people are sitting the assessment would change
    // the deadline under them, so this only applies while nobody is mid-attempt.
    const running = (assessment.sessions || []).filter(s => s.status !== 'completed');
    if (running.length && schedule) {
      return res.status(409).json({
        error: `${running.length} candidate${running.length === 1 ? ' is' : 's are'} part-way through this `
          + 'assessment. Changing the window now would move their deadline. Wait until they finish.',
        code: 'ATTEMPTS_IN_PROGRESS',
        inProgress: running.length,
      });
    }

    assessment.window = schedule;
    await store.saveAssessment(assessment);

    res.json({ window: windowState(assessment), message: schedule ? 'Window saved.' : 'Window removed.' });
  } catch (err) {
    console.error('[schedule]', err);
    res.status(500).json({ error: 'Failed to save the window' });
  }
});

/**
 * Builds the answer key for an assessment: the MCQ answers, and for coding
 * topics the full brief plus a worked solution per language.
 *
 * Shared by the JSON endpoint and the PDF, so the download and the panel can
 * never show different answers.
 */
function buildAnswerKey(assessment) {
  const varied = assessment.varyQuestions === true;

  const topics = (assessment.topics || []).map((t, index) => {
    if ((t.type || 'mcq') !== 'mcq') {
      // A coding topic used to return three fields - id, title, difficulty -
      // and the panel said the tests were the answer. That is true of the
      // marking but useless to the person doing it: there was nothing to read
      // a candidate's submission against, and the CSV skipped these rows
      // entirely, so a coding assessment exported an empty file.
      //
      // The brief, the tests and a model answer in each language the editor
      // offers are all returned now. See lib/challengeSolutions.js for why the
      // answers live outside the challenge bank.
      const challenges = (Array.isArray(t.challengeSets) ? t.challengeSets[0] : t.challenges) || [];

      return {
        index,
        name: t.name,
        type: 'code',
        timeLimit: t.timeLimit || null,
        challenges: challenges.map((c) => {
          const model = solutionsFor(c.id);
          return {
            id: c.id,
            title: c.title,
            difficulty: c.difficulty || null,
            description: c.description || null,
            timeLimit: c.timeLimit || null,
            hints: c.hints || [],
            // What the candidate started from, so the recruiter can see how
            // much of a submission is actually theirs.
            starterCode: c.starterCode || {},
            testCases: (c.testCases || []).map(tc => ({
              input: tc.input ?? null,
              expected: tc.expected ?? null,
            })),
            approach: model?.approach || null,
            complexity: model?.complexity || null,
            watchFor: model?.watchFor || null,
            note: model?.note || null,
            solutions: model?.languages || [],
          };
        }),
      };
    }

    const sets = Array.isArray(t.questionSets) ? t.questionSets : [t.questions || []];
    const served = varied ? sets : sets.slice(0, 1);

    return {
      index,
      name: t.name,
      type: 'mcq',
      sets: served.map((questions, setIndex) => ({
        setIndex,
        questions: (questions || []).map(q => ({
          id: q.id,
          question: q.question,
          options: q.options || [],
          // `correct` is the index into options, as the scorer reads it.
          correctIndex: q.correct,
          correctAnswer: Array.isArray(q.options) ? q.options[q.correct] ?? null : null,
          explanation: q.explanation || null,
          difficulty: q.difficulty || null,
        })),
      })),
    };
  });

  return {
    assessmentId: assessment.id,
    position: assessment.position,
    varyQuestions: varied,
    // Says plainly whether this key applies to everyone, so nobody marks a
    // paper against a set the candidate never saw.
    appliesToEveryCandidate: !varied,
    topics,
  };
}

/**
 * The answer key: every question, its options and which one is right, plus a
 * worked solution for each coding challenge.
 *
 * Only meaningful because one set is served to everybody. When a recruiter has
 * deliberately turned variation on, every set is returned and labelled, since
 * there is then no single paper to publish.
 */
router.get('/:id/answer-key', requireFeature('answer-key'), async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    res.json(buildAnswerKey(assessment));
  } catch (err) {
    console.error('[answer-key]', err);
    res.status(500).json({ error: 'Failed to load the answer key' });
  }
});

/** The same key as a PDF, for printing or handing to an interview panel. */
router.get('/:id/answer-key.pdf', requireFeature('answer-key'), async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const key = buildAnswerKey(assessment);
    const pdf = await renderAnswerKeyPdf(key);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${answerKeyFileName(assessment)}"`,
    );
    res.send(pdf);
  } catch (err) {
    console.error('[answer-key pdf]', err);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to generate the answer key' });
  }
});

/**
 * Email the scored report to candidates, one or many.
 *
 * The same endpoint serves both: sending to one person is sending to a list of
 * one, and a separate single-send route would be a second copy of the wording,
 * the attachment and the "already sent" bookkeeping.
 *
 * Only completed attempts are eligible. A report for an attempt still in
 * progress would be a partial score presented as a result.
 */
router.post('/:id/reports/send', requireFeature('bulk-report'), async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const all = req.body?.all === true;
    const requested = Array.isArray(req.body?.sessionIds) ? req.body.sessionIds : [];
    if (!all && !requested.length) {
      return res.status(400).json({ error: 'Choose at least one candidate, or send to everyone.' });
    }

    const completed = (assessment.sessions || []).filter(s => s.status === 'completed');
    const chosen = all ? completed : completed.filter(s => requested.includes(s.id));

    if (!chosen.length) {
      return res.status(400).json({
        error: all
          ? 'Nobody has completed this assessment yet, so there is no report to send.'
          : 'None of those candidates has completed the assessment yet.',
        code: 'NO_COMPLETED_SESSIONS',
      });
    }

    // Sending again is allowed - a candidate who lost the email will ask - but
    // it is deliberate rather than accidental, so a repeat has to say so.
    const resend = req.body?.resend === true;
    const alreadySent = chosen.filter(s => s.reportSentAt);
    if (alreadySent.length && !resend) {
      return res.status(409).json({
        error: `${alreadySent.length} of those candidates ${alreadySent.length === 1 ? 'has' : 'have'} `
          + 'already been sent their report. Send again to resend it.',
        code: 'ALREADY_SENT',
        alreadySent: alreadySent.map(s => ({ sessionId: s.id, email: s.candidateEmail, sentAt: s.reportSentAt })),
      });
    }

    const results = [];
    let sent = 0;
    let failed = 0;

    for (const session of chosen) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const pdf = await renderReportBuffer(assessment, session);
        const scored = session.totalPossible
          ? Math.round((session.totalScore / session.totalPossible) * 100)
          : 0;

        // eslint-disable-next-line no-await-in-loop
        const mail = await sendEmail({
          to: session.candidateEmail,
          subject: `Your assessment report - ${assessment.position}`,
          replyTo: req.user.email,
          html: emailShell(`
            <h2 style="margin-top:0">Your assessment report</h2>
            <p>Hi ${escapeHtml(session.candidateName || 'there')},</p>
            <p>Thank you for completing the <strong>${escapeHtml(assessment.position)}</strong> assessment.
               Your report is attached as a PDF.</p>
            <p style="font-size:15px">You scored <strong>${scored}%</strong>
               (${session.totalScore} of ${session.totalPossible}).</p>
            <p style="color:#6b7280;font-size:13px">
              This report was sent by ${escapeHtml(req.user.name)}. Reply to this email if you have any questions
              about it.
            </p>
          `),
          attachments: [{ filename: reportFileName(session), content: pdf }],
        });

        if (mail.sent) {
          sent += 1;
          // eslint-disable-next-line no-await-in-loop
          await store.updateSession(assessment.id, session.id, (s) => {
            s.reportSentAt = new Date().toISOString();
            s.reportSentBy = req.user.email;
          });
        } else {
          failed += 1;
        }

        results.push({
          sessionId: session.id,
          email: session.candidateEmail,
          name: session.candidateName,
          status: mail.sent ? 'sent' : 'not-sent',
          reason: mail.reason || null,
        });
      } catch (err) {
        failed += 1;
        console.error(`[reports] ${session.candidateEmail}:`, err.message);
        results.push({
          sessionId: session.id,
          email: session.candidateEmail,
          name: session.candidateName,
          status: 'failed',
          reason: err.message,
        });
      }
    }

    res.json({
      summary: `${sent} report${sent === 1 ? '' : 's'} sent`
        + (failed ? `, ${failed} failed` : ''),
      sent,
      failed,
      results,
    });
  } catch (err) {
    console.error('[reports] bulk send:', err);
    res.status(500).json({ error: 'Failed to send those reports' });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });
    await store.deleteAssessment(req.params.id);
    res.json({ message: 'Assessment deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete assessment' });
  }
});

export default router;
