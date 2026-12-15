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
import { jdDraftLimiter, generateLimiter, questionRegenLimiter } from '../middleware/rateLimit.js';
import { trialExpiredError } from '../domain/billing/trial.js';
import { draftFromJobDescription } from '../domain/assessment/jdAutofill.js';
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
import {
  TOPIC_TYPES, CASE_LIMITS, WRITTEN_LIMITS, POINTS_PER_ANSWER, readWeights, scoreSummary,
} from '../domain/assessment/competency.js';
import {
  generateCaseStudies, generateWrittenQuestions, refineCaseStudies, refineWrittenQuestions,
} from '../services/competencyGenerator.js';
import { gradeInBackground, healPendingGrades, retotal } from '../services/answerGrading.js';
import { regradeLimiter } from '../middleware/rateLimit.js';
import { smartLink } from '../config/appLinks.js';
import { pageOf, wantsPage, textFilter } from '../shared/paging.js';

const FRONTEND_URL = primaryFrontendUrl;

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  try {
    let mine = await store.getAssessmentsByRecruiter(req.user.email);
    // The dashboard asks for a page (?page=, ?pageSize=, ?q= on the title);
    // a dropdown that needs every assessment asks without, as before.
    const paged = wantsPage(req.query);
    let page = null;
    if (paged) {
      const keep = textFilter(req.query.q);
      page = pageOf(mine.filter(a => keep(a.position)), req.query);
      mine = page.items;
    }
    const rows = mine.map(a => ({
      id: a.id,
      position: a.position,
      yearsOfExperience: a.yearsOfExperience ?? null,
      experienceLevel: a.experienceLevel || null,
      focusArea: a.focusArea || null,
      passingScore: a.passingScore ?? null,
      topics: a.topics.map(t => ({ name: t.name, timePerQuestion: t.timePerQuestion })),
      createdAt: a.createdAt,
      round: a.round || null,
      sessionCount: a.sessionCount ?? (a.sessions || []).length,
      completedCount: a.completedCount ?? (a.sessions || []).filter(s => s.status === 'completed').length,
    }));
    res.json(paged ? { ...page, items: rows } : rows);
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

const clampInt = (v, min, max, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const cleanFocus = (f) => (typeof f === 'string' && f.trim() ? f.trim().slice(0, 500) : undefined);
// The link's expiry as an instant. Something that does not parse is no expiry,
// rather than a string the candidate routes cannot compare against.
const expiryFrom = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
// A weight is only stored when the assessment is weighted.
const weightOf = (t) => (Number.isInteger(t?.weight) ? { weight: t.weight } : {});

/** Case-study settings, with the form's defaults and bounds. */
function caseSettings(t) {
  return {
    count: clampInt(t.caseCount ?? t.count, CASE_LIMITS.minCount, CASE_LIMITS.maxCount, CASE_LIMITS.defaultCount),
    timeLimit: clampInt(t.timeLimit, 5 * 60, 2 * 60 * 60, CASE_LIMITS.defaultTime),
  };
}

/** Written-answer settings, with the form's defaults and bounds. */
function writtenSettings(t) {
  return {
    count: clampInt(t.questionCount ?? t.count, WRITTEN_LIMITS.minCount, WRITTEN_LIMITS.maxCount, WRITTEN_LIMITS.defaultCount),
    timePerQuestion: clampInt(t.timePerQuestion, 60, 30 * 60, WRITTEN_LIMITS.defaultTime),
  };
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
          ...weightOf(t),
          timeLimit: t.timeLimit || 45 * 60,
          challengeSets: buildChallengeSets(t.name, perSet, sets),
          setCount: sets,
        };
      }
      if (t.type === 'case') {
        const { count, timeLimit } = caseSettings(t);
        const focusArea = cleanFocus(t.focusArea);
        const cases = await generateCaseStudies(t.name, position, { ...defaults, focusArea, count, provider });
        // One set: a case study is long enough that a second copy would not
        // stop answers being shared, and everyone is marked on the same case.
        return { name: t.name, type: 'case', ...weightOf(t), focusArea: focusArea || null, timeLimit, caseSets: [cases], setCount: sets };
      }
      if (t.type === 'written') {
        const { count, timePerQuestion } = writtenSettings(t);
        const focusArea = cleanFocus(t.focusArea);
        const pool = await generateWrittenQuestions(t.name, position, {
          ...defaults, focusArea, count: sets > 1 ? Math.min(count * 2, 20) : count, provider,
        });
        return {
          name: t.name,
          type: 'written',
          ...weightOf(t),
          focusArea: focusArea || null,
          timePerQuestion,
          questionSets: buildQuestionSets(pool, count, sets),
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
        ...weightOf(t),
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
    if (t.type !== undefined && !TOPIC_TYPES.includes(t.type)) {
      return refuse(400, `Skill "${t.name}" has an unknown test type`);
    }
    if (t.type === 'code' || t.type === 'case' || t.type === 'written') continue;
    if (!t.timePerQuestion) return refuse(400, `Skill "${t.name}" needs a time per question`);
    if (!normalizeDifficulty(t.difficulty)) {
      return refuse(400, `Skill "${t.name}" needs at least one question (easy, medium or hard)`);
    }
  }

  // Weightage: each skill's share of the final score, adding up to 100.
  const { weights, error: weightError } = readWeights(topics);
  if (weightError) return refuse(400, weightError);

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
      topics: topics.map((t, i) => ({ ...t, type: t.type || 'mcq', weight: weights ? weights[i] : undefined })),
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
      expiresAt: expiryFrom(expiresAt),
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
    // Kept so questions generated again after an edit are steered the same way.
    jobDescription: input.jd || null,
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
      ...weightOf(t),
      timeLimit: t.timeLimit || 45 * 60,
      challengeCount: perSet,
      challenges,
    };
  }

  if (t.type === 'case') {
    const { count, timeLimit } = caseSettings(t);
    const focusArea = cleanFocus(t.focusArea);
    const cases = await generateCaseStudies(t.name, position, { ...defaults, focusArea, count, provider, avoid });
    return { name: t.name, type: 'case', ...weightOf(t), focusArea: focusArea || null, timeLimit, count, cases };
  }

  if (t.type === 'written') {
    const { count, timePerQuestion } = writtenSettings(t);
    const focusArea = cleanFocus(t.focusArea);
    const questions = await generateWrittenQuestions(t.name, position, {
      ...defaults, focusArea, count: varied ? Math.min(count * 2, 20) : count, provider, avoid,
    });
    return { name: t.name, type: 'written', ...weightOf(t), focusArea: focusArea || null, timePerQuestion, count, questions };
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
    ...weightOf(t),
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
    editOf: draft.editOf || null,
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
    topics: draft.topics.map((t, index) => (t.type === 'case' || t.type === 'written'
      ? {
          index,
          name: t.name,
          type: t.type,
          weight: t.weight ?? null,
          focusArea: t.focusArea,
          count: t.count,
          timeLimit: t.timeLimit || null,
          timePerQuestion: t.timePerQuestion || null,
          // Recruiter-only: the marking notes are shown so they can be checked.
          cases: t.type === 'case' ? t.cases : undefined,
          questions: t.type === 'written' ? t.questions : undefined,
        }
      : t.type === 'code'
      ? {
          index,
          name: t.name,
          type: 'code',
          weight: t.weight ?? null,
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
          weight: t.weight ?? null,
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
    if (t.type === 'case') {
      return {
        name: t.name,
        type: 'case',
        ...weightOf(t),
        focusArea: t.focusArea || null,
        timeLimit: t.timeLimit,
        caseSets: [t.cases.map((c, i) => ({ ...c, id: i + 1 }))],
        setCount: sets,
      };
    }
    if (t.type === 'written') {
      const questions = t.questions.map(({ id, ...q }) => q);
      return {
        name: t.name,
        type: 'written',
        ...weightOf(t),
        focusArea: t.focusArea || null,
        timePerQuestion: t.timePerQuestion,
        questionSets: varied
          ? buildQuestionSets(questions, t.count, sets)
          : [questions.slice(0, t.count).map((q, i) => ({ ...q, id: i + 1 }))],
        setCount: sets,
      };
    }
    if (t.type === 'code') {
      return {
        name: t.name,
        type: 'code',
        ...weightOf(t),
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
      ...weightOf(t),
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
      // The old content is passed as something to avoid, so a regenerated
      // skill really is new rather than the same paper reshuffled.
      const avoid = t.type === 'case'
        ? (t.cases || []).map(c => c.title)
        : (t.questions || []).map(q => q.question);
      return buildDraftTopic(
        { ...t, type: t.type || 'mcq' },
        position,
        defaults,
        { varied: draft.input.varied, provider, avoid },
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
      if (!topic || (topic.type || 'mcq') !== 'mcq' || !Number.isInteger(qi) || !topic.questions[qi]) {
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

// Every skill the AI wrote can be changed with an instruction. Coding
// challenges come from the curated bank with tested cases, so they cannot.
const REFINABLE_TYPES = new Set(['mcq', 'case', 'written']);
const topicType = (t) => t?.type || 'mcq';

/** Rewrites one case-study or essay skill to apply the recruiter's instruction. */
async function refineOpenTopic(t, draft, instruction, provider) {
  const isCase = t.type === 'case';
  const items = (isCase ? t.cases : t.questions) || [];
  if (!items.length) return { topic: t, unchanged: 0 };
  const opts = { ...draftDefaults(draft), focusArea: t.focusArea || undefined, provider };
  const result = isCase
    ? await refineCaseStudies(t.name, draft.input.position, items, instruction, opts)
    : await refineWrittenQuestions(t.name, draft.input.position, items, instruction, opts);
  return { topic: { ...t, [isCase ? 'cases' : 'questions']: result.items }, unchanged: result.unchanged };
}

/** Apply an instruction to one skill (body.topicIndex) or every AI-written skill. */
router.post('/drafts/:draftId/refine', generateLimiter, regenLock, async (req, res) => {
  try {
    const { instruction, refusal } = readInstruction(req.body);
    if (refusal) return res.status(400).json({ error: refusal });

    const draft = await loadDraft(req.params.draftId, req.user.email);
    if (!draft) return res.status(404).json({ error: 'This draft has expired. Generate the questions again.', code: 'DRAFT_NOT_FOUND' });

    const only = req.body?.topicIndex;
    const scoped = only !== undefined && only !== null;
    if (scoped && (!Number.isInteger(only) || !draft.topics[only] || !REFINABLE_TYPES.has(topicType(draft.topics[only])))) {
      return res.status(400).json({ error: 'That skill cannot be changed by the AI.' });
    }

    const provider = await resolveProvider(req.body?.aiProvider || draft.aiProvider);
    let unchanged = 0;
    draft.topics = await Promise.all(draft.topics.map(async (t, i) => {
      if (!REFINABLE_TYPES.has(topicType(t)) || (scoped && i !== only)) return t;
      if (t.type === 'case' || t.type === 'written') {
        const open = await refineOpenTopic(t, draft, instruction, provider);
        unchanged += open.unchanged;
        return open.topic;
      }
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
      if (!topic || (topic.type || 'mcq') !== 'mcq' || !Number.isInteger(qi) || !topic.questions[qi]) {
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

/* ── Manual edits ──────────────────────────────────────────────────────────
 *
 * The recruiter rewrites a question, its options, an essay prompt or a case
 * study in their own words before publishing. No AI is involved. What is
 * checked is only what the candidate side and the marker rely on: a question
 * to show, the same number of distinct options with one correct, something
 * for the AI marker to mark an essay against, and tasks for a case.
 */
const clipText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const clipList = (v, maxItems, maxLen) => (Array.isArray(v) ? v : [])
  .map(x => clipText(x, maxLen))
  .filter(Boolean)
  .slice(0, maxItems);

function editedItem(type, old, body) {
  if (type === 'mcq') {
    const question = clipText(body.question, 2000);
    if (question.length < 5) return { error: 'Write the question.' };
    const count = (old.options || []).length;
    const options = Array.isArray(body.options) ? body.options.map(o => clipText(o, 500)) : [];
    if (options.length !== count) return { error: `Give all ${count} options.` };
    if (options.some(o => !o)) return { error: 'An option is empty. Fill in every option.' };
    if (new Set(options.map(o => o.toLowerCase())).size !== options.length) {
      return { error: 'Two options are the same. Make each one different.' };
    }
    const correct = Number(body.correct);
    if (!Number.isInteger(correct) || correct < 0 || correct >= count) return { error: 'Pick the correct option.' };
    return { item: { ...old, question, options, correct, explanation: clipText(body.explanation, 2000) } };
  }
  if (type === 'written') {
    const question = clipText(body.question, 1500);
    if (question.length < 15) return { error: 'The question needs at least 15 characters.' };
    const idealAnswer = clipText(body.idealAnswer, 2500);
    const keyPoints = clipList(body.keyPoints, 6, 400);
    if (!idealAnswer && !keyPoints.length) {
      return { error: 'Add a strong answer or a few key points, so the AI knows how to mark it.' };
    }
    return { item: { ...old, question, idealAnswer, keyPoints } };
  }
  if (type === 'case') {
    const title = clipText(body.title, 160);
    const scenario = clipText(body.scenario, 5000);
    const tasks = clipList(body.tasks, 5, 600);
    if (!title) return { error: 'Give the case study a title.' };
    if (scenario.length < 40) return { error: 'The scenario needs a little more detail (at least 40 characters).' };
    if (!tasks.length) return { error: 'Add at least one task for the candidate.' };
    return { item: { ...old, title, scenario, tasks, idealApproach: clipText(body.idealApproach, 3000) } };
  }
  return { error: 'Coding challenges cannot be edited here.' };
}

/** Saves the recruiter's own wording for one question or case in the draft. */
router.put('/drafts/:draftId/topics/:topicIndex/items/:itemIndex', regenLock, async (req, res) => {
  try {
    const draft = await loadDraft(req.params.draftId, req.user.email);
    if (!draft) return res.status(404).json({ error: 'This draft has expired. Generate the questions again.', code: 'DRAFT_NOT_FOUND' });

    const ti = Number(req.params.topicIndex);
    const ii = Number(req.params.itemIndex);
    const topic = Number.isInteger(ti) ? draft.topics[ti] : null;
    const type = topicType(topic);
    const list = type === 'case' ? topic?.cases : topic?.questions;
    if (!topic || type === 'code' || !Number.isInteger(ii) || !Array.isArray(list) || !list[ii]) {
      return res.status(400).json({ error: 'That question does not exist.' });
    }

    const { item, error } = editedItem(type, list[ii], req.body || {});
    if (error) return res.status(400).json({ error });

    list[ii] = item;
    await saveDraft(draft);
    const view = draftView(draft).topics[ti];
    res.json({ topicIndex: ti, itemIndex: ii, item: (type === 'case' ? view.cases : view.questions)[ii] });
  } catch (err) {
    console.error('[draft edit]', err);
    res.status(500).json({ error: 'Could not save that change. Try again.' });
  }
});

/* ── Rounds ────────────────────────────────────────────────────────────── */

const normEmail = (value) => String(value || '').trim().toLowerCase();

/**
 * The round a follow-up assessment is, from the one it follows. Null when
 * there is no previous round or it is not this recruiter's.
 */
async function roundLinkFrom(previousId, recruiterEmail) {
  if (typeof previousId !== 'string' || !previousId) return null;
  const previous = await store.getAssessmentDoc(previousId);
  if (!previous || previous.recruiterId !== recruiterEmail) return null;
  return { number: (previous.round?.number || 1) + 1, previousAssessmentId: previous.id };
}

/** Records on the earlier round that `nextId` follows it. */
async function linkNextRound(previousId, nextId) {
  await store.updateAssessment(previousId, (a) => {
    const list = Array.isArray(a.nextRounds) ? a.nextRounds : [];
    if (!list.includes(nextId)) a.nextRounds = [...list, nextId];
  }, { sessions: false, invites: false });
}

/** The rounds either side of an assessment, named, for its pages. */
async function roundLinks(assessment, recruiterEmail) {
  const prevId = assessment.round?.previousAssessmentId || null;
  const ids = [prevId, ...(assessment.nextRounds || [])].filter(Boolean);
  const docs = await Promise.all(ids.map(id => store.getAssessmentDoc(id).catch(() => null)));
  const byId = new Map(docs.filter(d => d && d.recruiterId === recruiterEmail).map(d => [d.id, d]));
  return {
    round: assessment.round
      ? {
          number: assessment.round.number,
          previousAssessmentId: byId.has(prevId) ? prevId : null,
          previousPosition: byId.get(prevId)?.position || null,
        }
      : null,
    nextRounds: (assessment.nextRounds || [])
      .filter(id => byId.has(id))
      .map(id => ({ id, position: byId.get(id).position, number: byId.get(id).round?.number || null })),
  };
}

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
      if (draft.editOf) {
        return res.status(400).json({ error: 'These are changes to an existing assessment. Save them from the review.', code: 'EDIT_DRAFT' });
      }
      req.draft = draft;
      req.previousRoundId = req.body?.previousRoundId || null;
      // The plan gates read the topic types from the body; the plan may have
      // changed since the draft was made, so they run again here.
      req.body = { topics: draft.topics.map(t => ({ name: t.name, type: t.type })) };
      next();
    } catch (err) {
      next(err);
    }
  },
  requireTopicFeatures,
  enforceAssessmentQuota,
  async (req, res) => {
    try {
      const draft = req.draft;
      if (draft.input.schedule && !hasFeature(req.account, 'timed-window')) {
        const refusal = featureUpgradeError(req.account, 'timed-window');
        return res.status(403).json({ ...refusal, error: `${refusal.error} Remove the window, or upgrade.` });
      }

      const assessment = assessmentFromInput(draft.input, topicsFromDraft(draft), req.user.email, draft.aiProvider);
      // A next round created from the pipeline knows which round it is from
      // the moment it exists, before any invitation names it.
      const round = await roundLinkFrom(req.previousRoundId, req.user.email);
      if (round) assessment.round = round;
      await store.saveAssessment(assessment);
      if (round) await linkNextRound(round.previousAssessmentId, assessment.id);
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

/* ── Editing an assessment that already exists ────────────────────────────
 *
 * Everything the create form sets can be changed afterwards, in two ways:
 *
 *  - Settings that do not change what is asked - title, expiry, window,
 *    passing score, instructions, camera, weightage and time limits - are
 *    saved straight away with PATCH /:id.
 *  - Anything that changes the questions - skills added or removed, focus
 *    area, number of questions, difficulty, experience, another AI - goes
 *    through the same review as creating. POST /:id/edit-draft builds a draft
 *    in which unchanged skills keep their questions and only changed ones are
 *    generated again; POST /drafts/:draftId/apply saves it over the original.
 *
 * Once any candidate has started, the questions and time limits are locked:
 * changing them would mark people on different papers. The other settings
 * stay editable.
 */

const startedCount = (a) => (a?.sessions || []).length;
const lockedPaperError = (n) => ({
  error: `${n} candidate${n === 1 ? ' has' : 's have'} already started this assessment, so its questions and time `
    + 'limits are locked - changing them now would mark people on different papers. The title, weightage, '
    + 'passing score, instructions, expiry and camera can still be changed.',
  code: 'PAPER_LOCKED',
  started: n,
});

/** How many questions (or cases, or challenges) one candidate gets from a stored skill. */
function perSetCount(t) {
  const sets = t.caseSets || t.questionSets || t.challengeSets;
  if (Array.isArray(sets)) return (sets[0] || []).length;
  return (t.questions || t.challenges || []).length;
}

/** Every distinct item across a skill's sets - the pool a varied paper was drawn from. */
function distinctItems(sets) {
  const seen = new Set();
  const out = [];
  for (const set of sets || []) {
    for (const item of set || []) {
      const key = item.question || item.title || JSON.stringify(item);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    }
  }
  return out;
}

/** A stored skill in the shape a draft holds, its questions as they are. Weight and timing come from the form. */
function draftTopicFromStored(t, varied) {
  const type = topicType(t);
  if (type === 'code') {
    const challenges = (Array.isArray(t.challengeSets) ? t.challengeSets[0] : t.challenges) || [];
    return { name: t.name, type: 'code', challengeCount: challenges.length || 1, challenges };
  }
  if (type === 'case') {
    const cases = (t.caseSets?.[0] || []).map((c, i) => ({ ...c, id: i + 1 }));
    return { name: t.name, type: 'case', focusArea: t.focusArea || null, count: cases.length, cases };
  }
  const sets = Array.isArray(t.questionSets) ? t.questionSets : [t.questions || []];
  const questions = (varied ? distinctItems(sets) : sets[0] || []).map((q, i) => ({ ...q, id: i + 1 }));
  const base = { name: t.name, type, focusArea: t.focusArea || null, count: perSetCount(t), questions };
  if (type === 'written') return base;
  return { ...base, difficulty: t.difficulty || null, fromJobDescription: t.fromJobDescription || undefined };
}

/** A skill's time settings from the form, as they are stored. */
function timingFrom(t) {
  if (t.type === 'code') return { timeLimit: clampInt(t.timeLimit, 5 * 60, 3 * 60 * 60, 45 * 60) };
  if (t.type === 'case') return { timeLimit: caseSettings(t).timeLimit };
  if (t.type === 'written') return { timePerQuestion: writtenSettings(t).timePerQuestion };
  return { timePerQuestion: clampInt(t.timePerQuestion, 10, 30 * 60, 60) };
}

/**
 * Whether a skill from the form can keep the questions it has: same type,
 * name, focus and number of questions. Time and weightage do not change what
 * is asked, so they do not count.
 */
function keepsQuestions(input, stored) {
  if (!stored) return false;
  const type = topicType(stored);
  if ((input.type || 'mcq') !== type) return false;
  if (String(input.name || '').trim().toLowerCase() !== String(stored.name || '').trim().toLowerCase()) return false;
  if (type !== 'code' && (cleanFocus(input.focusArea) || '') !== (stored.focusArea || '')) return false;
  const have = perSetCount(stored);
  if (type === 'code') return Math.max(1, Number(input.challengeCount) || 3) === have;
  if (type === 'case') return caseSettings(input).count === have;
  if (type === 'written') return writtenSettings(input).count === have;
  const d = normalizeDifficulty(input.difficulty);
  if (!d) return false;
  const s = stored.difficulty;
  return s ? d.easy === s.easy && d.medium === s.medium && d.hard === s.hard : d.easy + d.medium + d.hard === have;
}

/**
 * Opens an existing assessment's questions for review, with the form's
 * changes applied. Skills whose questions are unaffected keep them; the rest
 * are generated again. Nothing is saved until /drafts/:draftId/apply.
 */
router.post(
  '/:id/edit-draft',
  generateLimiter,
  singleFlight('assessment-create', {
    ttlSeconds: 180,
    message: 'Questions are already being generated on this account. Wait for that to finish.',
  }),
  requireTopicFeatures,
  async (req, res) => {
    try {
      const assessment = await store.getAssessment(req.params.id);
      if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
      if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });
      const started = startedCount(assessment);
      if (started) return res.status(409).json(lockedPaperError(started));

      const account = req.account || await store.getUser(req.user.email);
      if (!account) return res.status(401).json({ error: 'This account no longer exists.' });
      const ended = trialExpiredError(account);
      if (ended) {
        const { status, ...body } = ended;
        return res.status(status).json(body);
      }

      // No window in the request means "leave it as it is": an account whose
      // plan has since lost the window must not clear one by editing a skill.
      const keepWindow = req.body?.window === undefined;
      const parsed = parseAssessmentInput(req.body, account);
      if (parsed.refusal) return res.status(parsed.refusal.status).json(parsed.refusal.body);
      const { input } = parsed;
      if (keepWindow) input.schedule = assessment.window || null;
      if (!input.jd && assessment.jobDescription) input.jd = assessment.jobDescription;

      // Another seniority, or a switch between one paper and many, changes
      // every skill's questions. Otherwise each skill is judged on its own.
      const varied = assessment.varyQuestions === true;
      // "Write every question again" asks for the lot, with the chosen AI.
      const regenerateAll = req.body?.regenerateAll === true;
      const sameAudience = !regenerateAll
        && input.years === (assessment.yearsOfExperience ?? null) && input.varied === varied;
      const kept = input.topics.map((t) => {
        const from = Number.isInteger(t.from) ? assessment.topics[t.from] : null;
        return sameAudience && keepsQuestions(t, from) ? from : null;
      });
      const generating = input.topics.some((t, i) => !kept[i] && t.type !== 'code');

      // The review's "regenerate" uses this AI too, so it is resolved even
      // when every skill is kept; only a needed one is allowed to fail.
      const wanted = input.aiProvider || assessment.aiProvider;
      let provider = null;
      if (hasMcq(input.topics)) {
        provider = generating
          ? await resolveProvider(wanted)
          : await resolveProvider(wanted).catch(() => assessment.aiProvider || null);
      }

      const draft = {
        id: uuidv4(),
        recruiterId: req.user.email,
        editOf: assessment.id,
        input,
        aiProvider: provider,
        createdAt: new Date().toISOString(),
      };
      const defaults = draftDefaults(draft);
      draft.topics = await Promise.all(input.topics.map((t, i) => (kept[i]
        ? { ...draftTopicFromStored(kept[i], varied), ...weightOf(t), ...timingFrom(t) }
        : buildDraftTopic(t, input.position, defaults, { varied: input.varied, provider }))));
      draft.input = { ...input, topics: undefined };

      await saveDraft(draft);
      res.status(201).json({
        draft: draftView(draft),
        kept: kept.filter(Boolean).length,
        generated: kept.filter(k => !k).length,
      });
    } catch (err) {
      generationErrorResponse(res, err);
    }
  }
);

/** Saves a reviewed edit draft over the assessment it was made from. */
router.post(
  '/drafts/:draftId/apply',
  singleFlight('assessment-create', {
    ttlSeconds: 60,
    message: 'These changes are already being saved.',
  }),
  async (req, res, next) => {
    try {
      const draft = await loadDraft(req.params.draftId, req.user.email);
      if (!draft) {
        return res.status(404).json({ error: 'This draft has expired. Open the edit form and try again.', code: 'DRAFT_NOT_FOUND' });
      }
      if (!draft.editOf) return res.status(400).json({ error: 'This draft is a new assessment. Publish it instead.' });
      req.draft = draft;
      // The plan gates read the topic types from the body, as on publish.
      req.body = { topics: draft.topics.map(t => ({ name: t.name, type: t.type })) };
      next();
    } catch (err) {
      next(err);
    }
  },
  requireTopicFeatures,
  async (req, res) => {
    try {
      const { draft } = req;
      const { input } = draft;
      const current = await store.getAssessment(draft.editOf);
      if (!current || current.recruiterId !== req.user.email) return res.status(404).json({ error: 'Assessment not found' });

      const windowChanged = JSON.stringify(input.schedule || null) !== JSON.stringify(current.window || null);
      if (windowChanged && input.schedule) {
        const account = req.account || await store.getUser(req.user.email);
        if (!hasFeature(account, 'timed-window')) {
          const refusal = featureUpgradeError(account, 'timed-window');
          return res.status(403).json({ ...refusal, error: `${refusal.error} Remove the window, or upgrade.` });
        }
      }

      const topics = topicsFromDraft(draft);
      const outcome = await store.updateAssessment(draft.editOf, (a) => {
        // Checked again under the lock: someone may have started since the
        // review opened, and their paper must not change under them.
        const started = startedCount(a);
        if (started) return { started };
        a.position = input.position;
        a.yearsOfExperience = input.years;
        a.experienceLevel = input.bucket || null;
        a.instructions = input.instructions;
        a.passingScore = input.passingScore;
        a.cameraEnabled = input.cameraEnabled;
        a.varyQuestions = input.varied;
        a.setCount = input.varied ? NUM_SETS : SINGLE_SET;
        a.aiProvider = draft.aiProvider || a.aiProvider || null;
        a.jobDescription = input.jd || a.jobDescription || null;
        a.window = input.schedule;
        a.expiresAt = input.expiresAt;
        a.topics = topics;
        a.updatedAt = new Date().toISOString();
        return { saved: true };
      });
      if (!outcome) return res.status(404).json({ error: 'Assessment not found' });
      if (outcome.started) return res.status(409).json(lockedPaperError(outcome.started));

      await redis.del(draftKey(draft.id)).catch(() => {});
      res.json({ id: draft.editOf, message: 'Changes saved' });
    } catch (err) {
      console.error('[draft apply]', err);
      res.status(500).json({ error: `Could not save the changes: ${err.message}` });
    }
  }
);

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
    // A page that lists people a page at a time asks for the summary: the
    // assessment without its invites and attempts, which can run to thousands.
    const summary = req.query.view === 'summary';
    // The pipeline asks for the list: every attempt, without the answers and
    // proctoring evidence, which it loads for one candidate when opened.
    const list = req.query.view === 'list';
    const assessment = await store.getAssessment(req.params.id, summary ? { sessions: false, invites: false } : undefined);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    // Marking that stopped when the server restarted is picked up again here,
    // which is when somebody would notice it had not finished.
    if (!summary) healPendingGrades(assessment);
    const [links, counts] = await Promise.all([
      roundLinks(assessment, req.user.email),
      store.countsFor(assessment),
    ]);

    res.json({
      id: assessment.id,
      position: assessment.position,
      yearsOfExperience: assessment.yearsOfExperience ?? null,
      experienceLevel: assessment.experienceLevel || null,
      focusArea: assessment.focusArea || null,
      difficulty: assessment.difficulty || null,
      instructions: assessment.instructions || null,
      passingScore: assessment.passingScore ?? null,
      cameraEnabled: assessment.cameraEnabled !== false,
      expiresAt: assessment.expiresAt || null,
      aiProvider: assessment.aiProvider || null,
      updatedAt: assessment.updatedAt || null,
      // Whether everyone sits the same paper, and the scheduled sitting if one
      // was set. The pipeline needs both: the first decides whether a single
      // answer key means anything, the second whether the link is live yet.
      varyQuestions: assessment.varyQuestions === true,
      window: windowState(assessment),
      createdAt: assessment.createdAt,
      weighted: assessment.topics.some(t => Number.isInteger(t.weight)),
      round: links.round,
      nextRounds: links.nextRounds,
      topics: assessment.topics.map(t => ({
        name: t.name,
        type: t.type || 'mcq',
        weight: Number.isInteger(t.weight) ? t.weight : null,
        timePerQuestion: t.timePerQuestion,
        timeLimit: t.timeLimit || null,
        experienceLevel: t.experienceLevel || null,
        focusArea: t.focusArea || null,
        difficulty: t.difficulty || null,
        questionCount: Array.isArray(t.caseSets)
          ? (t.caseSets[0]?.length || 0)
          : Array.isArray(t.questionSets)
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
      inviteCount: counts.inviteCount,
      sessionCount: counts.sessionCount,
      completedCount: counts.completedCount,
      invites: summary ? undefined : assessment.invites || [],
      sessions: summary ? undefined : (assessment.sessions || []).map(s => sessionView(assessment, s, { list })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch assessment' });
  }
});

/**
 * One attempt as the pipeline shows it. With `list`, the answers and the
 * proctoring evidence are left out and only counted - a drive of thousands
 * would otherwise send every essay and snapshot to the browser at once.
 */
function sessionView(assessment, s, { list = false } = {}) {
  const events = s.proctoring?.events || [];
  const snapshots = s.proctoring?.snapshots || [];
  const eventCounts = {};
  if (list) for (const e of events) eventCounts[e.type] = (eventCounts[e.type] || 0) + 1;
  return {
    id: s.id,
    candidateName: s.candidateName,
    candidateEmail: s.candidateEmail,
    status: s.status,
    startedAt: s.startedAt,
    completedAt: s.completedAt,
    topicResults: list ? undefined : s.topicResults || [],
    topicsSubmitted: (s.topicResults || []).length,
    totalScore: s.totalScore,
    totalPossible: s.totalPossible,
    // Per-skill percentages, the weighted score, and whether written
    // answers are still being marked.
    score: scoreSummary(assessment, s),
    // When the report was emailed, so the pipeline can show who has had
    // theirs and a bulk send does not go out twice by accident.
    reportSentAt: s.reportSentAt || null,
    // The recruiter's shortlist mark, and the next round they were sent to.
    decision: s.decision || null,
    decidedAt: s.decidedAt || null,
    advancedTo: s.advancedTo || null,
    // An attempt the window ended for, rather than one the candidate
    // finished. The difference matters when reading a partial score.
    closedByWindow: !!s.closedByWindow,
    proctoring: s.proctoring
      ? {
          tabSwitches: s.proctoring.tabSwitches || 0,
          eventCount: events.length,
          snapshotCount: snapshots.length,
          ...(list ? { eventCounts } : { events, snapshots }),
        }
      : null,
  };
}

/** One attempt in full: its answers and proctoring evidence. */
router.get('/:id/sessions/:sessionId', async (req, res) => {
  try {
    const { assessment, session } = await ownedSession(req, res);
    if (!session) return;
    res.json(sessionView(assessment, session));
  } catch (err) {
    console.error('[session detail]', err);
    res.status(500).json({ error: 'Could not load that candidate.' });
  }
});

/* ── Long lists, a page at a time ─────────────────────────────────────────
 *
 * An assessment can have thousands of invites and attempts. These answer one
 * page of each, newest first, so the browser never receives the whole list.
 * The paging rules themselves are in shared/paging.js.
 */

async function ownedAssessment(req, res, parts) {
  const assessment = await store.getAssessment(req.params.id, parts);
  if (!assessment) {
    res.status(404).json({ error: 'Assessment not found' });
    return null;
  }
  if (assessment.recruiterId !== req.user.email) {
    res.status(403).json({ error: 'Forbidden' });
    return null;
  }
  return assessment;
}

/** Invited candidates, newest first. ?q= searches name and email. */
router.get('/:id/invites', async (req, res) => {
  try {
    const assessment = await ownedAssessment(req, res, { sessions: false });
    if (!assessment) return;
    const keep = textFilter(req.query.q);
    const list = (assessment.invites || []).filter(i => keep(i.candidateName, i.candidateEmail)).reverse();
    const page = pageOf(list, req.query);
    res.json({
      ...page,
      items: page.items.map(i => ({ candidateName: i.candidateName, candidateEmail: i.candidateEmail, invitedAt: i.invitedAt || null })),
    });
  } catch (err) {
    console.error('[invites page]', err);
    res.status(500).json({ error: 'Could not load the invited candidates.' });
  }
});

/** Every invited email and nothing else - what a spreadsheet upload checks for repeats. */
router.get('/:id/invites/emails', async (req, res) => {
  try {
    const assessment = await ownedAssessment(req, res, { sessions: false });
    if (!assessment) return;
    res.json({ emails: (assessment.invites || []).map(i => i.candidateEmail) });
  } catch (err) {
    console.error('[invite emails]', err);
    res.status(500).json({ error: 'Could not load the invited emails.' });
  }
});

/** Attempts with their scores, latest first, without proctoring data. ?q= searches name and email. */
router.get('/:id/results', async (req, res) => {
  try {
    const assessment = await ownedAssessment(req, res, { invites: false });
    if (!assessment) return;
    const keep = textFilter(req.query.q);
    const at = (s) => String(s.completedAt || s.startedAt || '');
    const list = (assessment.sessions || [])
      .filter(s => keep(s.candidateName, s.candidateEmail))
      .sort((x, y) => at(y).localeCompare(at(x)));
    const page = pageOf(list, req.query);
    res.json({
      ...page,
      items: page.items.map(s => ({
        id: s.id,
        candidateName: s.candidateName,
        candidateEmail: s.candidateEmail,
        status: s.status,
        startedAt: s.startedAt || null,
        completedAt: s.completedAt || null,
        totalScore: s.totalScore,
        totalPossible: s.totalPossible,
        score: scoreSummary(assessment, s),
        topicResults: (s.topicResults || []).map(r => ({
          topicIndex: r.topicIndex, topicName: r.topicName, score: r.score, total: r.total,
        })),
      })),
    });
  } catch (err) {
    console.error('[results page]', err);
    res.status(500).json({ error: 'Could not load the results.' });
  }
});

/**
 * Saves the settings that do not change what is asked: title, expiry, window,
 * passing score, instructions, camera, weightage and time limits. Only the
 * fields sent are changed.
 *
 * Weightage can change after people have finished - every result is worked out
 * again with the new weights, the same for everyone. Time limits cannot, once
 * anyone has started.
 */
router.patch('/:id', async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const body = req.body || {};
    const set = {};

    if (body.position !== undefined) {
      const position = typeof body.position === 'string' ? body.position.trim().slice(0, 200) : '';
      if (!position) return res.status(400).json({ error: 'Enter a position title.' });
      set.position = position;
    }
    if (body.instructions !== undefined) {
      set.instructions = (typeof body.instructions === 'string' && body.instructions.trim()) || null;
    }
    if (body.passingScore !== undefined) {
      if (body.passingScore === null || body.passingScore === '') {
        set.passingScore = null;
      } else {
        const n = Number(body.passingScore);
        if (!Number.isFinite(n)) return res.status(400).json({ error: 'The passing score must be a number from 0 to 100.' });
        set.passingScore = Math.min(100, Math.max(0, n));
      }
    }
    if (body.cameraEnabled !== undefined) set.cameraEnabled = body.cameraEnabled !== false;
    if (body.expiresAt !== undefined) {
      if (body.expiresAt === null || body.expiresAt === '') {
        set.expiresAt = null;
      } else {
        const when = expiryFrom(body.expiresAt);
        if (!when) return res.status(400).json({ error: 'That expiry date is not valid.' });
        set.expiresAt = when;
      }
    }

    if (body.window !== undefined) {
      const before = assessment.window || null;
      const same = body.window === null
        ? !before
        : !!before && body.window?.opensAt === before.opensAt && body.window?.closesAt === before.closesAt;
      if (!same) {
        let schedule;
        try {
          schedule = normalizeWindow(body.window);
        } catch (err) {
          return res.status(err.status || 400).json({ error: err.message });
        }
        if (schedule) {
          const account = req.account || await store.getUser(req.user.email);
          if (!hasFeature(account, 'timed-window')) {
            const { error, ...rest } = featureUpgradeError(account, 'timed-window');
            return res.status(403).json({ error: `${error} Save without a window, or upgrade.`, ...rest });
          }
          // Same rule as /:id/schedule: a deadline does not move under
          // someone who is part-way through.
          const running = (assessment.sessions || []).filter(s => s.status !== 'completed').length;
          if (running) {
            return res.status(409).json({
              error: `${running} candidate${running === 1 ? ' is' : 's are'} part-way through this assessment. `
                + 'Changing the window now would move their deadline. Wait until they finish.',
              code: 'ATTEMPTS_IN_PROGRESS',
              inProgress: running,
            });
          }
        }
        set.window = schedule;
      }
    }

    let topicPatch = null;
    if (body.topics !== undefined) {
      if (!Array.isArray(body.topics) || body.topics.length !== assessment.topics.length) {
        return res.status(400).json({ error: 'Send the weightage and timing of every skill, in order.' });
      }
      const { weights, error } = readWeights(body.topics);
      if (error) return res.status(400).json({ error });
      const timing = assessment.topics.map((t, i) => {
        const b = body.topics[i] || {};
        const type = topicType(t);
        const given = type === 'mcq' || type === 'written' ? b.timePerQuestion : b.timeLimit;
        return given === undefined || given === null || given === '' ? null : timingFrom({ ...b, type });
      });
      const timingChanged = timing.some((tm, i) => tm && Object.entries(tm).some(([k, v]) => assessment.topics[i][k] !== v));
      const started = startedCount(assessment);
      if (timingChanged && started) return res.status(409).json(lockedPaperError(started));
      topicPatch = { weights, timing, timingChanged };
    }

    if (!Object.keys(set).length && !topicPatch) return res.json({ message: 'Nothing to change.' });

    const outcome = await store.updateAssessment(assessment.id, (a) => {
      if (topicPatch?.timingChanged && startedCount(a)) return { started: startedCount(a) };
      Object.assign(a, set);
      if (topicPatch && a.topics.length === topicPatch.timing.length) {
        a.topics = a.topics.map((t, i) => {
          const next = { ...t, ...(topicPatch.timing[i] || {}) };
          if (topicPatch.weights) next.weight = topicPatch.weights[i];
          else delete next.weight;
          return next;
        });
      }
      a.updatedAt = new Date().toISOString();
      return { saved: true };
    });
    if (outcome?.started) return res.status(409).json(lockedPaperError(outcome.started));
    res.json({ message: 'Changes saved' });
  } catch (err) {
    console.error('[assessment edit]', err);
    res.status(500).json({ error: 'Could not save the changes.' });
  }
});

/* ── Shortlisting and the next round ─────────────────────────────────── */

const DECISIONS = new Set(['shortlisted', 'rejected']);
const MAX_DECISION_BATCH = 1000;

/** Shortlist, reject or clear the mark on several finished attempts. */
router.post('/:id/sessions/decision', async (req, res) => {
  try {
    const assessment = await store.getAssessmentDoc(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const { sessionIds, decision = null } = req.body || {};
    if (!Array.isArray(sessionIds) || !sessionIds.length) {
      return res.status(400).json({ error: 'Pick at least one candidate.' });
    }
    if (sessionIds.length > MAX_DECISION_BATCH) {
      return res.status(400).json({ error: `Mark at most ${MAX_DECISION_BATCH} candidates at a time.` });
    }
    if (decision !== null && !DECISIONS.has(decision)) {
      return res.status(400).json({ error: 'That is not a valid decision.' });
    }

    const ids = [...new Set(sessionIds.map(String))];
    const updated = await store.setSessionDecisions(assessment.id, ids, decision);
    res.json({ updated: updated || [] });
  } catch (err) {
    console.error('[session decision]', err);
    res.status(500).json({ error: 'Could not save that' });
  }
});

/**
 * Moves shortlisted candidates on to another assessment - the next round.
 *
 * It is an invitation like any other: the same review, the same allowance and
 * the same queued send as a spreadsheet upload. What it adds is the link: each
 * attempt records where the candidate went, and the two assessments point at
 * each other as consecutive rounds.
 */
router.post('/:id/rounds/advance', async (req, res) => {
  try {
    const source = await store.getAssessmentDoc(req.params.id);
    if (!source) return res.status(404).json({ error: 'Assessment not found' });
    if (source.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const { sessionIds, targetAssessmentId } = req.body || {};
    if (!Array.isArray(sessionIds) || !sessionIds.length) {
      return res.status(400).json({ error: 'Pick at least one candidate to move on.' });
    }
    if (sessionIds.length > MAX_ROWS) {
      return res.status(400).json({ error: `Move at most ${MAX_ROWS} candidates at a time.`, code: 'TOO_MANY_ROWS' });
    }
    if (typeof targetAssessmentId !== 'string' || !targetAssessmentId || targetAssessmentId === source.id) {
      return res.status(400).json({ error: 'Pick a different assessment for the next round.' });
    }
    const target = await store.getAssessment(targetAssessmentId, { sessions: false });
    // Another recruiter's assessment is reported as missing, not forbidden.
    if (!target || target.recruiterId !== req.user.email) {
      return res.status(404).json({ error: 'That assessment was not found.' });
    }

    const wanted = new Set(sessionIds.map(String));
    // Only the attempts picked are read, not every attempt on the assessment.
    const picked = (await Promise.all([...wanted].map(sid => store.getSession(source.id, sid)))).filter(Boolean);
    if (picked.length !== wanted.size || picked.some(s => s.status !== 'completed' || s.decision !== 'shortlisted')) {
      return res.status(400).json({
        error: 'Only shortlisted candidates who have finished this assessment can move to the next round.',
        code: 'NOT_SHORTLISTED',
      });
    }

    const round = target.round || { number: (source.round?.number || 1) + 1, previousAssessmentId: source.id };
    const stampLinks = async (emails) => {
      if (!target.round) {
        await store.updateAssessment(target.id, (a) => { if (!a.round) a.round = round; }, { sessions: false, invites: false });
      }
      await linkNextRound(source.id, target.id);
      const at = new Date().toISOString();
      await Promise.all(picked
        .filter(p => emails.has(normEmail(p.candidateEmail)))
        .map(p => store.updateSession(source.id, p.id, (s) => { s.advancedTo = { assessmentId: target.id, at }; })));
    };

    const rows = picked.map(s => ({ name: s.candidateName || s.candidateEmail, email: s.candidateEmail }));
    const invited = new Set((target.invites || []).map(i => normEmail(i.candidateEmail)));
    if (rows.every(r => invited.has(normEmail(r.email)))) {
      // Nothing to send, but they are in that round all the same.
      await stampLinks(new Set(rows.map(r => normEmail(r.email))));
      return res.json({ queued: 0, summary: 'Everyone you picked is already invited to that assessment.' });
    }

    const out = await queueInviteBatch(req, target, rows, {
      noValidError: 'None of the candidates you picked could be invited.',
      lead: (n) => `Moving ${n} candidate${n === 1 ? '' : 's'} on needs ${n} invitation${n === 1 ? '' : 's'}`,
      fewer: 'pick fewer candidates',
      // Stamped before the send is queued, so the invitation already names the round.
      beforeEnqueue: (valid, duplicates) => stampLinks(new Set([...valid, ...duplicates].map(r => normEmail(r.email)))),
    });
    res.status(out.status).json(out.body);
  } catch (err) {
    console.error('[next round]', err);
    res.status(500).json({ error: 'Could not move those candidates on' });
  }
});

/* ── Marked answers: photos, re-marking and the recruiter's own marks ─── */

async function ownedSession(req, res) {
  const assessment = await store.getAssessmentDoc(req.params.id);
  if (!assessment) { res.status(404).json({ error: 'Assessment not found' }); return {}; }
  if (assessment.recruiterId !== req.user.email) { res.status(403).json({ error: 'Forbidden' }); return {}; }
  const session = await store.getSession(assessment.id, req.params.sessionId);
  if (!session) { res.status(404).json({ error: 'Session not found' }); return {}; }
  return { assessment, session };
}

/** A photo a candidate attached to a case-study answer. */
router.get('/:id/sessions/:sessionId/images/:imageId', async (req, res) => {
  try {
    const { assessment, session } = await ownedSession(req, res);
    if (!session) return;
    const imageId = String(req.params.imageId);
    const attached = (session.topicResults || [])
      .some(r => (r.answers || []).some(a => (a.imageIds || []).includes(imageId)));
    const record = attached ? await store.getAnswerImage(assessment.id, imageId) : null;
    const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(record?.dataUrl || '');
    if (!match) return res.status(404).json({ error: 'Photo not found' });
    res.setHeader('Content-Type', match[1]);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(match[2], 'base64'));
  } catch (err) {
    console.error('[answer image]', err);
    res.status(500).json({ error: 'Could not load the photo' });
  }
});

/** Marks a written or case-study topic again with the AI. */
router.post('/:id/sessions/:sessionId/topics/:topicIndex/regrade', regradeLimiter, async (req, res) => {
  try {
    const { assessment, session } = await ownedSession(req, res);
    if (!session) return;
    const ti = Number(req.params.topicIndex);
    const result = (session.topicResults || []).find(r => r.topicIndex === ti);
    if (!result || (result.type !== 'case' && result.type !== 'written')) {
      return res.status(400).json({ error: 'Only case studies and written answers are marked by the AI.' });
    }
    await store.updateSession(assessment.id, session.id, (s) => {
      const r = s.topicResults.find(x => x.topicIndex === ti);
      if (r) r.grading = { status: 'pending', queuedAt: new Date().toISOString() };
    });
    gradeInBackground(assessment.id, session.id, ti);
    res.status(202).json({ grading: 'pending' });
  } catch (err) {
    console.error('[regrade]', err);
    res.status(500).json({ error: 'Could not start the marking' });
  }
});

/** The recruiter's own mark for one answer, in place of the AI's. */
router.patch('/:id/sessions/:sessionId/topics/:topicIndex/answers/:answerIndex', async (req, res) => {
  try {
    const { assessment, session } = await ownedSession(req, res);
    if (!session) return;
    const ti = Number(req.params.topicIndex);
    const ai = Number(req.params.answerIndex);
    const score = Number(req.body?.score);
    if (!Number.isFinite(score) || score < 0 || score > POINTS_PER_ANSWER) {
      return res.status(400).json({ error: `A mark must be between 0 and ${POINTS_PER_ANSWER}.` });
    }
    const updated = await store.updateSession(assessment.id, session.id, (s) => {
      const r = (s.topicResults || []).find(x => x.topicIndex === ti);
      const answer = r?.answers?.[ai];
      if (!answer || (r.type !== 'case' && r.type !== 'written')) return;
      if (!answer.manual) answer.aiScore = answer.score ?? null;
      answer.score = Math.round(score * 10) / 10;
      answer.manual = true;
      answer.markedBy = req.user.email;
      retotal(s, r);
    });
    const result = (updated?.topicResults || []).find(x => x.topicIndex === ti);
    if (!result?.answers?.[ai]) return res.status(404).json({ error: 'That answer does not exist.' });
    res.json({
      topicResult: result,
      totalScore: updated.totalScore,
      totalPossible: updated.totalPossible,
      score: scoreSummary(assessment, updated),
    });
  } catch (err) {
    console.error('[manual mark]', err);
    res.status(500).json({ error: 'Could not save the mark' });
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
      // Same AI as the rest of the paper unless the caller asks for another.
      provider: hasMcq(topics) ? await resolveProvider(req.body.aiProvider || assessment.aiProvider) : null,
    });

    const saved = await store.updateAssessment(assessment.id, (a) => {
      a.topics.push(...newTopics);
      return { topicCount: a.topics.length };
    }, { sessions: false, invites: false });
    res.json({ message: 'Topics added successfully', topicCount: saved?.topicCount ?? assessment.topics.length + newTopics.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add topics' });
  }
});

router.post('/:id/invite', enforceCandidateQuota, async (req, res) => {
  try {
    const assessment = await store.getAssessmentDoc(req.params.id);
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
    const assessment = await store.getAssessment(req.params.id, { sessions: false });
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

    const out = await queueInviteBatch(req, assessment, rows, {
      noValidError: 'No row in that file could be invited. Every row needs both a name and a valid email.',
      lead: (n) => `That file would invite ${n} candidates`,
      fewer: 'upload a shorter list',
    });
    res.status(out.status).json(out.body);
  } catch (err) {
    console.error('[bulk-invite]', err);
    res.status(500).json({ error: 'Failed to invite from that file' });
  }
});

/**
 * Reviews candidate rows, reserves the allowance for the valid ones and queues
 * their invitations: the shared core of a spreadsheet upload and of moving
 * shortlisted candidates on to the next round.
 *
 * Returns { status, body } for the route to send. `beforeEnqueue(valid,
 * duplicates)` runs once the allowance is held and before anything is queued;
 * if it or the enqueue fails, the allowance is given back.
 */
async function queueInviteBatch(req, assessment, rows, { noValidError, lead, fewer, beforeEnqueue } = {}) {
  const already = new Set(
    (assessment.invites || []).map(i => String(i.candidateEmail || '').trim().toLowerCase())
  );
  const { valid, rejected, duplicates } = reviewCandidateRows(rows, already);

  if (!valid.length) {
    return {
      status: 400,
      body: { error: noValidError, code: 'NO_VALID_ROWS', rejected, duplicates },
    };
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
    return { status: 401, body: { error: 'This account no longer exists.' } };
  }
  if (!reservation.ok) {
    return {
      status: 403,
      body: {
        error: `${lead(valid.length)} but only `
          + `${reservation.remaining} ${reservation.remaining === 1 ? 'is' : 'are'} left in your `
          + `${candidateAllowance(req.account).cadence === 'day' ? 'daily' : 'monthly'} allowance. `
          + (candidateAllowance(req.account).cadence === 'day'
            ? 'More become available tomorrow, or choose a plan for a monthly allowance.'
            : `Upgrade for a higher limit, or ${fewer} - the allowance resets next month.`),
        code: 'CANDIDATE_QUOTA_EXCEEDED',
        usage: { used: reservation.used, limit: reservation.limit, remaining: reservation.remaining, period },
        requested: valid.length,
        upgradeUrl: '/pricing',
      },
    };
  }

  let job;
  try {
    if (beforeEnqueue) await beforeEnqueue(valid, duplicates);

    // Queued rather than sent here.
    //
    // Five hundred invitations at the provider's two-a-second limit is four
    // minutes of an HTTP request, which no browser holds open - the recruiter
    // used to watch a spinner until something timed out, with no way to learn
    // how far it had got. The allowance is reserved above, before anything is
    // queued, so the limit still holds whatever the send does afterwards.
    job = await enqueue(INVITE_JOB, {
      assessmentId: assessment.id,
      recruiterName: req.user.name,
      recruiterEmail: req.user.email,
      period,
      rows: valid.map(r => ({ name: r.name, email: r.email })),
    }, {
      ownerEmail: req.user.email,
      label: `${valid.length} invitations for ${assessment.position}`,
    });
  } catch (err) {
    await store.refundQuota(req.user.email, 'candidate', period, valid.length)
      .catch(e => console.error('[invite batch] refund failed:', e.message));
    throw err;
  }

  return {
    status: 202,
    body: {
      jobId: job.id,
      queued: valid.length,
      summary: `${valid.length} invitation${valid.length === 1 ? '' : 's'} queued`
        + (rejected.length ? `, ${rejected.length} rejected` : '')
        + (duplicates.length ? `, ${duplicates.length} already invited` : ''),
      rejected,
      duplicates,
      usage: { used: reservation.used, limit: reservation.limit, period },
    },
  };
}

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
    await store.updateAssessment(assessment.id, (a) => { a.window = schedule; }, { sessions: false, invites: false });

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
    // Case studies and written answers have no single right answer to key;
    // their marking notes are shown with each candidate's marked answers.
    if (t.type === 'case' || t.type === 'written') return null;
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
    topics: topics.filter(Boolean),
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
