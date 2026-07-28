import { chat, parseJsonResponse, isLlmConfigured, activeProvider } from './lib/llm.js';
import { env } from './lib/env.js';

const DIMENSIONS = ['correctness', 'codeQuality', 'efficiency'];

function clampScore(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(10, Math.round(n * 10) / 10));
}

function text(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

/**
 * Deterministic fallback used when no model is configured or the review call
 * fails. Test results are objective, so a submission still gets a defensible
 * correctness score rather than blocking the candidate's whole submission.
 */
function fallbackScore(testResults, reason) {
  const total = testResults.length;
  const passed = testResults.filter(t => t.passed).length;
  const correctness = total > 0 ? clampScore((passed / total) * 10) : 0;

  return {
    correctness,
    codeQuality: null,
    efficiency: null,
    overall: correctness,
    feedback: `${passed} of ${total} tests passed. Automated code review was unavailable, so this score reflects test results only.`,
    strengths: '',
    improvements: '',
    reviewUnavailable: true,
    reviewError: reason,
  };
}

export async function scoreCode({ challenge, code, language, testResults = [] }) {
  const passedCount = testResults.filter(t => t.passed).length;
  const totalTests = testResults.length;

  if (!isLlmConfigured()) {
    return fallbackScore(testResults, 'No AI provider configured.');
  }

  const prompt = `You are a senior software engineer reviewing a code submission. Score it objectively.

CHALLENGE:
${challenge.title}

DESCRIPTION:
${challenge.description}

CANDIDATE'S SOLUTION (${language}):
\`\`\`${language}
${code}
\`\`\`

TEST RESULTS: ${passedCount}/${totalTests} tests passed
${testResults.map((t, i) => `Test ${i + 1}: ${t.passed ? 'PASS' : 'FAIL'} — Input: ${t.input} | Expected: ${t.expected} | Got: ${t.actual ?? 'error'}`).join('\n')}

Score this submission on 3 dimensions (0-10 each):
1. correctness — does it produce correct output for the test cases?
2. codeQuality — is it readable, well-structured, does it use good naming?
3. efficiency — is the time/space complexity reasonable?

Return ONLY valid JSON and nothing else. No preamble, no markdown fences.

{
  "correctness": 0,
  "codeQuality": 0,
  "efficiency": 0,
  "overall": 0,
  "feedback": "2-3 sentences of specific, actionable feedback for the candidate",
  "strengths": "what they did well, 1 sentence",
  "improvements": "what to improve, 1 sentence"
}`;

  let parsed;
  try {
    const content = await chat({
      messages: [{ role: 'user', content: prompt }],
      // Low temperature: the same submission should score the same way twice.
      temperature: 0.2,
      maxTokens: 1500,
      // Only Groq needs an explicit scoring-model name; Azure and OpenRouter
      // resolve their own default inside chat().
      model: activeProvider() === 'groq' ? env.groqModelScoring : undefined,
    });
    parsed = parseJsonResponse(content, 'object');
  } catch (err) {
    console.warn('[codeScorer] review unavailable:', err.message);
    return fallbackScore(testResults, err.message);
  }

  // Never return an unvalidated model number as a score. Anything out of range
  // is clamped, and `overall` is recomputed rather than trusted, so it always
  // agrees with the three dimensions shown next to it in the report.
  const scores = {};
  for (const key of DIMENSIONS) scores[key] = clampScore(parsed[key]);

  const weighted = clampScore(
    scores.correctness * 0.6 + scores.codeQuality * 0.2 + scores.efficiency * 0.2
  );

  return {
    ...scores,
    overall: weighted,
    feedback: text(parsed.feedback, `${passedCount} of ${totalTests} tests passed.`),
    strengths: text(parsed.strengths),
    improvements: text(parsed.improvements),
    reviewUnavailable: false,
  };
}

/** Model label reported in the AI disclosure document. */
export function scoringModelLabel() {
  return env.azureKey && env.azureEndpoint
    ? `${env.azureModel} (Azure OpenAI)`
    : `${env.groqModelScoring} (Groq)`;
}
