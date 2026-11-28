// The support assistant behind the help widget.
//
// It exists mainly for one situation: a recruiter whose account has been
// deactivated for non-payment cannot sign in, so there is no screen left to
// explain what happened. The widget lives on the public site, before any login,
// and answers exactly that question - plus the ordinary "how do I…" ones.
//
// Two layers, on purpose:
//
//   1. A scripted layer that always works. Every answer about activation,
//      billing and suspension is written out here rather than generated,
//      because those answers have to be correct and identical every time, and
//      because the widget must still work when no AI provider is configured.
//   2. The configured model, given the same facts as context, for anything the
//      scripted layer does not cover.
//
// The model is never the authority on account state and is never handed a
// customer record. It can only restate what is in the knowledge base below.

import { env, primaryFrontendUrl } from '../../config/env.js';
import { chat, isLlmConfigured } from '../../services/llm.js';
import { PLANS } from '../billing/plans.js';

/* ── What the assistant is allowed to know ───────────────────────────── */

function planLines() {
  return Object.values(PLANS).map((p) => {
    const price = p.amount === 0 ? 'free' : `₹${(p.amount / 100).toLocaleString('en-IN')} per month`;
    const assessments = p.assessmentQuota === Infinity
      ? 'unlimited assessments'
      : `${p.assessmentQuota} assessments (lifetime, on the free plan)`;
    const candidates = p.candidatesPerMonth === Infinity
      ? 'unlimited candidate invitations'
      : `${p.candidatesPerMonth} candidate invitations per month`;
    return `- ${p.name} (${p.id}): ${price}. ${assessments}; ${candidates}. Features: ${p.features.join(', ')}.`;
  }).join('\n');
}

export function knowledgeBase() {
  return `
PRODUCT
${env.brandName} generates role-specific technical assessments, runs them proctored in the
browser, and returns a score with the reasoning behind every answer. Recruiters create
assessments and invite candidates; candidates need no account, only the emailed link.

PLANS
${planLines()}

BILLING
- Payment is taken through Razorpay. Paid plans are billed monthly.
- A paid plan runs for ${env.planCycleDays} days from the payment date.
- Every captured payment produces a numbered invoice, emailed immediately and
  also listed on the recruiter's billing page in the dashboard.
- Invoices can be downloaded as PDF from the billing page at any time.

ACCOUNT DEACTIVATION AND ACTIVATION
- If a subscription payment is not made, the plan expires at the end of the paid
  period. There is then a grace period of ${env.planGraceDays} days.
- When the grace period ends, the account is deactivated. A deactivated account
  cannot sign in and existing sessions stop working immediately.
- An administrator can also deactivate an account manually at any time.
- REACTIVATION: A deactivated customer can restore access by choosing a paid plan
  and completing payment on the Pricing page: ${env.frontendUrl}/pricing.
- After successful payment, the subscription is renewed and the account is restored
  according to the billing system.
- If payment succeeds but the account is not restored, contact support at
  ${env.supportEmail}.
- Free accounts are never deactivated for non-payment.

SIGN-IN PROBLEMS
- Forgotten password: use "Forgot password?" on the sign-in page. The link is
  valid for 10 minutes and works once. Asking for another one kills the
  previous link immediately, so always open the most recent email.
- "That email and password combination is not correct" means the credentials are
  wrong, not that the account is suspended.
- A message naming a deactivated account means exactly that: contact support.

CANDIDATES
- Candidates get one link per assessment, verify their email with a one-time
  code, and can attempt an assessment once only.
- Proctoring is webcam snapshots and face checks, microphone sound-level checks
  that flag talking (audio is never recorded), plus tab-switch counting, in the
  browser. No plugin, no install.

INTERVIEWS
- Live interviews run in the browser over WebRTC. Both sides join from a link in
  their email; there is no account to create for the candidate.

SUPPORT
- Anything this assistant cannot answer should be left as a query through the
  widget, which reaches an operator. Support email: ${env.supportEmail}.
`.trim();
}

/* ── Scripted answers ────────────────────────────────────────────────── */

