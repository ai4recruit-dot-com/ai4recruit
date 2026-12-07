import crypto from 'crypto';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { store, redis } from '../data/store.js';
import {
  generateQuestions, generateQuestionSet, regenerateOneQuestion, refineQuestions, MAX_INSTRUCTION_CHARS,
} from '../services/questionGenerator.js';
import { availableProviders, resolveProvider, providerLabel } from '../services/llm.js';
import { selectChallenges, getChallengesForTopic } from '../domain/assessment/questionBank.js';
import { requireAuth } from '../middleware/auth.js';
import {
  enforceAssessmentQuota, enforceCandidateQuota, requireTopicFeatures, requireFeature,
} from '../middleware/plan.js';
import { singleFlight } from '../middleware/singleFlight.js';
import { jdDraftLimiter, generateLimiter, questionRegenLimiter, skillCheckLimiter } from '../middleware/rateLimit.js';
import { trialExpiredError } from '../domain/billing/trial.js';
import { draftFromJobDescription } from '../domain/assessment/jdAutofill.js';
import { classifySkills, normaliseSkill, MAX_SKILLS_PER_CHECK } from '../domain/assessment/skillCodeability.js';
import { LlmNotConfiguredError } from '../services/llm.js';
import { normalizeWindow, windowState } from '../domain/assessment/assessmentWindow.js';
import {
  hasFeature, featureUpgradeError, candidateAllowance, allowancePeriod, assessmentAllowance,
} from '../domain/billing/plans.js';
import { reviewCandidateRows, summarise, MAX_ROWS } from '../domain/assessment/candidateRows.js';
import { solutionsFor } from '../domain/assessment/challengeSolutions.js';
import { renderAnswerKeyPdf, answerKeyFileName } from '../pdf/answerKeyPdf.js';
import { renderReportBuffer, reportFileName } from './report.js';
import { sendEmail } from '../services/mailer.js';
import { buildInviteEmail } from '../email/inviteEmail.js';
import { enqueue, getJob } from '../jobs/queue.js';
import { INVITE_JOB, REPORT_JOB } from '../jobs/sendMail.js';
import { primaryFrontendUrl } from '../config/env.js';
import { smartLink } from '../config/appLinks.js';

const FRONTEND_URL = primaryFrontendUrl;

const router = Router();
router.use(requireAuth);

/**
 * Refuses a code challenge on a skill that is not about writing code.
 *
 * The form only offers the option where it fits; this is the same rule for
 * anything that calls the API directly. Runs after the plan check, so a plan
 * without code challenges still gets the upgrade message first.
 */
function requireCodeableSkills(req, res, next) {
  (async () => {
    const topics = Array.isArray(req.body?.topics) ? req.body.topics : [];
    const codeNames = topics
      .filter(t => t?.type === 'code' && typeof t.name === 'string' && t.name.trim())
      .map(t => t.name.trim());
    if (!codeNames.length) return next();

    const verdicts = await classifySkills(codeNames);
    const refused = codeNames.filter(n => verdicts[normaliseSkill(n)] !== true);
    if (!refused.length) return next();

    res.status(400).json({
      error: `${refused.map(n => `"${n}"`).join(', ')} ${refused.length === 1 ? 'is not a programming skill' : 'are not programming skills'}, `
        + 'so a code challenge does not fit. Make it multiple-choice instead.',
      code: 'SKILL_NOT_CODEABLE',
      skills: refused,
    });
  })().catch(next);
}

/**
 * Which of these skills can have a code challenge, so the form shows the
 * option only for those. { skills: string[] } -> { codeable: { [name]: bool } }
 * keyed by the names as sent.
 */
