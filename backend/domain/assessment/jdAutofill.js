// Reading a job description into a draft assessment.
//
// The JD already says everything the form asks for: the title, the seniority,
// the skills that matter and roughly how much each one matters. A recruiter who
// has just uploaded it should not then be made to type it all in again - the
// upload is the moment the form can fill itself.
//
// What comes back is a *draft*, never a decision. Every field is editable
// afterwards, and the endpoint says where each value came from so the recruiter
// can see what was inferred rather than stated. A model that guesses "8 years"
// from a JD that never mentions experience is not wrong to guess, but the
// person signing off on the assessment should know it guessed.
//
// Nothing here writes anything. Generating the actual questions stays where it
// was - this only proposes what to put in the form.

import { chat, parseJsonResponse, isLlmConfigured, LlmNotConfiguredError } from '../../services/llm.js';
import { keywordVerdict, normaliseSkill, rememberVerdicts } from './skillCodeability.js';

/** The same ceiling the create route stores, so a draft cannot exceed it. */
export const JD_MAX_CHARS = 12_000;
const MIN_JD_CHARS = 120;

/**
 * Time-per-question values the form offers.
 *
 * A draft must land on one of these exactly. A select whose value is not in its
 * option list renders blank, so a plausible-but-absent 180 would silently clear
 * the field the draft was meant to fill. Mirrors TIME_OPTIONS in
 * frontend/src/pages/CreateAssessment.jsx.
 */
const TIME_CHOICES = [30, 45, 60, 90, 120];

/** Seniority buckets, matching bucketForYears() in routes/recruiter.js. */
const LEVEL_YEARS = { junior: 1, mid: 4, senior: 7, lead: 10 };

const MAX_SKILLS = 6;
const MAX_QUESTIONS_PER_SKILL = 30;

function systemPrompt() {
  return [
    'You read a job description and lay out a technical screening assessment for that role.',
    '',
    'Reply with JSON only. No prose, no code fences. The shape is exactly:',
    '{',
    '  "position": "the job title, as the description gives it",',
    '  "yearsOfExperience": 4,',
    '  "experienceLevel": "junior" | "mid" | "senior" | "lead",',
    '  "skills": [',
    '    { "name": "React", "questionCount": 8, "easy": 2, "medium": 4, "hard": 2,',
    '      "timePerQuestion": 60, "focusArea": "hooks, state management, rendering",',
    '      "reason": "named as a core requirement", "codeable": true }',
    '  ],',
    '  "summary": "one sentence on what this role is",',
    '  "inferred": ["yearsOfExperience"]',
    '}',
    '',
    'Rules:',
    `- Between 2 and ${MAX_SKILLS} skills. Only skills the description actually calls for.`,
    '- Order them by how central they are to the role, most central first.',
    '- easy + medium + hard must add up to questionCount exactly.',
    '- Weight the difficulty mix towards the seniority: a junior role leans easy,',
    '  a lead role leans hard.',
    `- timePerQuestion must be one of: ${TIME_CHOICES.join(', ')} seconds.`,
    '- A skill that needs reasoning or code reading deserves more time than one',
    '  that is recall.',
    '- "focusArea" is a short phrase naming what to test within that skill, taken',
    '  from the description rather than invented.',
    '- "reason" is a short phrase saying why that skill is in the list. It is shown',
    '  to the recruiter.',
    '- "inferred" lists the field names you had to guess because the description',
    '  did not state them. Be honest here; it is shown to the recruiter.',
    '- Never invent a technology the description does not mention.',
    '- "codeable" is true only when the skill can be tested with a hands-on coding',
    '  exercise whose answer is a program or query run against test cases:',
    '  programming languages, frameworks, SQL and databases, data structures and',
    '  algorithms, scripting. It is false for business, sales, marketing, finance,',
    '  management, leadership, operations, communication, compliance, HR, design',
    '  and tools used without writing code.',
  ].join('\n');
}

