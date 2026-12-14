import { chatWithMeta, parseJsonResponse, isLlmConfigured, LlmNotConfiguredError } from './llm.js';

/**
 * Writes the two open-answer test types: case studies and essay
 * questions. Both are for skills multiple choice cannot measure well - running
 * a CRM rollout, handling an angry customer, explaining a policy - where what
 * matters is how the candidate reasons, not which option they tick.
 *
 * Each item carries what the marker needs (an ideal answer, key points, a
 * rubric). Those stay on the server; the candidate only ever sees the prompt.
 */

const SENIORITY = {
  junior: 'an entry-level candidate (0-2 years) - keep situations everyday and the expectations realistic',
  mid: 'a mid-level candidate (2-5 years) - expect sound practical judgement',
  senior: 'a senior candidate (5-8 years) - expect trade-offs, stakeholder handling and ownership',
  lead: 'a lead/manager (8+ years) - expect strategy, people leadership and accountability',
};

function contextBlock({ skill, position, experienceLevel, yearsOfExperience, focusArea, jobDescription }) {
  const lines = [`Role: "${position}"`, `Skill / competency being assessed: "${skill}"`];
  if (Number.isFinite(yearsOfExperience)) {
    lines.push(`Candidate experience: about ${yearsOfExperience} year${yearsOfExperience === 1 ? '' : 's'}.`);
  }
  if (SENIORITY[experienceLevel]) lines.push(`Pitch it at ${SENIORITY[experienceLevel]}.`);
  if (focusArea && String(focusArea).trim()) lines.push(`Focus on: ${String(focusArea).trim().slice(0, 300)}`);
  const jd = typeof jobDescription === 'string' ? jobDescription.trim().slice(0, 3000) : '';
  if (jd) lines.push(`\nJob description (use it to make the content specific to this employer and role):\n"""\n${jd}\n"""`);
  return lines.join('\n');
}

const str = (v, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v, maxItems, maxLen = 400) => (Array.isArray(v) ? v : [])
  .map(x => str(typeof x === 'string' ? x : x?.text || x?.point || '', maxLen))
  .filter(Boolean)
  .slice(0, maxItems);

const fingerprint = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 120);

async function askForArray(prompt, { provider, maxTokens }) {
  const reply = await chatWithMeta({
    provider,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.7,
    maxTokens,
  });
  return { items: parseJsonResponse(reply.content, 'array'), provider: reply.provider, model: reply.model };
}

/**
 * Generates `count` items with up to three attempts, keeping the valid ones and
 * asking only for what is still missing. Same approach as the MCQ generator.
 */
async function generateItems({ count, buildPrompt, validate, provider, maxTokensPer, label, avoid = [] }) {
  if (!isLlmConfigured()) throw new LlmNotConfiguredError();

  const collected = [];
  const seen = new Set(avoid.map(fingerprint));
  const problems = [];
  let lastError = null;

  for (let attempt = 1; attempt <= 3 && collected.length < count; attempt++) {
    const remaining = count - collected.length;
    try {
      const { items } = await askForArray(
        buildPrompt(remaining, [...avoid, ...collected.map(i => i.question || i.title)]),
        { provider, maxTokens: Math.min(8000, 900 + remaining * maxTokensPer) },
      );
      for (const raw of Array.isArray(items) ? items : []) {
        const item = validate(raw);
        if (!item) continue;
        const fp = fingerprint(item.question || item.title);
        if (seen.has(fp)) continue;
        seen.add(fp);
        collected.push(item);
        if (collected.length >= count) break;
      }
    } catch (err) {
      problems.push(err.message);
      lastError = err;
      if (err.outOfCredit || err.status === 401 || err.status === 403 || err.status === 404) break;
    }
  }

  if (!collected.length) {
    const err = new Error(`Could not generate ${label}${problems.length ? ` (${problems.slice(0, 2).join('; ')})` : ''}`);
    err.status = 502;
    err.outOfCredit = !!lastError?.outOfCredit;
    throw err;
  }
  return collected.slice(0, count).map((item, i) => ({ id: i + 1, ...item }));
}

/* ── Essay questions ("written") ────────────────────────────────────────── */