router.post('/skills/codeable', skillCheckLimiter, async (req, res) => {
  const names = (Array.isArray(req.body?.skills) ? req.body.skills : [])
    .filter(n => typeof n === 'string' && n.trim())
    .map(n => n.trim().slice(0, 60))
    .slice(0, MAX_SKILLS_PER_CHECK);
  if (!names.length) return res.json({ codeable: {} });

  try {
    const verdicts = await classifySkills(names);
    res.json({ codeable: Object.fromEntries(names.map(n => [n, verdicts[normaliseSkill(n)] === true])) });
  } catch (err) {
    console.error('[skills/codeable]', err);
    res.status(502).json({ error: 'Could not check those skills right now.' });
  }
});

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
export async function buildTopics(topics, position, defaults, { varyQuestions = false, provider } = {}) {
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
        provider,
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

/**
 * Validates the create-assessment form. Shared by the one-step create and by
 * the review flow's first step, so both refuse exactly the same input.
 *
 * Returns { input } or { refusal: { status, body } }.
 */
function parseAssessmentInput(body, account) {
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
    aiProvider,
    window: windowInput,
  } = body || {};
  const refuse = (status, error, extra = {}) => ({ refusal: { status, body: { error, ...extra } } });

  if (!position || !Array.isArray(topics) || topics.length === 0) {
    return refuse(400, 'position and topics are required');
  }
  for (const t of topics) {
    if (!t.name) return refuse(400, 'Each skill needs a name');
    if (t.type === 'code') continue;
    if (!t.timePerQuestion) return refuse(400, `Skill "${t.name}" needs a time per question`);
    if (!normalizeDifficulty(t.difficulty)) {
      return refuse(400, `Skill "${t.name}" needs at least one question (easy, medium or hard)`);
    }
  }

  let years = null;
  if (yearsOfExperience !== undefined && yearsOfExperience !== null && yearsOfExperience !== '') {
    years = Number(yearsOfExperience);
    if (!Number.isFinite(years) || years < 0 || years > MAX_YEARS) {
      return refuse(400, `yearsOfExperience must be between 0 and ${MAX_YEARS}`);
    }
    years = Math.round(years);
  }

  const jd = typeof jobDescription === 'string' ? jobDescription.trim().slice(0, JD_MAX_CHARS) : '';

  // A schedule is a paid feature, but sending no schedule is not - so this
  // refuses only an account that actually asked for one.
  let schedule = null;
  try {
    schedule = normalizeWindow(windowInput);
  } catch (err) {
    return refuse(err.status || 400, err.message);
  }
  if (schedule && !hasFeature(account, 'timed-window')) {
    // Built from the catalogue like every other gate, so the plans it names
    // stay right if timed-window ever moves between them.
    const { error, ...rest } = featureUpgradeError(account, 'timed-window');
    return refuse(403, `${error} Create the assessment without a window, or upgrade.`, rest);
  }

  return {
    input: {
      position,
      topics,
      years,
      bucket: bucketForYears(years),
      jd,
      schedule,
      instructions: (typeof instructions === 'string' && instructions.trim()) || null,
      passingScore:
        passingScore === undefined || passingScore === null || passingScore === ''
          ? null
          : Math.min(100, Math.max(0, Number(passingScore))),
      cameraEnabled: cameraEnabled !== false,
      varied: varyQuestions === true,
      expiresAt: expiresAt || null,
      aiProvider: typeof aiProvider === 'string' ? aiProvider : '',
    },
  };
}

/** The stored assessment document, from validated input and built topics. */
function assessmentFromInput(input, topicsWithQuestions, recruiterEmail, aiProvider) {
  return {
    id: uuidv4(),
    position: input.position,
    recruiterId: recruiterEmail,
    yearsOfExperience: input.years,
    experienceLevel: input.bucket || null,
    difficulty: null,
    instructions: input.instructions,
    passingScore: input.passingScore,
    cameraEnabled: input.cameraEnabled,
    topics: topicsWithQuestions,
    setCount: input.varied ? NUM_SETS : SINGLE_SET,
    // Everyone sits the same paper unless the recruiter deliberately asks
    // otherwise. With variation on, a candidate is handed one of the sets at
    // random; with it off only set 0 exists, which is what makes a single
    // answer key meaningful.
    varyQuestions: input.varied,
    // Which AI wrote the questions, for the AI disclosure document.
    aiProvider: aiProvider || null,
    window: input.schedule,
    sessions: [],
    createdAt: new Date().toISOString(),
    expiresAt: input.expiresAt,
  };
}

