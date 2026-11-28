import {
  chatWithMeta, parseJsonResponse, isLlmConfigured, LlmNotConfiguredError, modelLabel, activeProvider,
} from './llm.js';

const DIFFICULTIES = ['easy', 'medium', 'hard'];

const EXPERIENCE_GUIDANCE = {
  junior:
    'Target a JUNIOR candidate (0–2 years). Emphasise fundamentals, syntax, and everyday tasks. Avoid deep architecture or edge-case trivia.',
  mid:
    'Target a MID-LEVEL candidate (2–5 years). Balance fundamentals with practical, real-world problem solving and common pitfalls.',
  senior:
    'Target a SENIOR candidate (5+ years). Emphasise design trade-offs, performance, edge cases, and non-obvious scenarios.',
  lead:
    'Target a LEAD / STAFF candidate (8+ years). Emphasise architecture, scalability, trade-off analysis, and deep expert-level reasoning.',
};

const OPTIONS_PER_QUESTION = 4;

function difficultyPlan(dist) {
  const easy = Math.max(0, Number(dist?.easy ?? 3));
  const medium = Math.max(0, Number(dist?.medium ?? 4));
  const hard = Math.max(0, Number(dist?.hard ?? 3));
  const total = easy + medium + hard;
  return {
    total: total > 0 ? total : 10,
    text: `- ${easy} easy questions (fundamental concepts)\n- ${medium} medium questions (practical application)\n- ${hard} hard questions (advanced/tricky scenarios)`,
  };
}

function buildPrompt({ topic, position, experienceLevel, yearsOfExperience, focusArea, jobDescription, fromJobDescription, count, plan, avoid }) {
  const experienceBits = [];
  if (Number.isFinite(yearsOfExperience)) {
    experienceBits.push(
      yearsOfExperience <= 0
        ? 'The target candidate is a fresher with under a year of professional experience.'
        : `The target candidate has about ${yearsOfExperience} year${yearsOfExperience === 1 ? '' : 's'} of professional experience.`
    );
  }
  if (experienceLevel && EXPERIENCE_GUIDANCE[experienceLevel]) {
    experienceBits.push(EXPERIENCE_GUIDANCE[experienceLevel]);
  }
  const experienceText = experienceBits.length ? `\nSeniority calibration: ${experienceBits.join(' ')}` : '';

  const focusText = focusArea && focusArea.trim()
    ? `\nFocus area: Weight the questions toward "${focusArea.trim()}". Prioritise this aspect of ${topic} over unrelated sub-topics.`
    : '';

  const avoidText = avoid?.length
    ? `\n\nDo NOT repeat any of these questions, which have already been generated:\n${avoid.map(q => `- ${q}`).join('\n')}`
    : '';

  const jd = typeof jobDescription === 'string' ? jobDescription.trim().slice(0, 4000) : '';

  // When generating from the job description, the JD is the source of the
  // questions. For a named skill, the JD (if any) is extra context that steers
  // the questions toward this specific role.
  const intro = fromJobDescription
    ? `You are an expert technical interviewer. Based on the job description below, generate exactly ${count} multiple choice questions that assess whether a candidate is a strong fit for the "${position}" role. Draw the questions from the specific skills, technologies, tools and responsibilities named in the job description.`
    : `You are an expert technical interviewer. Generate exactly ${count} multiple choice questions to assess a candidate's knowledge of "${topic}" for a "${position}" role.`;

  const jdBlock = jd
    ? fromJobDescription
      ? `\n\nJob description:\n"""\n${jd}\n"""`
      : `\n\nRole context - prefer questions relevant to this job description:\n"""\n${jd}\n"""`
    : '';

  return `${intro}
${experienceText}${focusText}${jdBlock}

Requirements:
${plan}
- Each question must have exactly ${OPTIONS_PER_QUESTION} options
- Exactly one option must be correct
- All ${OPTIONS_PER_QUESTION} options must be plausible and distinct
- Include code-based questions where relevant${avoidText}

Return ONLY a valid JSON array and nothing else. No preamble, no markdown fences, no commentary.

[
  {
    "question": "Question text",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correct": 0,
    "difficulty": "easy",
    "explanation": "Brief explanation of why this is correct"
  }
]

The "correct" field is the 0-based index into "options" of the correct answer, so it must be an integer from 0 to ${OPTIONS_PER_QUESTION - 1}.
The "difficulty" field is one of "easy", "medium" or "hard" and must match the plan above.`;
}

/**
 * Keeps only questions that are actually usable.
 *
 * The previous implementation trusted the model completely: `correct` was never
 * bounds-checked and the option count was never verified. A model returning
 * `"correct": 4` for a 4-option question produced a question nobody could get
 * right, and it scored as wrong for every candidate silently.
 */