const clampInt = (value, min, max, fallback) => {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const cleanText = (value, max) => {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
};

/** Snaps to the nearest value the form's dropdown actually offers. */
function nearestTime(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 60;
  return TIME_CHOICES.reduce((best, t) => (Math.abs(t - n) < Math.abs(best - n) ? t : best), TIME_CHOICES[0]);
}

/**
 * Forces a difficulty split to add up to its question count.
 *
 * The model is asked for a total that matches and usually obliges, but a draft
 * whose parts do not sum to its whole lands the recruiter on a form that
 * refuses to submit and does not say why. The shortfall goes to medium, and any
 * excess comes off the largest bucket first.
 */
function reconcile(count, easy, medium, hard) {
  let e = Math.max(0, easy);
  let m = Math.max(0, medium);
  let h = Math.max(0, hard);
  let diff = count - (e + m + h);

  if (diff > 0) m += diff;

  while (diff < 0) {
    const largest = Math.max(e, m, h);
    if (largest <= 0) break;
    if (h === largest) h -= 1;
    else if (m === largest) m -= 1;
    else e -= 1;
    diff += 1;
  }

  return { easy: e, medium: m, hard: h };
}

/** A sane split when the model gives none, weighted by seniority. */
function defaultSplit(count, level) {
  const weights = {
    junior: [0.5, 0.35, 0.15],
    mid: [0.3, 0.45, 0.25],
    senior: [0.2, 0.4, 0.4],
    lead: [0.15, 0.35, 0.5],
  }[level] || [0.3, 0.4, 0.3];

  const easy = Math.round(count * weights[0]);
  const medium = Math.round(count * weights[1]);
  return reconcile(count, easy, medium, count - easy - medium);
}

/**
 * Normalises whatever the model returned into something the form can load.
 *
 * Everything is clamped to the ranges the form itself enforces, so a draft can
 * never put the form into a state the recruiter has to repair before it will
 * submit. A field the model got wrong becomes a sensible default rather than an
 * error - the recruiter is about to review all of it anyway.
 */
export function normalizeDraft(raw, { fallbackPosition = '' } = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};

  const level = ['junior', 'mid', 'senior', 'lead'].includes(data.experienceLevel)
    ? data.experienceLevel
    : 'mid';

  const years = clampInt(data.yearsOfExperience, 0, 40, LEVEL_YEARS[level]);

  const skills = (Array.isArray(data.skills) ? data.skills : [])
    .map((s) => {
      const name = cleanText(s?.name, 60);
      if (!name) return null;

      const questionCount = clampInt(s?.questionCount, 1, MAX_QUESTIONS_PER_SKILL, 8);
      const hasSplit = [s?.easy, s?.medium, s?.hard].some(v => Number.isFinite(Number(v)));

      const split = hasSplit
        ? reconcile(
            questionCount,
            clampInt(s?.easy, 0, MAX_QUESTIONS_PER_SKILL, 0),
            clampInt(s?.medium, 0, MAX_QUESTIONS_PER_SKILL, 0),
            clampInt(s?.hard, 0, MAX_QUESTIONS_PER_SKILL, 0),
          )
        : defaultSplit(questionCount, level);

      // Whether the form offers a code challenge for this skill. The word lists
      // overrule the model where they are sure ("Marketing" is never codeable,
      // "Python" always is); the model decides the rest.
      const listed = keywordVerdict(name);

      return {
        name,
        type: 'mcq',
        questionCount,
        timePerQuestion: nearestTime(s?.timePerQuestion),
        difficulty: split,
        focusArea: cleanText(s?.focusArea, 200) || null,
        reason: cleanText(s?.reason, 160) || null,
        codeable: listed ?? (s?.codeable === true),
      };
    })
    .filter(Boolean)
    .slice(0, MAX_SKILLS);

  const inferred = (Array.isArray(data.inferred) ? data.inferred : [])
    .map(f => cleanText(f, 40))
    .filter(Boolean)
    .slice(0, 8);

  return {
    position: cleanText(data.position, 120) || fallbackPosition,
    yearsOfExperience: years,
    experienceLevel: level,
    skills,
    summary: cleanText(data.summary, 300) || null,
    // Which fields the model admits it guessed rather than read.
    inferred,
  };
}

/**
 * Reads a job description and proposes the assessment to build from it.
 *
 * Throws LlmNotConfiguredError when there is no model to ask, so the caller can
 * tell the recruiter to fill the form in by hand rather than showing a failure
 * they cannot act on.
 */
export async function draftFromJobDescription(jobDescription, { position = '' } = {}) {
  if (!isLlmConfigured()) throw new LlmNotConfiguredError();

  const text = String(jobDescription || '').trim().slice(0, JD_MAX_CHARS);
  if (text.length < MIN_JD_CHARS) {
    const err = new Error(
      `That job description is too short to read - ${text.length} characters. `
      + 'Paste the full description, or fill the form in directly.',
    );
    err.status = 400;
    throw err;
  }

  const raw = await chat({
    messages: [
      { role: 'system', content: systemPrompt() },
      {
        role: 'user',
        content: position
          ? `Job title the recruiter typed: ${position}\n\nJob description:\n${text}`
          : `Job description:\n${text}`,
      },
    ],
    // Low, deliberately: this is extraction, not invention. Two recruiters
    // uploading the same JD should get the same draft.
    temperature: 0.2,
    maxTokens: 1600,
    jsonMode: true,
    // No model named. chat() resolves the right one for whichever provider is
    // configured, and naming a Groq model here sent its name to Azure as a
    // deployment - which 404s, because no Azure deployment is called
    // "llama-3.3-70b-versatile". The question generator names none either.
  });

  const draft = normalizeDraft(parseJsonResponse(raw, 'object'), { fallbackPosition: position });

  // Keep the model's call on the skills the word lists left open, so checking
  // the same skill again (when the assessment is created) needs no AI call.
  const decided = {};
  for (const s of draft.skills) {
    if (keywordVerdict(s.name) === null) decided[normaliseSkill(s.name)] = s.codeable;
  }
  await rememberVerdicts(decided);

  return draft;
}
