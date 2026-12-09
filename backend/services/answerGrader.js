import { chatWithMeta, parseJsonResponse, resolveProvider, supportsImages } from './llm.js';
import { POINTS_PER_ANSWER } from '../domain/assessment/competency.js';

/**
 * Marks free-text answers - written "Assess" questions and case studies -
 * against what the question's author said a good answer contains.
 *
 * Every number the model returns is clamped, and a case study's overall mark
 * is recomputed from its criteria rather than trusted, so the score in the
 * report always agrees with the breakdown printed next to it.
 */

const clamp = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(POINTS_PER_ANSWER, Math.round(n * 10) / 10));
};
const text = (v, max = 1200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const MIN_WORDS = 3;
const wordCount = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

const MARKER = `You are a fair, experienced assessor marking a candidate's answers in a hiring assessment.
Mark on substance: correctness, judgement, specificity and practicality. Do not reward length, buzzwords
or confident tone, and do not penalise plain language, minor grammar or spelling. An answer that is
off-topic, copied from the question or only restates it scores 0-2. Be consistent: the same answer must
get the same mark.`;

/**
 * Marks every written answer on one skill in a single model call.
 *
 * items: [{ question, kind, idealAnswer, keyPoints, answer }]
 * returns [{ score, feedback }] in the same order.
 */
export async function gradeWrittenAnswers({ skill, position, items, provider }) {
  const out = items.map(item => (wordCount(item.answer) < MIN_WORDS
    ? { score: 0, feedback: 'No answer was given.' }
    : null));
  const toMark = items.map((item, i) => ({ ...item, i })).filter((_, i) => !out[i]);
  if (!toMark.length) return { grades: out, provider: null, model: null };

  const prompt = `${MARKER}

Role: "${position}". Skill being assessed: "${skill}".
Mark each answer from 0 to ${POINTS_PER_ANSWER} against the ideal answer and key points.
${POINTS_PER_ANSWER} = covers the key points with sound, specific reasoning; 5 = partly right or vague; 0 = blank, wrong or irrelevant.
For situational questions also judge composure under pressure, prioritisation, ownership and how the
candidate treats other people.

${toMark.map((item, n) => `### Answer ${n + 1}
Question (${item.kind || 'situational'}): ${item.question}
Ideal answer: ${item.idealAnswer || '-'}
Key points: ${(item.keyPoints || []).join('; ') || '-'}
Candidate's answer:
"""
${String(item.answer).slice(0, 6000)}
"""`).join('\n\n')}

Return ONLY a JSON array with one entry per answer, in order, no preamble and no markdown fences:
[{"answer":1,"score":0,"feedback":"2 sentences: what was good and what was missing"}]`;

  const reply = await chatWithMeta({
    provider,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.1,
    maxTokens: 600 + toMark.length * 220,
    timeoutMs: 120_000,
    retries: 1,
  });
  const parsed = parseJsonResponse(reply.content, 'array');

  toMark.forEach((item, n) => {
    const entry = parsed.find(p => Number(p?.answer) === n + 1) || parsed[n] || {};
    out[item.i] = { score: clamp(entry.score), feedback: text(entry.feedback) || 'Marked by AI.' };
  });
  return { grades: out, provider: reply.provider, model: reply.model };
}

/** An answer given only as photos the AI in use cannot read: left for a person. */
function photosOnly(caseStudy) {
  return {
    score: 0,
    criteria: (caseStudy.rubric || []).map(r => ({ criterion: r.criterion, score: 0, comment: '' })),
    feedback: 'Answered with photos only, which this AI model cannot read. Look at the photos and set the marks yourself.',
    strengths: '',
    improvements: '',
    imagesRead: false,
    needsReview: true,
    provider: null,
    model: null,
  };
}

/**
 * Marks one case-study answer: the written response plus any photos the
 * candidate attached (a hand-drawn plan, a diagram). Photos go to the model
 * when it can read them; otherwise it is told they exist and marks the text.
 */
export async function gradeCaseAnswer({ skill, position, caseStudy, answer, images = [], provider: requested }) {
  const hasText = wordCount(answer) >= MIN_WORDS;
  if (!hasText && !images.length) {
    return {
      score: 0,
      criteria: (caseStudy.rubric || []).map(r => ({ criterion: r.criterion, score: 0, comment: 'Not answered.' })),
      feedback: 'No answer was given.',
      strengths: '',
      improvements: '',
      imagesRead: false,
      provider: null,
      model: null,
    };
  }

  const provider = await resolveProvider(requested);
  const canSee = images.length > 0 && supportsImages(provider);
  if (!hasText && !canSee) return photosOnly(caseStudy);
  const rubric = (caseStudy.rubric || []).map((r, i) => `${i + 1}. ${r.criterion}${r.description ? ` - ${r.description}` : ''}`).join('\n');

  const prompt = `${MARKER}

Role: "${position}". Skill being assessed: "${skill}".

CASE STUDY: ${caseStudy.title}
${caseStudy.scenario}

TASKS GIVEN TO THE CANDIDATE:
${(caseStudy.tasks || []).map((t, i) => `${i + 1}. ${t}`).join('\n')}

WHAT A STRONG ANSWER CONTAINS (for you, the marker):
${caseStudy.idealApproach || '-'}

MARKING CRITERIA (score each 0-${POINTS_PER_ANSWER}):
${rubric}

CANDIDATE'S WRITTEN ANSWER:
"""
${hasText ? String(answer).slice(0, 12000) : '(no written text - the answer is in the attached photos)'}
"""
${images.length
    ? (canSee
      ? `The candidate also attached ${images.length} photo(s) of their work, shown below. Read them and mark them as part of the answer.`
      : `The candidate also attached ${images.length} photo(s) that you cannot see. Mark the written text only, and say in "feedback" that the photos need a human look.`)
    : ''}

Return ONLY a JSON object, no preamble and no markdown fences:
{"criteria":[{"criterion":"...","score":0,"comment":"1 sentence"}],"feedback":"2-3 sentences overall","strengths":"1 sentence","improvements":"1 sentence"}`;

  const content = canSee
    ? [{ type: 'text', text: prompt }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))]
    : prompt;

  let reply;
  try {
    reply = await chatWithMeta({
      provider,
      messages: [{ role: 'user', content }],
      temperature: 0.1,
      maxTokens: 1500,
      timeoutMs: 150_000,
      retries: 1,
    });
  } catch (err) {
    // A model that turns out not to accept images is retried on the text, so
    // a photo never costs the candidate their whole mark.
    if (!canSee) throw err;
    if (!hasText) return photosOnly(caseStudy);
    return gradeCaseAnswer({ skill, position, caseStudy, answer, images: [], provider }).then(r => ({
      ...r,
      feedback: `${r.feedback} The attached photos could not be read by the AI - review them yourself.`.trim(),
    }));
  }

  const parsed = parseJsonResponse(reply.content, 'object');
  const given = Array.isArray(parsed?.criteria) ? parsed.criteria : [];
  const criteria = (caseStudy.rubric || []).map((r, i) => {
    const hit = given.find(g => String(g?.criterion || '').toLowerCase() === r.criterion.toLowerCase()) || given[i] || {};
    return { criterion: r.criterion, score: clamp(hit.score), comment: text(hit.comment, 400) };
  });
  const score = criteria.length
    ? Math.round((criteria.reduce((s, c) => s + c.score, 0) / criteria.length) * 10) / 10
    : 0;

  return {
    score,
    criteria,
    feedback: text(parsed?.feedback) || 'Marked by AI.',
    strengths: text(parsed?.strengths, 400),
    improvements: text(parsed?.improvements, 400),
    imagesRead: canSee,
    provider: reply.provider,
    model: reply.model,
  };
}
