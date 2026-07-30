import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { store } from '../store.js';
import { generateQuestions } from '../questionGenerator.js';
import { selectChallenges } from '../questionBank.js';
import { requireAuth } from '../middleware/auth.js';
import { sendEmail, emailShell, button } from '../mailer.js';

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';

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

async function buildTopics(topics, position, defaults) {
  return Promise.all(
    topics.map(async (t) => {
      if (t.type === 'code') {
        const challenges = selectChallenges(t.name, t.challengeCount || 3);
        return { name: t.name, type: 'code', timeLimit: t.timeLimit || 45 * 60, challenges };
      }
      // Each MCQ skill carries its own difficulty mix; its total question count
      // is the sum of easy + medium + hard.
      const difficulty = normalizeDifficulty(t.difficulty);
      const questions = await generateQuestions(t.name, position, {
        experienceLevel: defaults.experienceLevel,
        yearsOfExperience: defaults.yearsOfExperience,
        difficulty,
      });
      return {
        name: t.name,
        type: 'mcq',
        timePerQuestion: Number(t.timePerQuestion),
        difficulty: difficulty || null,
        questions,
      };
    })
  );
}

router.post('/', async (req, res) => {
  const {
    position,
    topics,
    expiresAt,
    yearsOfExperience,
    instructions,
    passingScore,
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

  const defaults = {
    experienceLevel: bucket,
    yearsOfExperience: years,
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
      topics: topicsWithQuestions,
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
      createdAt: assessment.createdAt,
      topics: assessment.topics.map(t => ({
        name: t.name,
        type: t.type || 'mcq',
        timePerQuestion: t.timePerQuestion,
        experienceLevel: t.experienceLevel || null,
        focusArea: t.focusArea || null,
        difficulty: t.difficulty || null,
        questionCount: Array.isArray(t.questions) ? t.questions.length : undefined,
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

router.post('/:id/invite', async (req, res) => {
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

    const link = `${FRONTEND_URL}/assess/${assessment.id}`;
    const emailResult = await sendEmail({
      to: invite.candidateEmail,
      subject: `You've been invited to complete an assessment — ${assessment.position}`,
      html: emailShell(`
        <h2 style="margin-top:0">Assessment Invitation</h2>
        <p>Hi ${invite.candidateName},</p>
        <p>You've been invited by <strong>${req.user.name}</strong> to complete a technical assessment for the <strong>${assessment.position}</strong> role.</p>
        <p>Click below to begin. You'll verify your email with a one-time code before starting.</p>
        ${button(link, 'Start Assessment →')}
        <p style="color:#6b7280;font-size:13px">Or paste this link into your browser:<br>${link}</p>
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