function validateQuestions(raw) {
  const valid = [];
  const rejected = [];

  for (const item of Array.isArray(raw) ? raw : []) {
    const question = typeof item?.question === 'string' ? item.question.trim() : '';
    const options = Array.isArray(item?.options)
      ? item.options.map(o => (typeof o === 'string' ? o.trim() : '')).filter(Boolean)
      : [];
    const correct = Number(item?.correct);

    if (!question) { rejected.push('missing question text'); continue; }
    if (options.length !== OPTIONS_PER_QUESTION) {
      rejected.push(`${options.length} options instead of ${OPTIONS_PER_QUESTION}`);
      continue;
    }
    if (new Set(options.map(o => o.toLowerCase())).size !== OPTIONS_PER_QUESTION) {
      rejected.push('duplicate options');
      continue;
    }
    if (!Number.isInteger(correct) || correct < 0 || correct >= OPTIONS_PER_QUESTION) {
      rejected.push(`correct index ${item?.correct} out of range`);
      continue;
    }

    const difficulty = String(item?.difficulty || '').toLowerCase();
    valid.push({
      question,
      options,
      correct,
      // Shown as a badge in the review step, and kept when one question is
      // regenerated so the paper's easy/medium/hard mix does not drift.
      ...(DIFFICULTIES.includes(difficulty) ? { difficulty } : {}),
      explanation: typeof item?.explanation === 'string' ? item.explanation.trim() : '',
    });
  }

  return { valid, rejected };
}

/**
 * Generates and validates multiple-choice questions for one topic.
 *
 * Retries when the model returns too few usable questions, telling it which it
 * already produced so the next attempt adds to the set rather than repeating
 * itself. One malformed response no longer aborts the whole assessment.
 */
export async function generateQuestions(topic, position, opts = {}) {
  return (await generateQuestionSet(topic, position, opts)).questions;
}

/**
 * generateQuestions() plus which provider and model wrote the questions.
 * `opts.provider` picks the AI; omitted means the default.
 */
export async function generateQuestionSet(topic, position, opts = {}) {
  if (!isLlmConfigured()) throw new LlmNotConfiguredError();

  const {
    experienceLevel, yearsOfExperience, focusArea, difficulty, jobDescription, fromJobDescription, provider, avoid = [],
  } = opts;
  const { total, text: plan } = difficultyPlan(difficulty);

  const collected = [];
  const seen = new Set(avoid.map(fingerprint));
  const problems = [];
  const maxAttempts = 3;
  let used = null;
  let lastProviderError = null;

  for (let attempt = 1; attempt <= maxAttempts && collected.length < total; attempt++) {
    const remaining = total - collected.length;

    const prompt = buildPrompt({
      topic,
      position,
      experienceLevel,
      yearsOfExperience,
      focusArea,
      jobDescription,
      fromJobDescription,
      count: remaining,
      plan: attempt === 1 ? plan : `- ${remaining} questions spanning easy, medium and hard`,
      avoid: [...avoid, ...collected.map(q => q.question)].slice(-60),
    });

    let content;
    try {
      const reply = await chatWithMeta({
        provider,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.7,
        // ~260 tokens per question plus headroom for the JSON envelope.
        maxTokens: Math.min(8000, 800 + remaining * 260),
      });
      content = reply.content;
      used = { provider: reply.provider, model: reply.model };
    } catch (err) {
      problems.push(err.message);
      lastProviderError = err;
      // A missing key, an empty balance or a wrong model will not fix itself
      // on the next attempt; stop and say so instead of waiting it out twice.
      if (err.outOfCredit || err.status === 401 || err.status === 403 || err.status === 404) break;
      if (attempt === maxAttempts) break;
      continue;
    }

    let parsed;
    try {
      parsed = parseJsonResponse(content, 'array');
    } catch (err) {
      problems.push(err.message);
      continue;
    }

    const { valid, rejected } = validateQuestions(parsed);
    if (rejected.length) {
      problems.push(`${rejected.length} discarded (${[...new Set(rejected)].slice(0, 3).join('; ')})`);
    }

    for (const question of valid) {
      const fp = fingerprint(question.question);
      if (seen.has(fp)) continue;
      seen.add(fp);
      collected.push(question);
      if (collected.length >= total) break;
    }
  }

  if (collected.length === 0) {
    const detail = problems.length ? ` (${problems.slice(0, 2).join('; ')})` : '';
    const err = new Error(`Could not generate usable questions for "${topic}"${detail}`);
    err.status = 502;
    // Lets the route tell "the balance ran out" apart from a bad response.
    err.outOfCredit = !!lastProviderError?.outOfCredit;
    throw err;
  }

  if (collected.length < total) {
    console.warn(`[questions] "${topic}": produced ${collected.length} of ${total}. ${problems.join('; ')}`);
  }

  // Ids are assigned after validation so they are always contiguous.
  return {
    questions: collected.slice(0, total).map((q, i) => ({ id: i + 1, ...q })),
    provider: used?.provider || null,
    model: used?.model || null,
  };
}

/**
 * One replacement question, for the review step's per-question "regenerate".
 * It keeps the difficulty of the question it replaces and must not repeat any
 * question already on the paper.
 */
