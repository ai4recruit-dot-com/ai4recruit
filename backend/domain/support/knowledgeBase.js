// The support assistant behind the help widget.
//
// It lives on the public site, before any login, and answers the ordinary
// "how do I..." questions plus the ones about licences and trials.
//
// Two layers, on purpose:
//
//   1. A scripted layer that always works. Every answer about licences,
//      renewals and trials is written out here rather than generated,
//      because those answers have to be correct and identical every time, and
//      because the widget must still work when no AI provider is configured.
//   2. The configured model, given the same facts as context, for anything the
//      scripted layer does not cover.
//
// The model is never the authority on account state and is never handed a
// customer record. It can only restate what is in the knowledge base below.

import { env } from '../../config/env.js';
import { chat, isLlmConfigured } from '../../services/llm.js';
import { TRIAL_HOURS, DEFAULT_TRIAL_ROLE_LIMIT } from '../licence/licence.js';

/* ── What the assistant is allowed to know ───────────────────────────── */

export function knowledgeBase() {
  return `
PRODUCT
${env.brandName} generates role-specific technical assessments, runs them proctored in the
browser, and returns a score with the reasoning behind every answer. Recruiters create
assessments and invite candidates; candidates need no account, only the emailed link.
It also covers job openings, live video interviews, reports and offer letters.

LICENSING
- ${env.brandName} is licensed per company, for 12 months at a time. There is no
  self-serve checkout and no public price list.
- To buy or renew a licence, write to ${env.supportEmail}. Our team arranges it directly
  and the licence then runs for another 12 months. The Licence page in the dashboard shows
  the dates the licence runs from and to.
- Renewal reminders are emailed 30, 7 and 1 days before a licence ends.
- Every feature is included in a licence.

TRIAL
- A new account gets a ${TRIAL_HOURS}-hour trial covering up to ${DEFAULT_TRIAL_ROLE_LIMIT} assessments
  and ${DEFAULT_TRIAL_ROLE_LIMIT} job openings. A licence has no such limit.
- One trial per company: a trial already used from the same email, device or network is not
  granted again.

WHEN A LICENCE OR TRIAL ENDS
- Nothing is deleted and nobody is locked out. The account becomes read-only: the team can
  still sign in, open every assessment, result and report, and download them.
- What pauses is creating new assessments, sending invitations and scheduling interviews.
  Renewing the licence switches them back on straight away.

SIGN-IN PROBLEMS
- Forgotten password: use "Forgot password?" on the sign-in page. The link is
  valid for 10 minutes and works once. Asking for another one kills the
  previous link immediately, so always open the most recent email.
- "That email and password combination is not correct" means the credentials are wrong.

CANDIDATES
- Candidates get one link per assessment, verify their email with a one-time
  code, and can attempt an assessment once only.
- Proctoring is webcam snapshots and face checks, microphone sound-level checks
  that flag talking (audio is never recorded), plus tab-switch counting, in the
  browser. No plugin, no install.

INTERVIEWS
- Live interviews run in the browser over WebRTC. Both sides join from a link in
  their email; there is no account to create for the candidate.

DATA PROTECTION
- Candidate data is collected only for competency-based hiring, under India's DPDP Act.
  Personal data requests can be made from the Data requests page on the website.

SUPPORT
- Anything this assistant cannot answer should be left as a query through the
  widget, which reaches our team. Email: ${env.supportEmail}.
`.trim();
}

/* ── Scripted answers ────────────────────────────────────────────────── */

