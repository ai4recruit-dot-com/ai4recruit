import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import { store } from '../data/store.js';
import { storeImage, deleteImage } from '../services/media.js';
import { fixedOtpFor, isTestAccount } from '../domain/identity/testMode.js';
import {
  topicAccessError, topicAllowanceSeconds, lateness, nextTopicDue,
} from '../domain/assessment/topicGate.js';
import {
  windowState, windowAccessError, isWindowClosed, closeOutSession,
} from '../domain/assessment/assessmentWindow.js';
import { runCode } from '../services/codeRunner.js';
import { scoreCode } from '../services/codeScorer.js';
import { sendEmail, emailShell, mailerConfigured } from '../services/mailer.js';
import { signCandidateToken, requireCandidate } from '../middleware/auth.js';
import {
  otpRequestLimiter, otpVerifyLimiter, runCodeLimiter, answerImageLimiter,
} from '../middleware/rateLimit.js';
import { POINTS_PER_ANSWER } from '../domain/assessment/competency.js';
import { gradeInBackground, topicItems } from '../services/answerGrading.js';
import { env, isProd } from '../config/env.js';
import { escapeHtml } from '../shared/validate.js';

const router = Router();

const OTP_TTL_SECONDS = 600;

// Case-study answers: how much may be written, and how many photos attached.
const MAX_ANSWER_CHARS = 12000;
const MAX_IMAGES_PER_CASE = 3;
// A data URL. The page shrinks photos before sending, so a real one is a few
// hundred KB; this is the ceiling, well inside the 2 MB body limit.
const MAX_IMAGE_CHARS = 1_600_000;
const IMAGE_DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cleanAnswer = (v) => (typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, MAX_ANSWER_CHARS) : '');
const MAX_OTP_ATTEMPTS = 5;

/**
 * Codes are stored as a keyed hash, never in plaintext. Anyone who can read the
 * Redis database (a leaked token, a backup, a support engineer) could otherwise
 * read live verification codes and impersonate a candidate.
 */
function hashOtp(assessmentId, email, code) {
  return crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`${assessmentId}:${String(email).toLowerCase()}:${String(code).trim()}`)
    .digest('hex');
}

function hashesMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  // Constant-time comparison so response timing cannot be used to guess a code.
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Each email may attempt an assessment only once. A session is created the
 * moment a candidate starts, so the presence of *any* session for this email -
 * whether still in progress or already completed - means the attempt is used
 * up. Returns the matching session, or null if this email has not started.
 */
async function findAttempt(assessment, email) {
  // A demo assessment has no one-attempt rule, for anybody. Set only by
  // scripts/seedTestAccounts.js; nothing in the product writes it.
  if (assessment?.unlimitedAttempts) return null;
  // Belt and braces for the named store-review addresses, which may also be
  // sitting a real assessment during a review.
  if (isTestAccount(email)) return null;

  return store.findSessionByEmail(assessment.id, email);
}

/**
 * Access is invite-only: a candidate may attempt an assessment only if the
 * recruiter has invited that exact email. There is no public shareable link.
 */
async function findInvite(assessment, email) {
  return store.getInvite(assessment.id, email);
}

const NOT_INVITED_MESSAGE =
  'This email has not been invited to this assessment. Use the address your invitation was sent to, or ask the recruiter to invite you.';

// ── Question sets ──
// An assessment stores its questions once. Unless the recruiter has explicitly
// asked for variation, every candidate is served the first set and nothing
// else - so the paper in the database is the paper people sit, and one answer
// key is true of all of them.
function assessmentSetCount(assessment) {
  if (Number.isInteger(assessment.setCount) && assessment.setCount > 0) return assessment.setCount;
  const t = (assessment.topics || [])[0];
  if (Array.isArray(t?.questionSets)) return t.questionSets.length;
  if (Array.isArray(t?.challengeSets)) return t.challengeSets.length;
  return 1;
}

/**
 * Which set this attempt sits.
 *
 * The assessment decides, not the session. Sessions carry a `setIndex` that was
 * picked at random when they were created, and honouring it was not enough:
 * anyone who had already started - or who started before the assessment was
 * switched to a single paper - kept whichever set they were handed, so two
 * candidates on the same assessment still answered different questions and
 * their scores measured different things.
 *
 * Reading the assessment instead makes this the one place the question applies,
 * and both serving and scoring go through it, so they can never disagree about
 * which paper an answer belongs to.
 *
 * The stored `setIndex` is still used when variation is deliberately on, which
 * is the case it was written for.
 */
function setIndexFor(session, assessment) {
  if (assessment?.varyQuestions !== true) return 0;

  const n = assessmentSetCount(assessment);
  const i = Number.isInteger(session?.setIndex) ? session.setIndex : 0;
  return i >= 0 && i < n ? i : 0;
}