const hasMcq = (topics) => topics.some(t => t.type !== 'code');

function generationErrorResponse(res, err) {
  if (err instanceof LlmNotConfiguredError) {
    return res.status(503).json({ error: err.message, code: 'LLM_NOT_CONFIGURED' });
  }
  if (err.outOfCredit) {
    return res.status(402).json({
      error: `${err.message} Pick another AI model, or ask your administrator to top up this one.`,
      code: 'AI_OUT_OF_CREDIT',
    });
  }
  console.error('Question generation error:', err);
  return res.status(err.status && err.status < 500 ? err.status : 500).json({
    error: `Failed to generate questions: ${err.message}`,
  });
}

/** Which AI models this recruiter may pick, for the form's selector. */
router.get('/ai-providers', async (req, res) => {
  try {
    const { providers, defaultProvider: def } = await availableProviders();
    res.json({ providers, defaultProvider: def });
  } catch (err) {
    console.error('[ai-providers]', err);
    res.status(500).json({ error: 'Could not load the AI models.' });
  }
});

// Quota is checked and reserved before the route body runs. Generation makes
// several AI calls and takes tens of seconds, so counting afterwards would
// leave the whole window open for a second request to slip through.
//
// This is the one-step create, kept for API clients. The web form uses the
// draft → review → publish routes below.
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
  requireCodeableSkills,
  enforceAssessmentQuota,
  async (req, res) => {
  const parsed = parseAssessmentInput(req.body, req.account);
  if (parsed.refusal) return res.status(parsed.refusal.status).json(parsed.refusal.body);
  const { input } = parsed;

  try {
    const provider = hasMcq(input.topics) ? await resolveProvider(input.aiProvider) : null;
    const topicsWithQuestions = await buildTopics(input.topics, input.position, {
      experienceLevel: input.bucket,
      yearsOfExperience: input.years,
      jobDescription: input.jd || undefined,
    }, { varyQuestions: input.varied, provider });

    const assessment = assessmentFromInput(input, topicsWithQuestions, req.user.email, provider);
    await store.saveAssessment(assessment);
    res.status(201).json({ id: assessment.id, message: 'Assessment created successfully' });
  } catch (err) {
    generationErrorResponse(res, err);
  }
});

/* ── Draft → review → publish ─────────────────────────────────────────────
 *
 * The web form generates a draft first and shows every question before
 * anything is saved as an assessment. The recruiter can regenerate the whole
 * paper, one skill, or a single question - with the same AI or another - and
 * only publishing turns it into an assessment and spends a quota slot.
 *
 * Drafts live in Redis for a day and belong to the account that made them.
 */

const DRAFT_TTL_SECONDS = 24 * 3600;
const draftKey = (id) => `assessment-draft:${id}`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadDraft(id, email) {
  if (!UUID_RE.test(String(id || ''))) return null;
  const raw = await redis.get(draftKey(id));
  const draft = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!draft || draft.recruiterId !== email) return null;
  return draft;
}

async function saveDraft(draft) {
  draft.updatedAt = new Date().toISOString();
  await redis.set(draftKey(draft.id), JSON.stringify(draft), { ex: DRAFT_TTL_SECONDS });
}

const draftDefaults = (draft) => ({
  experienceLevel: draft.input.bucket,
  yearsOfExperience: draft.input.years,
  jobDescription: draft.input.jd || undefined,
});

/**
 * One skill's reviewable content.
 *
 * With one paper, exactly the questions candidates will see are generated -
 * no hidden extras. With variation on, the pool the sets are drawn from is
 * generated instead, and the recruiter reviews all of it, because any of
 * those questions can reach a candidate.
 */