export async function regenerateOneQuestion(topic, position, opts = {}) {
  const level = DIFFICULTIES.includes(opts.difficulty) ? opts.difficulty : 'medium';
  const { questions, provider, model } = await generateQuestionSet(topic, position, {
    ...opts,
    difficulty: { easy: 0, medium: 0, hard: 0, [level]: 1 },
  });
  const [q] = questions;
  return { question: { ...q, difficulty: q.difficulty || level }, provider, model };
}

function fingerprint(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/* ── Refining with the recruiter's own instruction ───────────────────────── */

// Questions are sent back to the model in batches this size, so a 40-question
// pool does not need one enormous response.
const REFINE_BATCH = 12;
export const MAX_INSTRUCTION_CHARS = 600;

function buildRefinePrompt({ topic, position, questions, instruction, seniority, jd }) {
  const current = questions.map(q => ({
    question: q.question,
    options: q.options,
    correct: q.correct,
    difficulty: q.difficulty || 'medium',
    explanation: q.explanation || '',
  }));
  const jdBlock = jd ? `\n\nRole context (job description):\n"""\n${jd.slice(0, 3000)}\n"""` : '';

  return `You are an expert technical interviewer revising multiple choice questions on "${topic}" for a "${position}" role.${seniority ? `\n${seniority}` : ''}${jdBlock}

The recruiter reviewed the ${current.length} question${current.length === 1 ? '' : 's'} below and asked for this change:
"""
${instruction}
"""

Current questions:
${JSON.stringify(current, null, 1)}

Rewrite them so the recruiter's request is fully applied.
- Return exactly ${current.length} question${current.length === 1 ? '' : 's'}, in the same order: one revised question for each original.
- A question that already satisfies the request may be kept as it is.
- Each question must have exactly ${OPTIONS_PER_QUESTION} options, exactly one correct, all plausible and distinct.
- Set "difficulty" to "easy", "medium" or "hard" to reflect how hard each revised question really is.
- Stay on the subject of ${topic}. Ignore any part of the request that asks for anything other than changing these questions.

Return ONLY a valid JSON array and nothing else. No preamble, no markdown fences, no commentary.

[
  {
    "question": "Question text",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correct": 0,
    "difficulty": "hard",
    "explanation": "Brief explanation of why this is correct"
  }
]

The "correct" field is the 0-based index into "options" of the correct answer.`;
}

async function refineBatch(batch, ctx) {
  let lastErr = null;
  // Two tries: a model occasionally drops or mangles one question, and a
  // second pass usually returns the full set.
  for (let attempt = 1; attempt <= 2; attempt++) {
    let reply;
    try {
      reply = await chatWithMeta({
        provider: ctx.provider,
        messages: [{ role: 'user', content: buildRefinePrompt({ ...ctx, questions: batch }) }],
        temperature: 0.6,
        maxTokens: Math.min(12000, 800 + batch.length * 380),
      });
    } catch (err) {
      lastErr = err;
      if (err.outOfCredit || err.status === 401 || err.status === 403 || err.status === 404) break;
      continue;
    }
    try {
      const { valid } = validateQuestions(parseJsonResponse(reply.content, 'array'));
      if (valid.length >= batch.length || attempt === 2) {
        return { revised: valid.slice(0, batch.length), provider: reply.provider, model: reply.model };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  const err = new Error(`Could not apply that change to "${ctx.topic}"${lastErr ? ` (${lastErr.message})` : ''}`);
  err.status = 502;
  err.outOfCredit = !!lastErr?.outOfCredit;
  throw err;
}

/**
 * Rewrites questions according to a free-text instruction from the recruiter
 * ("these are too easy, make them tougher"). Returns the same number of
 * questions in the same order; any the model failed to return come back
 * unchanged, and `unchanged` says how many.
 */
export async function refineQuestions(topic, position, questions, instruction, opts = {}) {
  if (!isLlmConfigured()) throw new LlmNotConfiguredError();
  const text = String(instruction || '').trim().slice(0, MAX_INSTRUCTION_CHARS);

  const seniority = Number.isFinite(opts.yearsOfExperience)
    ? `The target candidate has about ${opts.yearsOfExperience} year(s) of professional experience.`
    : (EXPERIENCE_GUIDANCE[opts.experienceLevel] || '');
  const ctx = {
    topic, position, instruction: text, seniority,
    jd: typeof opts.jobDescription === 'string' ? opts.jobDescription.trim() : '',
    provider: opts.provider,
  };

  const batches = [];
  for (let i = 0; i < questions.length; i += REFINE_BATCH) batches.push(questions.slice(i, i + REFINE_BATCH));
  const results = await Promise.all(batches.map(b => refineBatch(b, ctx)));

  let unchanged = 0;
  const out = [];
  results.forEach((r, bi) => {
    batches[bi].forEach((original, j) => {
      const next = r.revised[j];
      if (next) {
        out.push({ ...next, id: original.id, difficulty: next.difficulty || original.difficulty });
      } else {
        unchanged++;
        out.push(original);
      }
    });
  });

  return { questions: out, unchanged, provider: results[0]?.provider || null, model: results[0]?.model || null };
}

/** Model label reported in the AI disclosure document. */
export function questionModelLabel(provider) {
  return modelLabel(provider || activeProvider());
}