function topicQuestions(topic, setIndex) {
  if (Array.isArray(topic.questionSets)) {
    return topic.questionSets[setIndex] || topic.questionSets[0] || [];
  }
  return topic.questions || [];
}

function topicChallenges(topic, setIndex) {
  if (Array.isArray(topic.challengeSets)) {
    return topic.challengeSets[setIndex] || topic.challengeSets[0] || [];
  }
  return topic.challenges || [];
}

/**
 * Called on every in-attempt request. If the scheduled window has closed, the
 * attempt is finalised where it stands and the caller is told to stop.
 *
 * There is no background job doing this, deliberately. A sweep is another thing
 * to run, to monitor and to get wrong, and it would still have to be repeated
 * here in case it ran late - a candidate must never be able to keep answering
 * past the close just because a worker was behind. Closing on contact makes the
 * next request the candidate makes the thing that ends their attempt, which is
 * both immediate and impossible to miss.
 *
 * Anything the candidate had already submitted is kept and stays scored. Topics
 * they never reached are left absent rather than scored zero: a question never
 * seen is not a question answered wrongly, and after the fact the two are
 * indistinguishable.
 *
 * Returns a refusal to send, or null when the attempt may continue.
 */
async function enforceWindow(assessment, session) {
  if (!isWindowClosed(assessment)) return null;

  const closesAt = assessment.window?.closesAt || null;

  // Only write the first time. A candidate who keeps refreshing after the close
  // would otherwise re-save the assessment on every request, and there is
  // nothing left to change after the attempt has been finalised once.
  if (session && session.status !== 'completed') {
    await store.updateSession(assessment.id, session.id, (s) => {
      closeOutSession(s, closesAt);
    });
  }

  return {
    status: 410,
    body: {
      error: 'The scheduled window for this assessment has closed. '
        + 'Everything you submitted before it closed has been saved and scored.',
      code: 'WINDOW_CLOSED',
      autoSubmitted: true,
      closesAt,
    },
  };
}