function validateWritten(raw) {
  const question = str(raw?.question, 1500);
  if (question.length < 15) return null;
  const kind = ['explain', 'situational'].includes(raw?.kind) ? raw.kind : 'situational';
  const keyPoints = strList(raw?.keyPoints, 6);
  const idealAnswer = str(raw?.idealAnswer, 2500);
  if (!keyPoints.length && !idealAnswer) return null;
  return { question, kind, idealAnswer, keyPoints };
}

export async function generateWrittenQuestions(skill, position, opts = {}) {
  const count = Math.max(1, Number(opts.count) || 3);
  return generateItems({
    count,
    label: `written questions for "${skill}"`,
    provider: opts.provider,
    avoid: opts.avoid || [],
    maxTokensPer: 450,
    validate: validateWritten,
    buildPrompt: (n, avoid) => `You are an experienced hiring manager designing a competency-based assessment.

${contextBlock({ skill, position, ...opts })}

Write exactly ${n} open questions the candidate answers in writing, in a paragraph or two (roughly 80-250 words).
Mix two kinds:
- "explain": ask the candidate to explain a concept, term, process or principle central to "${skill}" in their own words, as they would to a colleague or customer. Test real understanding, not recall of a definition.
- "situational": a short, realistic workplace situation for this role that tests judgement - for example handling pressure and tight deadlines, an upset customer or stakeholder, conflicting priorities, a mistake, an ethical grey area or a team conflict - and ask what they would do and why.
Roughly half of each kind. Make every question specific to "${skill}" and the "${position}" role, never generic.

For each question also give the marker:
- "idealAnswer": what a strong answer would say (3-6 sentences)
- "keyPoints": 3-5 short points a good answer should cover
${avoid.length ? `\nDo not repeat or closely paraphrase any of these:\n${avoid.slice(-30).map(q => `- ${q}`).join('\n')}\n` : ''}
Return ONLY a JSON array, no preamble and no markdown fences:
[{"kind":"situational","question":"...","idealAnswer":"...","keyPoints":["...","..."]}]`,
  });
}

/* ── Case studies ──────────────────────────────────────────────────────── */

function validateCase(raw) {
  const title = str(raw?.title, 160);
  const scenario = str(raw?.scenario, 5000);
  const tasks = strList(raw?.tasks, 5, 600);
  if (!title || scenario.length < 80 || !tasks.length) return null;
  const rubric = (Array.isArray(raw?.rubric) ? raw.rubric : [])
    .map(r => ({
      criterion: str(typeof r === 'string' ? r : r?.criterion, 120),
      description: str(typeof r === 'string' ? '' : r?.description, 400),
    }))
    .filter(r => r.criterion)
    .slice(0, 6);
  return {
    title,
    scenario,
    tasks,
    rubric: rubric.length ? rubric : [{ criterion: 'Quality of reasoning', description: 'Sound, specific and practical answers to each task.' }],
    idealApproach: str(raw?.idealApproach, 3000),
  };
}

export async function generateCaseStudies(skill, position, opts = {}) {
  const count = Math.max(1, Number(opts.count) || 1);
  return generateItems({
    count,
    label: `case studies for "${skill}"`,
    provider: opts.provider,
    avoid: opts.avoid || [],
    maxTokensPer: 1100,
    validate: validateCase,
    buildPrompt: (n, avoid) => `You are an experienced hiring manager designing a competency-based assessment.

${contextBlock({ skill, position, ...opts })}

Write exactly ${n} business case stud${n === 1 ? 'y' : 'ies'} that test "${skill}" for this role. Each one:
- "title": a short title
- "scenario": a realistic, specific situation of 120-250 words - the company, the numbers or facts that matter, the problem and the constraints (time, budget, people). Invent plausible details; no real company names.
- "tasks": 2-4 things the candidate must deliver, e.g. "Draft a 30-day plan to ...", "Which customers would you prioritise and why?", "How would you handle the team's pushback?". The candidate answers in writing and may attach photos of a hand-drawn plan or diagram.
- "rubric": 3-5 marking criteria, each {"criterion": "...", "description": "what good looks like"}
- "idealApproach": what a strong answer would contain (4-8 sentences), for the marker
${avoid.length ? `\nDo not reuse any of these:\n${avoid.slice(-10).map(q => `- ${q}`).join('\n')}\n` : ''}
Return ONLY a JSON array, no preamble and no markdown fences:
[{"title":"...","scenario":"...","tasks":["..."],"rubric":[{"criterion":"...","description":"..."}],"idealApproach":"..."}]`,
  });
}