async function buildDraftTopic(t, position, defaults, { varied, provider, avoid = [] }) {
  if (t.type === 'code') {
    const perSet = Math.max(1, Number(t.challengeCount) || 3);
    const bank = getChallengesForTopic(t.name) || [];
    const challenges = bank.length
      ? shuffle(bank).slice(0, Math.min(perSet, bank.length))
      : selectChallenges(t.name, perSet);
    return {
      name: t.name,
      type: 'code',
      timeLimit: t.timeLimit || 45 * 60,
      challengeCount: perSet,
      challenges,
    };
  }

  const difficulty = normalizeDifficulty(t.difficulty);
  const count = difficulty.easy + difficulty.medium + difficulty.hard;
  const target = varied ? Math.min(count * POOL_MULTIPLIER, POOL_CAP) : count;
  const factor = target / count;
  const genDifficulty = factor === 1 ? difficulty : {
    easy: Math.max(0, Math.round(difficulty.easy * factor)),
    medium: Math.max(0, Math.round(difficulty.medium * factor)),
    hard: Math.max(0, Math.round(difficulty.hard * factor)),
  };
  const focusArea =
    typeof t.focusArea === 'string' && t.focusArea.trim() ? t.focusArea.trim().slice(0, 500) : undefined;

  const { questions } = await generateQuestionSet(t.name, position, {
    experienceLevel: defaults.experienceLevel,
    yearsOfExperience: defaults.yearsOfExperience,
    focusArea,
    difficulty: genDifficulty,
    jobDescription: defaults.jobDescription,
    fromJobDescription: !!t.fromJobDescription,
    provider,
    avoid,
  });

  return {
    name: t.name,
    type: 'mcq',
    timePerQuestion: Number(t.timePerQuestion),
    focusArea: focusArea || null,
    difficulty,
    fromJobDescription: t.fromJobDescription || undefined,
    count,
    questions,
  };
}

/** What the review screen gets: answers included, internals (test cases) not. */
function draftView(draft) {
  return {
    id: draft.id,
    position: draft.input.position,
    varied: draft.input.varied,
    aiProvider: draft.aiProvider,
    aiProviderLabel: draft.aiProvider ? providerLabel(draft.aiProvider) : null,
    // The instructions already applied, newest last, so the review can show them.
    refinements: (draft.refinements || []).map(r => ({
      instruction: r.instruction,
      scope: r.scope,
      providerLabel: providerLabel(r.provider),
      at: r.at,
    })),
    expiresAt: new Date(new Date(draft.updatedAt || draft.createdAt).getTime() + DRAFT_TTL_SECONDS * 1000).toISOString(),
    topics: draft.topics.map((t, index) => (t.type === 'code'
      ? {
          index,
          name: t.name,
          type: 'code',
          timeLimit: t.timeLimit,
          challengeCount: t.challengeCount,
          // With variation on, each candidate gets a different random draw,
          // so there is no fixed list to show.
          challenges: draft.input.varied ? [] : (t.challenges || []).map(c => ({
            title: c.title,
            difficulty: c.difficulty || null,
            description: typeof c.description === 'string' ? c.description.slice(0, 600) : '',
          })),
        }
      : {
          index,
          name: t.name,
          type: 'mcq',
          timePerQuestion: t.timePerQuestion,
          count: t.count,
          difficulty: t.difficulty,
          focusArea: t.focusArea,
          questions: t.questions.map(q => ({
            id: q.id,
            question: q.question,
            options: q.options,
            correct: q.correct,
            explanation: q.explanation || '',
            difficulty: q.difficulty || null,
          })),
        })),
  };
}

/** The stored assessment topics, built from a reviewed draft. */
function topicsFromDraft(draft) {
  const varied = draft.input.varied;
  const sets = varied ? NUM_SETS : SINGLE_SET;
  return draft.topics.map((t) => {
    if (t.type === 'code') {
      return {
        name: t.name,
        type: 'code',
        timeLimit: t.timeLimit,
        challengeSets: varied
          ? buildChallengeSets(t.name, t.challengeCount, sets)
          : [t.challenges],
        setCount: sets,
      };
    }
    const questions = t.questions.map(({ id, ...q }) => q);
    return {
      name: t.name,
      type: 'mcq',
      timePerQuestion: t.timePerQuestion,
      focusArea: t.focusArea || null,
      difficulty: t.difficulty || null,
      fromJobDescription: t.fromJobDescription || undefined,
      // One paper keeps the order the recruiter reviewed.
      questionSets: varied
        ? buildQuestionSets(questions, t.count, sets)
        : [questions.slice(0, t.count).map((q, i) => ({ ...q, id: i + 1 }))],
      setCount: sets,
    };
  });
}