// Ordered: the first entry whose pattern matches wins, so the specific
// questions are matched before the general ones.
const SCRIPTED = [
  {
    id: 'read-only',
    pattern: /(read.?only|deactivat|suspend|block|paus|lock(ed)? out|can.?t (create|invite|add|make)|cannot (create|invite|add|make)|(create|invite).*(disabled|blocked|not work)|licen[cs]e.*(expire|end|laps)|(expired|ended|lapsed).*licen[cs]e)/i,
    reply:
      'When a licence or trial ends, the account becomes read-only. Nothing is deleted: you can still sign in, '
      + 'open every assessment, result and report, and download them.\n\n'
      + 'What pauses is creating new assessments, sending invitations and scheduling interviews. Renewing the '
      + `licence switches all of that back on straight away - write to ${env.supportEmail} and our team will help.`,
    suggestions: ['How do I renew my licence?', 'When does my licence end?', 'Leave a query for support'],
  },
  {
    id: 'renew',
    pattern: /(renew|extend|licen[cs]e|buy|purchase|quote|pricing|price|cost|how much|plan|subscription|upgrade|pay(ment)?|bank)/i,
    reply:
      `${env.brandName} is licensed per company for 12 months at a time, with every feature included. `
      + 'It is arranged directly with our team - there is no checkout.\n\n'
      + `To buy or renew, write to ${env.supportEmail} and the licence runs for another 12 months. `
      + 'The Licence page in your dashboard shows the dates it runs from and to. Reminders are sent 30, 7 and 1 days '
      + 'before a licence ends.',
    suggestions: ['What happens when a licence ends?', 'When does my licence end?', 'Leave a query for support'],
  },
  {
    id: 'trial',
    pattern: /(trial|free|demo|try)/i,
    reply:
      `A new account gets a ${TRIAL_HOURS}-hour trial covering up to ${DEFAULT_TRIAL_ROLE_LIMIT} assessments and ${DEFAULT_TRIAL_ROLE_LIMIT} job openings. `
      + 'When it ends, nothing is deleted - the account becomes read-only until it is licensed.\n\n'
      + `For a longer evaluation or a walkthrough, write to ${env.supportEmail}.`,
    suggestions: ['How do I buy a licence?', 'Leave a query for support'],
  },
  {
    id: 'password',
    pattern: /(forgot|reset|change).*(password)|password.*(forgot|reset|lost)/i,
    reply:
      'Use "Forgot password?" on the sign-in page. The reset link is valid for 10 minutes and can be used once; '
      + 'signing in happens automatically once the new password is set.\n\n'
      + 'If the reset email never arrives, the address may not have an account on it - for security the site gives '
      + 'the same response either way.',
    suggestions: ['Leave a query for support'],
  },
  {
    id: 'candidate-link',
    pattern: /(candidate|assessment|test).*(link|invite|email|open|start)|(link).*(not work|expired|invalid)/i,
    reply:
      'Candidates open the link from their invitation email, verify their address with a one-time code, and start. '
      + 'An assessment can be attempted once per email address.\n\n'
      + 'On a phone the link offers to open the mobile app if it is installed, and otherwise continues in the browser - '
      + 'either route reaches the same assessment.',
    suggestions: ['How does proctoring work?', 'Leave a query for support'],
  },
  {
    id: 'proctoring',
    pattern: /(proctor|webcam|camera|microphone|cheat|tab switch|monitor)/i,
    reply:
      'Proctoring runs entirely in the browser: email verification before the attempt, periodic webcam snapshots '
      + 'and face checks during it, a microphone check that flags talking (sound levels only - audio is never '
      + 'recorded), and a count of tab switches and copy/paste events.\n\n'
      + 'Nothing is installed and no verdict is produced - the report shows the counts and the snapshots, and a human '
      + 'decides what they mean.',
    suggestions: ['How do I buy a licence?', 'Leave a query for support'],
  },
];

/** The first scripted answer that matches, or null. */
export function scriptedAnswer(question) {
  const text = String(question || '');
  if (!text.trim()) return null;
  const hit = SCRIPTED.find(entry => entry.pattern.test(text));
  return hit ? { id: hit.id, reply: hit.reply, suggestions: hit.suggestions, source: 'scripted' } : null;
}

/** The chips the widget offers before anyone has typed anything. */
export const QUICK_TOPICS = [
  { id: 'renew', label: 'Buy or renew a licence' },
  { id: 'read-only', label: 'My licence has ended' },
  { id: 'trial', label: 'About the trial' },
  { id: 'password', label: 'I forgot my password' },
];

/* ── Model-backed answers ────────────────────────────────────────────── */

const SYSTEM_PROMPT = (accountLine) => `
You are the support assistant for ${env.brandName}, a technical hiring assessment product.

Answer only from the KNOWLEDGE BASE below. If the answer is not in it, say plainly that you
do not know and offer to pass the question to a human - do not guess, and never invent a
policy, price, refund, timeline or feature.

Rules you must not break:
- Licences are sold directly. Never quote a price; send buying and renewal questions to
  ${env.supportEmail}.
- An account whose licence or trial has ended is read-only, never locked or deleted.
- Never claim a licence was renewed unless the account line below says the licence is active.
- Never ask for a password, card number, OTP or any payment credential.
- Never state or guess the status of a specific account beyond what is given below.
- No more than about 120 words. Plain sentences, no markdown headings, no bullet symbols
  unless you are listing steps.
- Write in the language the user wrote in. If they write Hinglish, reply in Hinglish.

${accountLine}

KNOWLEDGE BASE
${knowledgeBase()}
`.trim();

/**
 * Answers a question with the configured model.
 *
 * `account` is only ever populated for a request that arrived with a valid
 * recruiter token - the public widget never gets to ask about someone else's
 * account, which would make this endpoint an account-status oracle.
 */
export async function modelAnswer(messages, { account = null } = {}) {
  if (!isLlmConfigured()) return null;

  const accountLine = account
    ? `THE SIGNED-IN USER'S ACCOUNT (verified, safe to reference): ${account.licenceKind || 'account'}, `
    + `${account.readOnly ? 'read-only' : 'active'}${account.statusReason ? ` (${account.statusReason})` : ''}`
    + `${account.endsAt ? `, ends ${new Date(account.endsAt).toDateString()}` : ''}.`
    : 'The person asking is not signed in. You do not know anything about their account; '
    + 'ask them to leave a query with their account email if the answer depends on it.';

  const reply = await chat({
    messages: [
      { role: 'system', content: SYSTEM_PROMPT(accountLine) },
      ...messages,
    ],
    model: env.supportBotModel || undefined,
    temperature: 0.2,
    maxTokens: 400,
    timeoutMs: 25_000,
    retries: 1,
  });

  const text = String(reply || '').trim();
  return text ? { reply: text, source: 'model' } : null;
}

/** Last resort when there is no script match and no model. */
export function fallbackAnswer() {
  return {
    reply:
      'I do not have an answer for that one. Leave your question here with an email address and an '
      + `operator will reply - or write to ${env.supportEmail} directly.`,
    suggestions: ['Leave a query for support'],
    source: 'fallback',
    escalate: true,
  };
}
