import crypto from 'crypto';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { store } from '../store.js';
import { generateQuestions } from '../questionGenerator.js';
import { selectChallenges, getChallengesForTopic } from '../questionBank.js';
import { requireAuth } from '../middleware/auth.js';
import { enforceAssessmentQuota, enforceCandidateQuota, requireTopicFeatures } from '../middleware/plan.js';
import { singleFlight } from '../middleware/singleFlight.js';
import { sendEmail, emailShell, button } from '../mailer.js';
import { primaryFrontendUrl } from '../lib/env.js';
import { smartLink } from '../lib/appLinks.js';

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
    ['Topics', topics.map(t => escapeHtml(t.name)).join(', ') || '—'],
    ['Time needed', seconds >= 3600
      ? `about ${Math.floor(seconds / 3600)} hr ${Math.round((seconds % 3600) / 60)} min`
      : `about ${Math.max(1, Math.ceil(seconds / 60))} min`],
    ['Proctoring', assessment.cameraEnabled !== false
      ? 'Webcam required — snapshots and tab-switching are recorded'
      : 'No webcam needed — tab-switching and copy/paste are recorded'],
    ['Attempts', 'One only — you cannot restart once you begin'],
  ];

  return `<table style="border-collapse:collapse;font-size:14px;margin:16px 0">${rows
    .map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;white-space:nowrap">${k}</td><td style="padding:4px 0;color:#14181f">${v}</td></tr>`)
    .join('')}</table>`;
}

// Every assessment is generated as several parallel sets. When a candidate
// starts, one set is picked at random, so two candidates rarely see the same
// questions. Rather than generate each set separately (10x the AI calls), we
// generate one larger pool per skill and sample each set from it — cheaper, and
// the sets still differ substantially.
export const NUM_SETS = 10;
const POOL_MULTIPLIER = 3;   // generate ~3x the questions, then sample sets from them
const POOL_CAP = 40;         // don't ask the model for an unbounded pile in one go
const JD_MAX_CHARS = 12000;  // cap on stored/forwarded job-description text

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1); // crypto, not Math.random — same rule as the OTP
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

async function buildTopics(topics, position, defaults) {
  return Promise.all(
    topics.map(async (t) => {
      if (t.type === 'code') {
        const perSet = Math.max(1, Number(t.challengeCount) || 3);
        return {
          name: t.name,
          type: 'code',
          timeLimit: t.timeLimit || 45 * 60,
          challengeSets: buildChallengeSets(t.name, perSet, NUM_SETS),
          setCount: NUM_SETS,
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
        questionSets: buildQuestionSets(pool, count, NUM_SETS),
        setCount: NUM_SETS,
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
  // assessments — or, on an unlimited plan, to pay for two AI runs — for one
  // deliberate action.
  singleFlight('assessment-create', {
    ttlSeconds: 180,
    message: 'An assessment is already being generated on this account. '
      + 'It takes up to a minute — wait for it to finish before starting another.',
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

  const defaults = {
    experienceLevel: bucket,
    yearsOfExperience: years,
    jobDescription: jd || undefined,
  };

  try {
    const topicsWithQuestions = await buildTopics(topics, position, defaults);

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
      setCount: NUM_SETS,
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

    const newTopics = await buildTopics(topics, assessment.position, defaults);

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

    // The candidate may open this on a phone with the app installed, so the
    // emailed URL is the smart link: it offers the app and falls back to the
    // website. With deep links switched off smartLink() returns the plain web
    // URL, which is exactly what this line used to be.
    const webLink = `${FRONTEND_URL}/assess/${assessment.id}`;
    const link = smartLink(`/assess/${assessment.id}`);
    const emailResult = await sendEmail({
      to: invite.candidateEmail,
      subject: `You've been invited to complete an assessment — ${assessment.position}`,
      html: emailShell(`
        <h2 style="margin-top:0">Assessment Invitation</h2>
        <p>Hi ${escapeHtml(invite.candidateName)},</p>
        <p>You've been invited by <strong>${escapeHtml(req.user.name)}</strong> to complete a technical assessment for the <strong>${escapeHtml(assessment.position)}</strong> role.</p>
        ${assessmentBrief(assessment)}
        <p>Click below to begin. You'll verify your email with a one-time code before starting, and the full instructions are shown on the first page.</p>
        ${button(link, 'Start Assessment →')}
        <p style="color:#6b7280;font-size:13px">Or paste this link into your browser:<br>${webLink}</p>
      `),
    });

    res.status(201).json({ invite, emailSent: emailResult.sent, emailReason: emailResult.reason || null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to invite candidate' });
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