// Generating a draft spends AI, not quota - but there is no point letting an
// account that cannot publish spend a minute generating, so the same refusals
// as publishing are given up front, without reserving anything.
async function draftQuotaRefusal(user) {
  const ended = trialExpiredError(user);
  if (ended) {
    const { status, ...body } = ended;
    return { status, body };
  }
  const allowance = assessmentAllowance(user);
  if (!allowance.allowed) {
    return {
      status: 403,
      body: {
        error: `The free plan includes ${allowance.limit} assessments and you have used all of them. `
          + 'Upgrade to Growth or Scale to create more.',
        code: 'ASSESSMENT_QUOTA_EXCEEDED',
        usage: { used: allowance.used, limit: allowance.limit, remaining: 0 },
        upgradeUrl: '/pricing',
      },
    };
  }
  return null;
}

const regenLock = singleFlight('assessment-draft', {
  ttlSeconds: 150,
  message: 'Questions are already being regenerated on this account. Wait for that to finish.',
});

/** Step 1: generate a draft for review. Nothing is saved as an assessment yet. */
router.post(
  '/drafts',
  generateLimiter,
  singleFlight('assessment-create', {
    ttlSeconds: 180,
    message: 'An assessment is already being generated on this account. '
      + 'It takes up to a minute - wait for it to finish before starting another.',
  }),
  requireTopicFeatures,
  requireCodeableSkills,
  async (req, res) => {
    try {
      const account = req.account || await store.getUser(req.user.email);
      if (!account) return res.status(401).json({ error: 'This account no longer exists.' });

      const refusal = await draftQuotaRefusal(account);
      if (refusal) return res.status(refusal.status).json(refusal.body);

      const parsed = parseAssessmentInput(req.body, account);
      if (parsed.refusal) return res.status(parsed.refusal.status).json(parsed.refusal.body);
      const { input } = parsed;

      const provider = hasMcq(input.topics) ? await resolveProvider(input.aiProvider) : null;
      const draft = {
        id: uuidv4(),
        recruiterId: req.user.email,
        input,
        aiProvider: provider,
        createdAt: new Date().toISOString(),
      };
      const defaults = draftDefaults(draft);
      draft.topics = await Promise.all(
        input.topics.map(t => buildDraftTopic(t, input.position, defaults, { varied: input.varied, provider }))
      );
      // The raw form topics are no longer needed once built; keep the draft lean.
      draft.input = { ...input, topics: undefined };

      await saveDraft(draft);
      res.status(201).json({ draft: draftView(draft) });
    } catch (err) {
      generationErrorResponse(res, err);
    }
  }
);

router.get('/drafts/:draftId', async (req, res) => {
  try {
    const draft = await loadDraft(req.params.draftId, req.user.email);
    if (!draft) return res.status(404).json({ error: 'This draft has expired or does not exist. Generate the questions again.', code: 'DRAFT_NOT_FOUND' });
    res.json({ draft: draftView(draft) });
  } catch (err) {
    console.error('[draft]', err);
    res.status(500).json({ error: 'Could not load the draft.' });
  }
});

/**
 * Regenerate every multiple-choice skill, or one of them (body.topicIndex).
 * body.aiProvider switches the AI for this and later regenerations.
 */
