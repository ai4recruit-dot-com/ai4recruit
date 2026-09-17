import { chat, parseJsonResponse, isLlmConfigured, LlmNotConfiguredError } from './lib/llm.js';
import { env } from './lib/env.js';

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
    "explanation": "Brief explanation of why this is correct"
  }
]

The "correct" field is the 0-based index into "options" of the correct answer, so it must be an integer from 0 to ${OPTIONS_PER_QUESTION - 1}.`;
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

    valid.push({
      question,
      options,
      correct,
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
  if (!isLlmConfigured()) throw new LlmNotConfiguredError();

  const { experienceLevel, yearsOfExperience, focusArea, difficulty, jobDescription, fromJobDescription } = opts;
  const { total, text: plan } = difficultyPlan(difficulty);

  const collected = [];
  const seen = new Set();
  const problems = [];
  const maxAttempts = 3;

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
      avoid: collected.map(q => q.question),
    });

    let content;
    try {
      content = await chat({
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.7,
        // ~260 tokens per question plus headroom for the JSON envelope.
        maxTokens: Math.min(8000, 800 + remaining * 260),
      });
    } catch (err) {
      problems.push(err.message);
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
      const fingerprint = question.question.toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      collected.push(question);
      if (collected.length >= total) break;
    }
  }

  if (collected.length === 0) {
    const detail = problems.length ? ` (${problems.slice(0, 2).join('; ')})` : '';
    throw new Error(`Could not generate usable questions for "${topic}"${detail}`);
  }

  if (collected.length < total) {
    console.warn(`[questions] "${topic}": produced ${collected.length} of ${total}. ${problems.join('; ')}`);
  }

  // Ids are assigned after validation so they are always contiguous.
  return collected.slice(0, total).map((q, i) => ({ id: i + 1, ...q }));
}

/** Model label reported in the AI disclosure document. */
export function questionModelLabel() {
  return env.azureKey && env.azureEndpoint
    ? `${env.azureModel} (Azure OpenAI)`
    : `${env.groqModelQuestions} (Groq)`;
}