router.get('/:id', async (req, res) => {
  try {
    const assessment = await store.getAssessmentDoc(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });

    if (assessment.expiresAt && new Date(assessment.expiresAt) < new Date()) {
      return res.status(410).json({ error: 'This assessment link has expired' });
    }

    // The hiring company is the Data Fiduciary the privacy notice names.
    const owner = assessment.recruiterId ? await store.getUser(assessment.recruiterId).catch(() => null) : null;

    res.json({
      id: assessment.id,
      position: assessment.position,
      companyName: owner?.companyName || null,
      expiresAt: assessment.expiresAt || null,
      // The scheduled sitting, when there is one. Returned even before it
      // opens and after it closes: the start screen needs to say "opens at
      // 3pm" rather than only refusing, and a candidate who arrives late is
      // owed the reason rather than a dead link.
      window: windowState(assessment),
      cameraEnabled: assessment.cameraEnabled !== false,
      // A demo assessment can be sat repeatedly. Exposed so the start screen
      // can say so rather than showing the usual one-attempt warning.
      unlimitedAttempts: !!assessment.unlimitedAttempts,
      // Context the candidate page uses to tailor what it says: the seniority
      // the questions were calibrated for, and whatever the recruiter typed
      // into "Instructions for Candidates" (which was previously stored and
      // then never shown to anyone).
      experienceLevel: assessment.experienceLevel || null,
      yearsOfExperience:
        typeof assessment.yearsOfExperience === 'number' ? assessment.yearsOfExperience : null,
      instructions: assessment.instructions || null,
      topics: assessment.topics.map((t, i) => ({
        index: i,
        name: t.name,
        type: t.type || 'mcq',
        timePerQuestion: t.timePerQuestion,
        questionCount: Array.isArray(t.caseSets)
          ? (t.caseSets[0]?.length || 0)
          : Array.isArray(t.questionSets)
          ? (t.questionSets[0]?.length || 0)
          : Array.isArray(t.challengeSets)
            ? (t.challengeSets[0]?.length || 0)
            : t.questions
              ? t.questions.length
              : (t.challenges ? t.challenges.length : 0),
        timeLimit: t.timeLimit || null,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch assessment' });
  }
});

// ── OTP: request a one-time code by email ──
router.post('/:id/otp/request', otpRequestLimiter, async (req, res) => {
  try {
    const assessment = await store.getAssessmentDoc(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.expiresAt && new Date(assessment.expiresAt) < new Date()) {
      return res.status(410).json({ error: 'This assessment link has expired' });
    }

    const { candidateEmail } = req.body;
    if (!candidateEmail) return res.status(400).json({ error: 'candidateEmail is required' });
    const email = String(candidateEmail).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address' });
    }

    // Invite-only: never send a code to an address the recruiter didn't invite.
    const [invited, prior] = await Promise.all([findInvite(assessment, email), findAttempt(assessment, email)]);
    if (!invited) {
      return res.status(403).json({ error: NOT_INVITED_MESSAGE, notInvited: true });
    }

    // One attempt per email - tell a returning candidate up front, before they
    // spend a code verifying. Session start enforces this authoritatively too.
    if (prior) {
      return res.status(409).json({
        error: prior.status === 'completed'
          ? 'You have already completed this assessment.'
          : 'You have already started this assessment. It can only be attempted once.',
        alreadyAttempted: true,
        completed: prior.status === 'completed',
      });
    }

    // crypto.randomInt, not Math.random. Math.random is a predictable PRNG and
    // must never generate an authentication credential.
    //
    // fixedOtpFor() returns a code only for the handful of addresses named in
    // TEST_EMAILS while TEST_MODE_ENABLED is on - the store-reviewer accounts,
    // which have no inbox to receive a real one. It returns null for everybody
    // else, so every real candidate still gets the random code.
    const code = fixedOtpFor(email)
      || String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    await store.saveOtp(email, assessment.id, hashOtp(assessment.id, email, code), OTP_TTL_SECONDS);

    const result = await sendEmail({
      to: email,
      subject: `Your verification code: ${code}`,
      html: emailShell(`
        <h2 style="margin-top:0">Verify your email</h2>
        <p>Enter this one-time code to start your <strong>${escapeHtml(assessment.position)}</strong> assessment:</p>
        <p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#1F3AE0;margin:16px 0">${code}</p>
        <p style="color:#6b7280;font-size:13px">This code expires in 10 minutes. If you didn't request it, you can ignore this email.</p>
      `),
    });

    // Without an email provider the code is otherwise unrecoverable, which makes
    // the whole candidate flow untestable locally. Print it to the server log -
    // never to the HTTP response, and never in production.
    if (!result.sent && !isProd) {
      console.warn(`\n[otp] Email is not configured. Verification code for ${email}: ${code}\n`);
    }

    res.json({
      sent: result.sent,
      channel: result.sent ? 'email' : 'server-log',
      devMode: !mailerConfigured,
      expiresInSeconds: OTP_TTL_SECONDS,
    });
  } catch (err) {
    console.error('[otp/request]', err);
    res.status(500).json({ error: 'Failed to send verification code' });
  }
});

// ── OTP: verify a code ──
router.post('/:id/otp/verify', otpVerifyLimiter, async (req, res) => {
  try {
    const { candidateEmail, code } = req.body;
    if (!candidateEmail || !code) {
      return res.status(400).json({ error: 'candidateEmail and code are required' });
    }
    const email = String(candidateEmail).trim().toLowerCase();
    const assessmentId = req.params.id;

    const record = await store.getOtp(email, assessmentId);
    if (!record) {
      return res.status(400).json({ verified: false, error: 'That code has expired. Request a new one.' });
    }

    // A six-digit code with unlimited guesses falls in seconds. Cap the attempts
    // per issued code, on top of the per-IP rate limit above.
    if ((record.attempts || 0) >= MAX_OTP_ATTEMPTS) {
      await store.clearOtp(email, assessmentId);
      return res.status(429).json({
        verified: false,
        error: 'Too many incorrect attempts. Request a new code.',
      });
    }

    if (!hashesMatch(record.codeHash, hashOtp(assessmentId, email, code))) {
      const updated = await store.bumpOtpAttempts(email, assessmentId);
      const left = Math.max(0, MAX_OTP_ATTEMPTS - (updated?.attempts || 0));
      return res.status(401).json({
        verified: false,
        error: left > 0
          ? `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.`
          : 'Incorrect code. Request a new one.',
        attemptsRemaining: left,
      });
    }

    await store.clearOtp(email, assessmentId);
    // Records that this email passed verification, so session creation can
    // require it instead of trusting the client to have done the OTP step.
    await store.markVerified(email, assessmentId, 3600);

    res.json({ verified: true });
  } catch (err) {
    console.error('[otp/verify]', err);
    res.status(500).json({ error: 'Failed to verify code' });
  }
});

router.post('/:id/sessions', async (req, res) => {
  try {
    const assessment = await store.getAssessmentDoc(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });

    // Expiry was previously only checked when loading the intro page, so an
    // expired link still accepted a new attempt.
    if (assessment.expiresAt && new Date(assessment.expiresAt) < new Date()) {
      return res.status(410).json({ error: 'This assessment link has expired' });
    }

    // Too early or too late for a scheduled sitting. Checked before the invite
    // and verification checks below so an early arrival is told to come back at
    // the right time rather than being sent round the verification loop first.
    const closed = windowAccessError(assessment);
    if (closed) return res.status(closed.status).json(closed);

    const { candidateEmail } = req.body;
    if (!candidateEmail) {
      return res.status(400).json({ error: 'candidateEmail is required' });
    }
    const email = String(candidateEmail).trim().toLowerCase();

    // DPDP Act s.6: the candidate agrees to the privacy notice and confirms
    // they are 18 or over (a child's data needs a parent's consent, and a
    // child may not be monitored - s.9). Kept on the attempt as the record.
    const consent = req.body.consent;
    if (!consent || consent.agreed !== true || consent.adult !== true) {
      return res.status(400).json({
        error: 'Agree to the privacy notice and confirm you are 18 or older to start. If you do not see it, reload the page.',
        needsConsent: true,
      });
    }

    // Invite-only backstop: the OTP step already blocks non-invited emails, but
    // enforce it here too so a direct API call can't bypass it.
    // The candidate's name comes from the recruiter's invite - they were already
    // named when invited, so we don't ask the candidate for it again.
    // The three checks below are independent, so they are read in one go.
    const [invite, verified, prior] = await Promise.all([
      findInvite(assessment, email),
      store.isVerified(email, assessment.id),
      findAttempt(assessment, email),
    ]);
    if (!invite) {
      return res.status(403).json({ error: NOT_INVITED_MESSAGE, notInvited: true });
    }
    const name = (invite?.candidateName || '').trim().slice(0, 120) || email.split('@')[0];

    // The OTP step was previously advisory: this endpoint was public, so calling
    // it directly started a session with no verification at all.
    if (!verified) {
      return res.status(403).json({
        error: 'Verify your email before starting. Request a new code.',
        needsVerification: true,
      });
    }

    // One attempt per email. As soon as a candidate starts, a session exists -
    // so any existing session (in progress or completed) means this email has
    // already used its single attempt. This is the authoritative check; the
    // frontend and OTP step only surface it earlier for a better message.
    if (prior) {
      return res.status(409).json({
        error: prior.status === 'completed'
          ? 'You have already completed this assessment.'
          : 'You have already started this assessment. It can only be attempted once.',
        alreadyAttempted: true,
        completed: prior.status === 'completed',
      });
    }

    const session = {
      id: uuidv4(),
      candidateName: name,
      candidateEmail: email,
      status: 'in-progress',
      // Which of the generated sets this attempt sits, fixed for its whole
      // duration so serving and scoring stay aligned.
      //
      // Every candidate gets the same set unless the recruiter asked for
      // variation. Handing each person a different paper made the results
      // incomparable - two candidates' scores measured different questions -
      // and left no single answer key to check or to publish. Varying it is
      // still available for anyone who would rather trade that for making
      // answers harder to pass around.
      //
      // Assessments created before this option existed have no flag and so
      // read as "same for everyone"; attempts already under way keep the set
      // they were given, because it is stored on the session.
      setIndex: assessment.varyQuestions === true
        ? crypto.randomInt(0, assessmentSetCount(assessment))
        : 0,
      currentTopicIndex: 0,
      topicResults: [],
      startedAt: new Date().toISOString(),
      completedAt: null,
      consent: {
        at: new Date().toISOString(),
        notice: String(consent.notice || '').slice(0, 40),
        adult: true,
        proctoring: assessment.cameraEnabled !== false,
      },
      totalScore: 0,
      totalPossible: 0,
      proctoring: {
        enabled: assessment.cameraEnabled !== false,
        snapshots: [],       // { at, image } data URLs (throttled)
        events: [],          // { at, type } e.g. tab-blur, fullscreen-exit
        tabSwitches: 0,
      },
    };

    // Atomic insert: closes the race where two simultaneous starts both pass
    // the pre-check above. If a session for this email already slipped in, this
    // returns a conflict instead of adding a second attempt.
    //
    // A demo assessment skips the uniqueness constraint - that is the whole
    // point of the flag - and takes the plain append instead. Every other field
    // of the session is identical, so a test attempt scores, reports and shows
    // up in the pipeline exactly like a real one.
    const result = (assessment.unlimitedAttempts || isTestAccount(email))
      ? { session: await store.addSession(assessment.id, session) }
      : await store.addSessionUnique(assessment.id, session);
    if (result?.conflict) {
      return res.status(409).json({
        error: result.conflict.completed
          ? 'You have already completed this assessment.'
          : 'You have already started this assessment. It can only be attempted once.',
        alreadyAttempted: true,
        completed: result.conflict.completed,
      });
    }

    // Scoped to this assessment and this session, so it cannot be replayed
    // against another candidate's attempt.
    const token = signCandidateToken({
      assessmentId: assessment.id,
      sessionId: session.id,
      email,
    });

    res.status(201).json({ sessionId: session.id, token });
  } catch (err) {
    console.error('[sessions]', err);
    res.status(500).json({ error: 'Failed to start session' });
  }
});

// ── Proctoring: record snapshots and integrity events ──
router.post('/:id/sessions/:sessionId/proctor', requireCandidate, async (req, res) => {
  try {
    const { id, sessionId } = req.params;
    const { snapshot, event } = req.body; // snapshot: dataURL, event: { type }
    // The picture goes to Cloudinary first (outside the record lock); the
    // session keeps its URL. If that fails it is kept inline, as before.
    const image = snapshot && IMAGE_DATA_URL.test(snapshot)
      ? await storeImage(snapshot, `assessments/${id}/snapshots`)
      : snapshot;
    let dropped = null;

    const updated = await store.updateSession(id, sessionId, (s) => {
      // May run again on a fresh copy if another save lands first.
      dropped = null;
      if (!s.proctoring) s.proctoring = { enabled: true, snapshots: [], events: [], tabSwitches: 0 };
      const now = new Date().toISOString();
      if (snapshot) {
        // Keep at most 30 snapshots to bound storage size.
        s.proctoring.snapshots.push({ at: now, image });
        if (s.proctoring.snapshots.length > 30) dropped = s.proctoring.snapshots.shift();
      }
      if (event && event.type) {
        s.proctoring.events.push({ at: now, type: String(event.type).slice(0, 40) });
        // Bound the array so a long or noisy session can't bloat the record.
        if (s.proctoring.events.length > 300) s.proctoring.events.shift();
        // tabSwitches is the running total of integrity flags of every kind.
        s.proctoring.tabSwitches += 1;
      }
    });

    if (dropped?.image) deleteImage(dropped.image).catch(() => {});
    if (!updated) return res.status(404).json({ error: 'Session not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to record proctoring data' });
  }
});

// GET questions - works for both MCQ and code-challenge topics
router.get('/:id/sessions/:sessionId/topics/:topicIndex/questions', requireCandidate, async (req, res) => {
  try {
    const { id, sessionId, topicIndex } = req.params;
    // Read together: one round trip to the database instead of two.
    const [assessment, session] = await Promise.all([store.getAssessmentDoc(id), store.getSession(id, sessionId)]);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });

    if (!session) return res.status(404).json({ error: 'Session not found' });

    const idx = parseInt(topicIndex, 10);

    // Handing over a fresh topic after the window shut would be giving out
    // questions nobody can legitimately answer, so this is checked before the
    // ordering gate.
    const shut = await enforceWindow(assessment, session);
    if (shut) return res.status(shut.status).json(shut.body);

    // Sections must be taken in order, checked here rather than trusted from
    // the client. The session already carried currentTopicIndex and nothing
    // ever read it, so a candidate could request the last topic first and
    // collect the whole paper before answering any of it.
    const gate = topicAccessError(assessment, session, idx);
    if (gate) {
      const { status, ...body } = gate;
      return res.status(status).json(body);
    }

    const topic = assessment.topics[idx];
    const setIdx = setIndexFor(session, assessment);

    // The moment the questions leave the server is the only honest start time
    // for this topic - the countdown used to exist purely in a setTimeout in
    // the browser, where it could be paused, reloaded or ignored.
    //
    // Written once: a reload must not hand back a fresh clock, which would be
    // an unlimited extension for anyone who pressed F5.
    if (!session.topicStartedAt?.[idx]) {
      await store.updateSession(id, sessionId, (s) => {
        s.topicStartedAt = { ...(s.topicStartedAt || {}), [idx]: new Date().toISOString() };
        // Kept in step now that something reads it.
        s.currentTopicIndex = idx;
      }).catch(err => console.error('[assess] could not record topic start:', err.message));
    }

    if (topic.type === 'code') {
      return res.json({
        topicName: topic.name,
        topicIndex: idx,
        type: 'code',
        timeLimit: topic.timeLimit || 45 * 60,
        challenges: topicChallenges(topic, setIdx).map(c => ({
          id: c.id,
          title: c.title,
          difficulty: c.difficulty,
          description: c.description,
          starterCode: c.starterCode,
          hints: c.hints,
          testCases: c.testCases.map(t => ({ input: t.input, expected: t.expected })),
        })),
      });
    }

    if (topic.type === 'case') {
      return res.json({
        topicName: topic.name,
        topicIndex: idx,
        type: 'case',
        timeLimit: topic.timeLimit || 30 * 60,
        maxImages: MAX_IMAGES_PER_CASE,
        // The scenario and tasks only; the rubric and model answer stay here.
        cases: topicItems(topic, setIdx, 'caseSets').map(c => ({
          id: c.id,
          title: c.title,
          scenario: c.scenario,
          tasks: c.tasks || [],
        })),
      });
    }

    if (topic.type === 'written') {
      return res.json({
        topicName: topic.name,
        topicIndex: idx,
        type: 'written',
        timePerQuestion: topic.timePerQuestion,
        questions: topicQuestions(topic, setIdx).map(q => ({ id: q.id, question: q.question, kind: q.kind || null })),
      });
    }

    // MCQ (default)
    res.json({
      topicName: topic.name,
      topicIndex: idx,
      type: 'mcq',
      timePerQuestion: topic.timePerQuestion,
      questions: topicQuestions(topic, setIdx).map(q => ({
        id: q.id,
        question: q.question,
        options: q.options,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load questions' });
  }
});

// POST run - execute code against a test case (code-challenge topics)
router.post('/:id/sessions/:sessionId/topics/:topicIndex/run', requireCandidate, runCodeLimiter, async (req, res) => {
  try {
    const { id, sessionId, topicIndex } = req.params;
    // Read together: one round trip to the database instead of two.
    const [assessment, session] = await Promise.all([store.getAssessmentDoc(id), store.getSession(id, sessionId)]);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });

    if (!session) return res.status(404).json({ error: 'Session not found' });

    const idx = parseInt(topicIndex, 10);
    const topic = assessment.topics[idx];
    if (!topic || topic.type !== 'code') return res.status(404).json({ error: 'Code challenge topic not found' });

    const { code, language, challengeId, testCaseIndex } = req.body;
    if (!code || !language || !challengeId) {
      return res.status(400).json({ error: 'code, language, and challengeId are required' });
    }

    const challenge = topicChallenges(topic, setIndexFor(session, assessment)).find(c => c.id === challengeId);
    if (!challenge) return res.status(404).json({ error: 'Challenge not found' });

    const testCase = challenge.testCases[testCaseIndex ?? 0];
    const runnerTemplate = challenge.runnerCode?.[language];

    let sourceCode = code;
    if (runnerTemplate) {
      sourceCode = runnerTemplate(code, testCase.input);
    }

    const result = await runCode({ code: sourceCode, language, stdin: testCase.stdin || '' });
    res.json({
      stdout: result.stdout,
      stderr: result.stderr,
      status: result.status,
      accepted: result.accepted,
      time: result.time,
      expected: testCase.expected,
    });
  } catch (err) {
    console.error('Run error:', err);
    res.status(500).json({ error: err.message || 'Code execution failed' });
  }
});

// POST a photo for a case-study answer: a hand-drawn plan, a diagram. Stored on
// its own and referenced by id when the topic is submitted.
router.post('/:id/sessions/:sessionId/topics/:topicIndex/images', requireCandidate, answerImageLimiter, async (req, res) => {
  try {
    const { id, sessionId, topicIndex } = req.params;
    // Read together: one round trip to the database instead of two.
    const [assessment, session] = await Promise.all([store.getAssessmentDoc(id), store.getSession(id, sessionId)]);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (!session) return res.status(404).json({ error: 'Session not found' });

    const shut = await enforceWindow(assessment, session);
    if (shut) return res.status(shut.status).json(shut.body);

    const idx = parseInt(topicIndex, 10);
    const gate = topicAccessError(assessment, session, idx);
    if (gate) {
      const { status, ...body } = gate;
      return res.status(status).json(body);
    }
    if (assessment.topics[idx]?.type !== 'case') {
      return res.status(400).json({ error: 'Photos can only be attached to a case study.' });
    }

    const image = typeof req.body?.image === 'string' ? req.body.image : '';
    if (!IMAGE_DATA_URL.test(image)) {
      return res.status(400).json({ error: 'Attach a JPEG, PNG or WebP photo.' });
    }
    if (image.length > MAX_IMAGE_CHARS) {
      return res.status(413).json({ error: 'That photo is too large. Try a smaller one.' });
    }

    const imageId = uuidv4();
    await store.saveAnswerImage(id, imageId, {
      dataUrl: image,
      sessionId,
      topicIndex: idx,
      at: new Date().toISOString(),
    });
    res.status(201).json({ imageId });
  } catch (err) {
    console.error('[answer image]', err);
    res.status(500).json({ error: 'Could not save the photo' });
  }
});

// POST submit - handles MCQ, code challenges, case studies and written answers
router.post('/:id/sessions/:sessionId/topics/:topicIndex/submit', requireCandidate, async (req, res) => {
  try {
    const { id, sessionId, topicIndex } = req.params;
    // Read together: one round trip to the database instead of two.
    const [assessment, session] = await Promise.all([store.getAssessmentDoc(id), store.getSession(id, sessionId)]);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });

    if (!session) return res.status(404).json({ error: 'Session not found' });

    const idx = parseInt(topicIndex, 10);

    // Past the close the attempt is finalised and this submission is refused.
    // The small clock allowance in windowState() means a submission genuinely
    // in flight as the window ends still lands; one that arrives well after is
    // work done in time nobody was given.
    const shut = await enforceWindow(assessment, session);
    if (shut) return res.status(shut.status).json(shut.body);

    // The same order rule as the questions endpoint. Without it a candidate
    // could submit an empty later topic to unlock it, or submit topics in a
    // different order from the one they were served in.
    const gate = topicAccessError(assessment, session, idx);
    if (gate) {
      const { status, ...body } = gate;
      return res.status(status).json(body);
    }

    const topic = assessment.topics[idx];

    // Resolve this candidate's assigned set once; scoring must read the exact
    // questions/challenges they were served.
    const setIdx = setIndexFor(session, assessment);
    const setChallenges = topicChallenges(topic, setIdx);
    const setQuestions = topicQuestions(topic, setIdx);

    let topicResult;

    // ── Case study / written answers ──
    // Saved now and marked by the AI in the background, so the candidate goes
    // straight on to the next topic instead of waiting on a model.
    if (topic.type === 'case' || topic.type === 'written') {
      const defs = topic.type === 'case' ? topicItems(topic, setIdx, 'caseSets') : setQuestions;
      const { answers } = req.body;
      if (!Array.isArray(answers) || answers.length !== defs.length) {
        return res.status(400).json({ error: 'answers must match the number of questions' });
      }

      let stored;
      if (topic.type === 'written') {
        stored = defs.map((q, i) => ({
          questionId: q.id,
          question: q.question,
          kind: q.kind || null,
          answer: cleanAnswer(answers[i]?.text ?? answers[i]),
          score: null,
          feedback: '',
        }));
      } else {
        stored = [];
        for (let i = 0; i < defs.length; i += 1) {
          const wanted = (Array.isArray(answers[i]?.imageIds) ? answers[i].imageIds : [])
            .filter(x => UUID.test(String(x)))
            .slice(0, MAX_IMAGES_PER_CASE);
          // Only photos this attempt actually uploaded.
          // eslint-disable-next-line no-await-in-loop
          const records = await Promise.all(wanted.map(imageId => store.getAnswerImage(id, imageId)));
          stored.push({
            caseId: defs[i].id,
            title: defs[i].title,
            answer: cleanAnswer(answers[i]?.text),
            imageIds: wanted.filter((_, n) => records[n]?.sessionId === sessionId),
            score: null,
            criteria: [],
            feedback: '',
          });
        }
      }

      const total = defs.length * POINTS_PER_ANSWER;
      const late = lateness(session.topicStartedAt?.[idx], topicAllowanceSeconds(topic, defs.length));
      topicResult = {
        topicIndex: idx,
        topicName: topic.name,
        type: topic.type,
        setIndex: setIdx,
        score: 0,
        total,
        answers: stored,
        grading: { status: 'pending', queuedAt: new Date().toISOString() },
        ...(late ? { timeOverrun: late } : {}),
        submittedAt: new Date().toISOString(),
      };

      await store.updateSession(id, sessionId, (s) => {
        s.topicResults.push(topicResult);
        s.totalPossible += total;
        if (s.topicResults.length === assessment.topics.length) {
          s.status = 'completed';
          s.completedAt = new Date().toISOString();
        }
        if (late) {
          if (!s.proctoring) s.proctoring = { enabled: false, snapshots: [], events: [], tabSwitches: 0 };
          s.proctoring.events = [
            ...(s.proctoring.events || []),
            { at: new Date().toISOString(), type: 'time-overrun' },
          ].slice(-300);
        }
      });

      gradeInBackground(id, sessionId, idx);
      return res.json({ received: true });
    }

    // ── Code-challenge submit ──
    if (topic.type === 'code') {
      const { submissions } = req.body; // [{ challengeId, code, language }]
      if (!Array.isArray(submissions) || submissions.length !== setChallenges.length) {
        return res.status(400).json({ error: 'submissions must match number of challenges' });
      }

      const challengeResults = await Promise.all(
        submissions.map(async (sub, i) => {
          const challenge = setChallenges[i];
          const runnerTemplate = challenge.runnerCode?.[sub.language];

          // Run all test cases
          const testResults = await Promise.all(
            challenge.testCases.map(async (tc) => {
              try {
                let sourceCode = sub.code;
                if (runnerTemplate) sourceCode = runnerTemplate(sub.code, tc.input);
                const result = await runCode({ code: sourceCode, language: sub.language, stdin: tc.stdin || '' });
                const actual = result.stdout.trim();
                const passed = actual === tc.expected.trim();
                return { input: tc.input, expected: tc.expected, actual, passed, status: result.status };
              } catch {
                return { input: tc.input, expected: tc.expected, actual: 'error', passed: false, status: 'Error' };
              }
            })
          );

          // AI scoring
          let aiScore = null;
          try {
            aiScore = await scoreCode({ challenge, code: sub.code, language: sub.language, testResults });
          } catch (e) {
            console.error('AI scoring failed:', e.message);
          }

          const passedCount = testResults.filter(t => t.passed).length;
          return {
            challengeId: challenge.id,
            title: challenge.title,
            language: sub.language,
            testResults,
            passedTests: passedCount,
            totalTests: testResults.length,
            aiScore,
          };
        })
      );

      const totalPassed = challengeResults.reduce((s, r) => s + r.passedTests, 0);
      const totalTests = challengeResults.reduce((s, r) => s + r.totalTests, 0);
      const overallAi = challengeResults
        .filter(r => r.aiScore)
        .reduce((s, r) => s + r.aiScore.overall, 0) / (challengeResults.filter(r => r.aiScore).length || 1);

      // Same deadline check as the MCQ path; a code topic carries its own
      // time limit rather than a per-question one.
      const codeLate = lateness(
        session.topicStartedAt?.[idx],
        topicAllowanceSeconds(topic, setChallenges.length),
      );

      topicResult = {
        topicIndex: idx,
        topicName: topic.name,
        ...(codeLate ? { timeOverrun: codeLate } : {}),
        type: 'code',
        score: totalPassed,
        total: totalTests,
        aiScore: Math.round(overallAi) || 0,
        challengeResults,
        submittedAt: new Date().toISOString(),
      };

      await store.updateSession(id, sessionId, (s) => {
        s.topicResults.push(topicResult);
        s.totalScore += totalPassed;
        s.totalPossible += totalTests;
        if (codeLate) {
          if (!s.proctoring) s.proctoring = { enabled: false, snapshots: [], events: [], tabSwitches: 0 };
          s.proctoring.events = [
            ...(s.proctoring.events || []),
            { at: new Date().toISOString(), type: 'time-overrun' },
          ].slice(-300);
        }
        if (s.topicResults.length === assessment.topics.length) {
          s.status = 'completed';
          s.completedAt = new Date().toISOString();
        }
      });

      return res.json({
        score: totalPassed,
        total: totalTests,
        aiScore: Math.round(overallAi) || 0,
        challengeResults,
      });
    }

    // ── MCQ submit ──
    const { answers } = req.body;
    if (!Array.isArray(answers) || answers.length !== setQuestions.length) {
      return res.status(400).json({ error: 'answers must match number of questions' });
    }

    const results = setQuestions.map((q, i) => ({
      questionId: q.id,
      question: q.question,
      options: q.options,
      selectedAnswer: answers[i],
      correctAnswer: q.correct,
      isCorrect: answers[i] === q.correct,
      explanation: q.explanation,
    }));

    const score = results.filter(r => r.isCorrect).length;

    topicResult = {
      topicIndex: idx,
      topicName: topic.name,
      type: 'mcq',
      score,
      total: setQuestions.length,
      results,
      submittedAt: new Date().toISOString(),
    };

    // Was this submission inside the time it was given?
    //
    // Measured from when the server handed the questions over, because that is
    // the only start time the candidate cannot alter. Recorded rather than
    // refused: a hard rejection would throw away real work over a network
    // stall, and a recruiter looking at the flag next to the score is better
    // placed to judge than a timeout is.
    const late = lateness(
      session.topicStartedAt?.[idx],
      topicAllowanceSeconds(topic, setQuestions.length),
    );
    if (late) topicResult.timeOverrun = late;

    await store.updateSession(id, sessionId, (s) => {
      s.topicResults.push(topicResult);
      s.totalScore += score;
      s.totalPossible += setQuestions.length;
      if (s.topicResults.length === assessment.topics.length) {
        s.status = 'completed';
        s.completedAt = new Date().toISOString();
      }
      if (late) {
        // Filed alongside the tab switches and camera events, so it appears in
        // the report the recruiter already reads rather than in a new place
        // nobody looks.
        if (!s.proctoring) s.proctoring = { enabled: false, snapshots: [], events: [], tabSwitches: 0 };
        s.proctoring.events = [
          ...(s.proctoring.events || []),
          { at: new Date().toISOString(), type: 'time-overrun' },
        ].slice(-300);
      }
    });

    res.json({ score, total: setQuestions.length, results });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to submit answers' });
  }
});

export default router;