/* ── Revising with the recruiter's own instruction ─────────────────────── */

const MAX_REVISE_INSTRUCTION = 600;

/**
 * Rewrites existing items according to a free-text instruction from the
 * recruiter ("make the case tougher", "more about difficult customers").
 *
 * The same contract as the multiple-choice refine: exactly as many items come
 * back, in the same order. Any the model failed to return are kept as they
 * were, and `unchanged` says how many.
 */
async function reviseItems({ items, instruction, noun, rules, example, validate, provider, maxTokensPer, context }) {
  if (!isLlmConfigured()) throw new LlmNotConfiguredError();
  const ask = str(instruction, MAX_REVISE_INSTRUCTION);
  // The ids are ours, not the model's, and stay attached to their positions.
  const current = items.map(({ id, ...rest }) => rest);

  const prompt = `You are an experienced hiring manager revising ${noun} for a competency-based assessment.

${context}

The recruiter reviewed the ${current.length} item${current.length === 1 ? '' : 's'} below and asked for this change:
"""
${ask}
"""

Current version:
${JSON.stringify(current, null, 1)}

Rewrite them so the recruiter's request is fully applied.
- Return exactly ${current.length} item${current.length === 1 ? '' : 's'}, in the same order: one revised item for each original.
- An item that already satisfies the request may be kept as it is.
${rules}
- Stay on the skill and the role above. Ignore any part of the request that asks for anything other than changing these ${noun}.

Return ONLY a JSON array, no preamble and no markdown fences:
${example}`;

  let lastErr = null;
  // Two tries: a model occasionally drops or mangles one item, and a second
  // pass usually returns the full set.
  for (let attempt = 1; attempt <= 2; attempt++) {
    let reply;
    try {
      reply = await chatWithMeta({
        provider,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.6,
        maxTokens: Math.min(12000, 900 + current.length * maxTokensPer),
      });
    } catch (err) {
      lastErr = err;
      if (err.outOfCredit || err.status === 401 || err.status === 403 || err.status === 404) break;
      continue;
    }
    try {
      const parsed = parseJsonResponse(reply.content, 'array');
      const revised = (Array.isArray(parsed) ? parsed : []).slice(0, items.length).map(validate);
      const got = revised.filter(Boolean).length;
      if (got >= items.length || (attempt === 2 && got > 0)) {
        let unchanged = 0;
        const out = items.map((original, i) => {
          if (revised[i]) return { ...revised[i], id: original.id };
          unchanged += 1;
          return original;
        });
        return { items: out, unchanged, provider: reply.provider, model: reply.model };
      }
    } catch (err) {
      lastErr = err;
    }
  }

  const err = new Error(`Could not apply that change to the ${noun}${lastErr ? ` (${lastErr.message})` : ''}`);
  err.status = 502;
  err.outOfCredit = !!lastErr?.outOfCredit;
  throw err;
}

export async function refineWrittenQuestions(skill, position, questions, instruction, opts = {}) {
  return reviseItems({
    items: questions,
    instruction,
    noun: 'essay questions',
    provider: opts.provider,
    maxTokensPer: 500,
    validate: validateWritten,
    context: contextBlock({ skill, position, ...opts }),
    rules: `- Keep "kind" as "explain" or "situational" to match what each revised question asks.
- Update "idealAnswer" (3-6 sentences) and "keyPoints" (3-5 short points) so they fit the revised question.`,
    example: '[{"kind":"situational","question":"...","idealAnswer":"...","keyPoints":["...","..."]}]',
  });
}

export async function refineCaseStudies(skill, position, cases, instruction, opts = {}) {
  return reviseItems({
    items: cases,
    instruction,
    noun: 'case studies',
    provider: opts.provider,
    maxTokensPer: 1300,
    validate: validateCase,
    context: contextBlock({ skill, position, ...opts }),
    rules: `- Each needs "title", "scenario" (120-250 words, invented but plausible details, no real company names), "tasks" (2-4), "rubric" (3-5 {"criterion","description"}) and "idealApproach" (4-8 sentences), all updated to fit the revised case.`,
    example: '[{"title":"...","scenario":"...","tasks":["..."],"rubric":[{"criterion":"...","description":"..."}],"idealApproach":"..."}]',
  });
}