router.post('/drafts/:draftId/regenerate', generateLimiter, regenLock, async (req, res) => {
  try {
    const draft = await loadDraft(req.params.draftId, req.user.email);
    if (!draft) return res.status(404).json({ error: 'This draft has expired. Generate the questions again.', code: 'DRAFT_NOT_FOUND' });

    const only = req.body?.topicIndex;
    if (only !== undefined && only !== null) {
      if (!Number.isInteger(only) || !draft.topics[only] || draft.topics[only].type === 'code') {
        return res.status(400).json({ error: 'That skill cannot be regenerated.' });
      }
    }

    const provider = await resolveProvider(req.body?.aiProvider || draft.aiProvider);
    const defaults = draftDefaults(draft);
    const position = draft.input.position;

    const rebuilt = await Promise.all(draft.topics.map((t, i) => {
      if (t.type === 'code') return t;
      if (only !== undefined && only !== null && i !== only) return t;
      return buildDraftTopic(
        { ...t, type: 'mcq' },
        position,
        defaults,
        // The old questions are passed as ones to avoid, so a regenerated
        // skill really is new rather than the same paper reshuffled.
        { varied: draft.input.varied, provider, avoid: t.questions.map(q => q.question) },
      );
    }));

    draft.topics = rebuilt;
    draft.aiProvider = provider;
    await saveDraft(draft);
    res.json({ draft: draftView(draft) });
  } catch (err) {
    generationErrorResponse(res, err);
  }
});

/** Replace one question with a fresh one of the same difficulty. */
router.post(
  '/drafts/:draftId/topics/:topicIndex/questions/:questionIndex/regenerate',
  questionRegenLimiter,
  regenLock,
  async (req, res) => {
    try {
      const draft = await loadDraft(req.params.draftId, req.user.email);
      if (!draft) return res.status(404).json({ error: 'This draft has expired. Generate the questions again.', code: 'DRAFT_NOT_FOUND' });

      const ti = Number(req.params.topicIndex);
      const qi = Number(req.params.questionIndex);
      const topic = draft.topics[ti];
      if (!topic || topic.type === 'code' || !Number.isInteger(qi) || !topic.questions[qi]) {
        return res.status(400).json({ error: 'That question does not exist.' });
      }

      const provider = await resolveProvider(req.body?.aiProvider || draft.aiProvider);
      const old = topic.questions[qi];
      const { question } = await regenerateOneQuestion(topic.name, draft.input.position, {
        ...draftDefaults(draft),
        focusArea: topic.focusArea || undefined,
        fromJobDescription: !!topic.fromJobDescription,
        difficulty: old.difficulty,
        // Every question on this skill, so the replacement is genuinely new.
        avoid: topic.questions.map(q => q.question),
        provider,
      });

      topic.questions[qi] = { ...question, id: old.id };
      await saveDraft(draft);
      res.json({
        topicIndex: ti,
        questionIndex: qi,
        question: draftView(draft).topics[ti].questions[qi],
      });
    } catch (err) {
      generationErrorResponse(res, err);
    }
  }
);

/**
 * The recruiter tells the AI, in their own words, what to change - "these are
 * too easy, make them tougher" - and the questions come back rewritten.
 *
 * Returns { instruction } or { refusal }.
 */
function readInstruction(body) {
  const instruction = typeof body?.instruction === 'string' ? body.instruction.trim() : '';
  if (instruction.length < 3) return { refusal: 'Tell the AI what to change, e.g. "Make these tougher".' };
  if (instruction.length > MAX_INSTRUCTION_CHARS) {
    return { refusal: `Keep the instruction under ${MAX_INSTRUCTION_CHARS} characters.` };
  }
  return { instruction };
}

function rememberRefinement(draft, entry) {
  draft.refinements = [...(draft.refinements || []), { ...entry, at: new Date().toISOString() }].slice(-10);
}