// Ordered: the first entry whose pattern matches wins, so the specific
// suspension questions are matched before the general billing ones.
const SCRIPTED = [
  {
    id: 'reactivate',
    pattern: /(reactivat|re-activat|activate my|account.*(disabled|deactivat|inactive|suspend|block)|(disabled|deactivat|inactive|suspend|block).*account|can.?t (log|sign) ?in.*(pay|due|overdue|suspend|inactive))/i,
    reply:
      'Your account was deactivated because the subscription remained unpaid after the grace period.\n\n'
      + `To restore access, choose a paid plan and complete the payment\n\n`
      + 'Once the payment is successfully processed, your subscription can be restored. '
      + `If payment succeeds but access is not restored, contact ${env.supportEmail}.`,
    suggestions: ['Go to pricing', 'Why was my account deactivated?', 'Leave a query for support'],
  },
  {
    id: 'why-deactivated',
    pattern: /(why.*(deactivat|suspend|inactive|disabled))|(grace period)|(payment.*(overdue|missed|failed|not done))/i,
    reply:
      `Paid plans run for ${env.planCycleDays} days from the payment date. If the renewal is not paid, `
      + `the plan expires and a ${env.planGraceDays}-day grace period starts - during it the account still works normally `
      + 'and reminder emails go out.\n\n'
      + 'When the grace period ends without payment, the account is deactivated: sign-in is refused and any '
      + 'session already open stops working. Free accounts are never deactivated for non-payment.',
    suggestions: ['How do I get reactivated?', 'Where are my invoices?'],
  },
  {
    id: 'invoice',
    pattern: /(invoice|receipt|gst|tax|bill(ing)? (document|copy)|proof of payment)/i,
    reply:
      'An invoice is emailed automatically the moment a payment is captured, with the PDF attached.\n\n'
      + 'Every invoice for the account is also listed under Billing in the dashboard, where each one can be '
      + 'downloaded again as a PDF. If a payment went through but no invoice arrived, check the spam folder '
      + 'first, then leave a query here with the payment reference.',
    suggestions: ['I paid but nothing happened', 'What plans are available?'],
  },
  {
    id: 'paid-not-applied',
    pattern: /(paid|payment).*(not|didn.?t|hasn.?t|no).*(upgrade|apply|reflect|work|change)|money (deducted|debited)/i,
    reply:
      'If money left your account but the plan did not change, the payment almost certainly reached us - '
      + 'the confirmation step just did not finish, usually because the tab was closed too early.\n\n'
      + 'The gateway webhook normally settles this within a few minutes on its own. If it has been longer than '
      + 'that, leave a query here with the Razorpay payment id (it starts with pay_) and the account email, and '
      + 'an operator will apply it manually.',
    suggestions: ['Where are my invoices?', 'Leave a query for support'],
  },
  {
    id: 'plans',
    pattern: /(plan|pricing|price|cost|upgrade|how much|subscription)/i,
    reply:
      `Current plans:\n\n${planLines()}\n\n`
      + 'Upgrades are paid through Razorpay and take effect immediately. Downgrading back to the free plan is '
      + 'refused once all free assessments have been used, because there would be no allowance left to return to.',
    suggestions: ['Where are my invoices?', 'How does billing work?'],
  },
  {
    id: 'password',
    pattern: /(forgot|reset|change).*(password)|password.*(forgot|reset|lost)/i,
    reply:
      'Use "Forgot password?" on the sign-in page. The reset link is valid for 10 minutes and can be used once; '
      + 'signing in happens automatically once the new password is set.\n\n'
      + 'If the reset email never arrives, the address may not have an account on it - for security the site gives '
      + 'the same response either way.',
    suggestions: ['My account says it is deactivated', 'Leave a query for support'],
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
    suggestions: ['What plans are available?', 'Leave a query for support'],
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
  { id: 'reactivate', label: 'My account is deactivated' },
  { id: 'why-deactivated', label: 'Why was I deactivated?' },
  { id: 'invoice', label: 'Where are my invoices?' },
  { id: 'plans', label: 'Plans and pricing' },
  { id: 'password', label: 'I forgot my password' },
];

/* ── Model-backed answers ────────────────────────────────────────────── */

const SYSTEM_PROMPT = (accountLine) => `
You are the support assistant for ${env.brandName}, a technical hiring assessment product.

Answer only from the KNOWLEDGE BASE below. If the answer is not in it, say plainly that you
do not know and offer to pass the question to a human - do not guess, and never invent a
policy, price, refund, timeline or feature.

Rules you must not break:
- A deactivated customer may restore access by choosing a paid plan and completing
  payment on the Pricing page. You may direct them to the Pricing page.
- Never claim payment succeeded unless the user provides that information.
- Never ask for a password, card number, OTP or any payment credential.
- Never state or guess the status of a specific account beyond what is given below.
- Never ask for a password, card number, OTP or any payment credential.
- No more than about 120 words. Plain sentences, no markdown headings, no bullet symbols
  unless you are listing plans.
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
    ? `THE SIGNED-IN USER'S ACCOUNT (verified, safe to reference): plan ${account.plan}, `
    + `status ${account.accountStatus}${account.statusReason ? ` (${account.statusReason})` : ''}`
    + `${account.renewsAt ? `, renews ${new Date(account.renewsAt).toDateString()}` : ''}.`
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