/** Apply an instruction to one skill (body.topicIndex) or every MCQ skill. */
router.post('/drafts/:draftId/refine', generateLimiter, regenLock, async (req, res) => {
  try {
    const { instruction, refusal } = readInstruction(req.body);
    if (refusal) return res.status(400).json({ error: refusal });

    const draft = await loadDraft(req.params.draftId, req.user.email);
    if (!draft) return res.status(404).json({ error: 'This draft has expired. Generate the questions again.', code: 'DRAFT_NOT_FOUND' });

    const only = req.body?.topicIndex;
    const scoped = only !== undefined && only !== null;
    if (scoped && (!Number.isInteger(only) || !draft.topics[only] || draft.topics[only].type === 'code')) {
      return res.status(400).json({ error: 'That skill cannot be changed by the AI.' });
    }

    const provider = await resolveProvider(req.body?.aiProvider || draft.aiProvider);
    let unchanged = 0;
    draft.topics = await Promise.all(draft.topics.map(async (t, i) => {
      if (t.type === 'code' || (scoped && i !== only)) return t;
      const result = await refineQuestions(t.name, draft.input.position, t.questions, instruction, {
        ...draftDefaults(draft),
        provider,
      });
      unchanged += result.unchanged;
      return { ...t, questions: result.questions };
    }));

    rememberRefinement(draft, { instruction, scope: scoped ? draft.topics[only].name : 'all', provider });
    await saveDraft(draft);
    res.json({ draft: draftView(draft), unchanged });
  } catch (err) {
    generationErrorResponse(res, err);
  }
});

/** Apply an instruction to a single question. */
router.post(
  '/drafts/:draftId/topics/:topicIndex/questions/:questionIndex/refine',
  questionRegenLimiter,
  regenLock,
  async (req, res) => {
    try {
      const { instruction, refusal } = readInstruction(req.body);
      if (refusal) return res.status(400).json({ error: refusal });

      const draft = await loadDraft(req.params.draftId, req.user.email);
      if (!draft) return res.status(404).json({ error: 'This draft has expired. Generate the questions again.', code: 'DRAFT_NOT_FOUND' });

      const ti = Number(req.params.topicIndex);
      const qi = Number(req.params.questionIndex);
      const topic = draft.topics[ti];
      if (!topic || topic.type === 'code' || !Number.isInteger(qi) || !topic.questions[qi]) {
        return res.status(400).json({ error: 'That question does not exist.' });
      }

      const provider = await resolveProvider(req.body?.aiProvider || draft.aiProvider);
      const result = await refineQuestions(topic.name, draft.input.position, [topic.questions[qi]], instruction, {
        ...draftDefaults(draft),
        provider,
      });
      if (result.unchanged) {
        return res.status(502).json({ error: 'The AI did not return a usable question. Try rephrasing the instruction.' });
      }

      topic.questions[qi] = result.questions[0];
      rememberRefinement(draft, { instruction, scope: `${topic.name} · Q${qi + 1}`, provider });
      await saveDraft(draft);
      res.json({
        topicIndex: ti,
        questionIndex: qi,
        question: draftView(draft).topics[ti].questions[qi],
      });
    } catch (err) {
      generationErrorResponse(res, err);
    }
  }
);

/**
 * Step 2: publish the reviewed draft as an assessment. This is where the
 * quota slot is reserved, exactly as the one-step create does.
 */
router.post(
  '/drafts/:draftId/publish',
  singleFlight('assessment-create', {
    ttlSeconds: 60,
    message: 'This assessment is already being saved.',
  }),
  async (req, res, next) => {
    try {
      const draft = await loadDraft(req.params.draftId, req.user.email);
      if (!draft) return res.status(404).json({ error: 'This draft has expired. Generate the questions again.', code: 'DRAFT_NOT_FOUND' });
      req.draft = draft;
      // The plan gates read the topic types from the body; the plan may have
      // changed since the draft was made, so they run again here.
      req.body = { topics: draft.topics.map(t => ({ name: t.name, type: t.type })) };
      next();
    } catch (err) {
      next(err);
    }
  },
  requireTopicFeatures,
  requireCodeableSkills,
  enforceAssessmentQuota,
  async (req, res) => {
    try {
      const draft = req.draft;
      if (draft.input.schedule && !hasFeature(req.account, 'timed-window')) {
        const refusal = featureUpgradeError(req.account, 'timed-window');
        return res.status(403).json({ ...refusal, error: `${refusal.error} Remove the window, or upgrade.` });
      }

      const assessment = assessmentFromInput(draft.input, topicsFromDraft(draft), req.user.email, draft.aiProvider);
      await store.saveAssessment(assessment);
      await redis.del(draftKey(draft.id)).catch(() => {});
      res.status(201).json({ id: assessment.id, message: 'Assessment created successfully' });
    } catch (err) {
      console.error('[draft publish]', err);
      res.status(500).json({ error: `Could not save the assessment: ${err.message}` });
    }
  }
);

router.delete('/drafts/:draftId', async (req, res) => {
  try {
    const draft = await loadDraft(req.params.draftId, req.user.email);
    if (draft) await redis.del(draftKey(draft.id));
    res.json({ ok: true });
  } catch (err) {
    console.error('[draft delete]', err);
    res.status(500).json({ error: 'Could not discard the draft.' });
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

router.post('/:id/topics', requireCodeableSkills, async (req, res) => {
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
      // Same AI as the rest of the paper unless the caller asks for another.
      provider: hasMcq(topics) ? await resolveProvider(req.body.aiProvider || assessment.aiProvider) : null,
    });

    assessment.topics.push(...newTopics);
    await store.saveAssessment(assessment);
    res.json({ message: 'Topics added successfully', topicCount: assessment.topics.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add topics' });
  }
});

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

    // One email, so it goes now. Only the bulk paths are queued - a single
    // invitation that made the recruiter wait for a worker would be slower
    // than it is today for no reason.
    const emailResult = await sendEmail({
      to: invite.candidateEmail,
      ...buildInviteEmail(assessment, invite, req.user.name),
    });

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

    // Queued rather than sent here.
    //
    // Five hundred invitations at the provider's two-a-second limit is four
    // minutes of an HTTP request, which no browser holds open - the recruiter
    // used to watch a spinner until something timed out, with no way to learn
    // how far it had got. The allowance is reserved above, before anything is
    // queued, so the limit still holds whatever the send does afterwards.
    const job = await enqueue(INVITE_JOB, {
      assessmentId: assessment.id,
      recruiterName: req.user.name,
      recruiterEmail: req.user.email,
      period,
      rows: valid.map(r => ({ name: r.name, email: r.email })),
    }, {
      ownerEmail: req.user.email,
      label: `${valid.length} invitations for ${assessment.position}`,
    });

    res.status(202).json({
      jobId: job.id,
      queued: valid.length,
      summary: `${valid.length} invitation${valid.length === 1 ? '' : 's'} queued`
        + (rejected.length ? `, ${rejected.length} rejected` : '')
        + (duplicates.length ? `, ${duplicates.length} already invited` : ''),
      rejected,
      duplicates,
      usage: { used: reservation.used, limit: reservation.limit, period },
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

    // Queued for the same reason, plus one of its own: every report is a PDF
    // rendered before it can be sent, so five hundred of them is minutes of
    // CPU as well as minutes of waiting on the provider.
    const job = await enqueue(REPORT_JOB, {
      assessmentId: assessment.id,
      sessionIds: chosen.map(s => s.id),
      recruiterEmail: req.user.email,
      recruiterName: req.user.name,
    }, {
      ownerEmail: req.user.email,
      label: `${chosen.length} reports for ${assessment.position}`,
    });

    res.status(202).json({
      jobId: job.id,
      queued: chosen.length,
      summary: `${chosen.length} report${chosen.length === 1 ? '' : 's'} queued`,
    });
  } catch (err) {
    console.error('[reports] bulk send:', err);
    res.status(500).json({ error: 'Failed to send those reports' });
  }
});

/**
 * How a queued send is getting on.
 *
 * Polled by the panel that started it. Scoped to the account that owns the
 * job, so one recruiter cannot read another's recipient list - which is a
 * list of candidate email addresses.
 */
router.get('/:id/jobs/:jobId', async (req, res) => {
  try {
    const job = await getJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'That job has expired or never existed.' });
    if (job.ownerEmail && job.ownerEmail !== req.user.email) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    res.json({
      id: job.id,
      type: job.type,
      status: job.status,
      label: job.label,
      progress: job.progress,
      result: job.result,
      error: job.error,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
    });
  } catch (err) {
    console.error('[jobs] status read failed:', err);
    res.status(500).json({ error: 'Could not read that job' });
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
