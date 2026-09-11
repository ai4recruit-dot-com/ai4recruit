/*
 * The scheduled-window, spreadsheet-invite, fixed-question, answer-key and
 * report-sending work.
 *
 *   node backend/tests/features.test.mjs
 *   npm run test:features          (from the repo root)
 *
 * What each group is actually protecting:
 *
 *   window      a sitting that opens and closes, and an attempt still running
 *               at the close being finalised rather than abandoned or extended
 *   questions   every candidate getting the same paper, which is the whole
 *               reason a single answer key means anything
 *   rows        a spreadsheet where name and email are both required, reported
 *               per row so a recruiter can fix the file rather than guess
 *   quota       a bulk upload being admitted or refused as one, never half-sent
 *   plan        the four new features being refused on the free plan, by
 *               feature rather than by rank
 *   reports     a scored report rendering to a buffer for an email attachment
 *
 * Runs against an in-memory store except where atomicity is the thing under
 * test — a race against a fake Redis only tests the fake.
 */
import 'dotenv/config';

// Before the mailer is imported by anything: this suite drives invitation and
// report sending, and must never post a real message.
delete process.env.RESEND_API_KEY;

import { memoryStore, chainOf, callChain, makeReq, RUN } from './lib/harness.mjs';

/* ── Tiny harness ────────────────────────────────────────────────────── */
const results = [];
let currentGroup = '';
const group = (name) => { currentGroup = name; };
const check = (label, pass, detail = '') =>
  results.push({ group: currentGroup, label, pass: !!pass, detail });

const { store, redis } = await import('../store.js');

// Captured before the in-memory store takes over. The bulk-quota group below
// needs the real, Redis-backed refund — atomicity is the thing under test
// there, and the harness replaces refundQuota with a no-op.
const realRefundQuota = store.refundQuota.bind(store);

const { db } = memoryStore(store);
const cleanup = [];

const {
  normalizeWindow, windowState, windowAccessError, isWindowClosed, closeOutSession,
} = await import('../lib/assessmentWindow.js');
const { reviewCandidateRows } = await import('../lib/candidateRows.js');
const { plansWithFeature, hasFeature, PLANS } = await import('../lib/plans.js');
const { requireFeature } = await import('../middleware/plan.js');
const { renderReportBuffer, reportFileName } = await import('../routes/report.js');

const minutes = (n) => n * 60_000;
const iso = (ms) => new Date(Date.now() + ms).toISOString();

/* ══ Window: what it accepts ═════════════════════════════════════════ */
group('Window — validation');

check('no window at all is fine', normalizeWindow(null) === null);
check('an empty pair is no window', normalizeWindow({ opensAt: '', closesAt: '' }) === null);

const halfWindow = (() => {
  try { normalizeWindow({ opensAt: iso(minutes(10)) }); return null; }
  catch (err) { return err; }
})();
check('half a window is refused', !!halfWindow, halfWindow?.message || 'accepted, which it should not be');

const backwards = (() => {
  try { normalizeWindow({ opensAt: iso(minutes(60)), closesAt: iso(minutes(10)) }); return null; }
  catch (err) { return err; }
})();
check('an end before its start is refused', !!backwards, backwards?.message || 'accepted');

const past = (() => {
  try { normalizeWindow({ opensAt: iso(-minutes(120)), closesAt: iso(-minutes(60)) }); return null; }
  catch (err) { return err; }
})();
check('a window that has already closed is refused', !!past, past?.message || 'accepted');

const good = normalizeWindow({ opensAt: iso(minutes(10)), closesAt: iso(minutes(70)) });
check('a sensible window is stored as two instants', !!good?.opensAt && !!good?.closesAt);

/* ══ Window: where "now" sits ════════════════════════════════════════ */
group('Window — state');

const before = { window: { opensAt: iso(minutes(10)), closesAt: iso(minutes(70)) } };
const open = { window: { opensAt: iso(-minutes(10)), closesAt: iso(minutes(50)) } };
const shut = { window: { opensAt: iso(-minutes(120)), closesAt: iso(-minutes(60)) } };
const none = {};

check('no window reads as "none", not as closed', windowState(none).state === 'none');
check('before the start reads as "before"', windowState(before).state === 'before');
check('inside reads as "open"', windowState(open).state === 'open');
check('after the end reads as "closed"', windowState(shut).state === 'closed');
check('an unscheduled assessment is never closed', isWindowClosed(none) === false);
check('a closed one is closed', isWindowClosed(shut) === true);

const early = windowAccessError(before);
check('arriving early is 425 and carries the opening time',
  early?.status === 425 && early.code === 'WINDOW_NOT_OPEN' && !!early.opensAt,
  `${early?.status} ${early?.code}`);

const late = windowAccessError(shut);
check('arriving late is 410 and final',
  late?.status === 410 && late.code === 'WINDOW_CLOSED',
  `${late?.status} ${late?.code}`);

check('an open window refuses nobody', windowAccessError(open) === null);
check('no window refuses nobody', windowAccessError(none) === null);

/* ══ Window: finalising an attempt ═══════════════════════════════════ */
group('Window — auto-submit');

const midAttempt = {
  status: 'in-progress',
  totalScore: 6,
  totalPossible: 10,
  topicResults: [{ topicIndex: 0, topicName: 'Node', score: 6, total: 10 }],
};
const changed = closeOutSession(midAttempt, shut.window.closesAt);

check('closing finalises the attempt', changed && midAttempt.status === 'completed');
check('it is marked as ended by the window, not as a normal finish', midAttempt.closedByWindow === true);
check('the answered topic keeps its score', midAttempt.totalScore === 6 && midAttempt.totalPossible === 10);
check('the topic never reached is absent, not scored zero',
  midAttempt.topicResults.length === 1,
  `${midAttempt.topicResults.length} topic result(s)`);
check('the recorded end is the scheduled close, not when we noticed',
  midAttempt.windowClosedAt === shut.window.closesAt);

const finished = { status: 'completed', completedAt: '2026-01-01T00:00:00.000Z' };
check('an already-completed attempt is left alone', closeOutSession(finished, null) === false);

/* ══ Same questions for everyone ═════════════════════════════════════ */
group('Questions — the same paper for everyone');

const candidate = (await import('../routes/candidate.js')).default;
const startChain = chainOf(candidate, 'post', '/:id/sessions');

async function startFor(assessment, email) {
  db.assessments.set(assessment.id, assessment);
  await store.markVerified(email, assessment.id);
  return callChain(startChain, makeReq({
    params: { id: assessment.id }, body: { candidateEmail: email },
  }));
}

const tenSets = (id) => ({
  id,
  recruiterId: 'r@example.com',
  position: 'Dev',
  expiresAt: null,
  setCount: 10,
  sessions: [],
  invites: [],
  topics: [{
    name: 'Node', type: 'mcq', timePerQuestion: 60, setCount: 10,
    questionSets: Array.from({ length: 10 }, (_, s) => [
      { id: 1, question: `set ${s} q1`, options: ['a', 'b'], correct: s % 2 },
    ]),
  }],
});

// Ten candidates, one assessment, no variation asked for.
const fixed = tenSets(`fixed-${RUN}`);
fixed.invites = Array.from({ length: 10 }, (_, i) => ({ candidateEmail: `c${i}@example.com` }));
for (let i = 0; i < 10; i += 1) {
  // eslint-disable-next-line no-await-in-loop
  await startFor(fixed, `c${i}@example.com`);
}
const assigned = new Set((db.assessments.get(fixed.id).sessions || []).map(s => s.setIndex));
check('ten candidates all sit set 0',
  assigned.size === 1 && assigned.has(0),
  `sets handed out: ${[...assigned].join(', ') || 'none'}`);

// The same, with variation deliberately switched on.
const varied = tenSets(`varied-${RUN}`);
varied.varyQuestions = true;
varied.invites = Array.from({ length: 12 }, (_, i) => ({ candidateEmail: `v${i}@example.com` }));
for (let i = 0; i < 12; i += 1) {
  // eslint-disable-next-line no-await-in-loop
  await startFor(varied, `v${i}@example.com`);
}
const variedSets = new Set((db.assessments.get(varied.id).sessions || []).map(s => s.setIndex));
check('with variation on, candidates are spread across sets',
  variedSets.size > 1,
  `${variedSets.size} distinct set(s) across 12 candidates`);

// An assessment made before the option existed carries no flag at all.
const legacy = tenSets(`legacy-${RUN}`);
delete legacy.varyQuestions;
legacy.invites = [{ candidateEmail: 'old@example.com' }];
await startFor(legacy, 'old@example.com');
check('an assessment predating the option reads as "same for everyone"',
  db.assessments.get(legacy.id).sessions[0].setIndex === 0);

/* ══ The set already written on an old session is overridden ═════════ */
group('Questions — a session carrying an old random set');

// The case that was still broken after the first attempt at this: candidates
// who had already started, or who started before the assessment became a
// single paper, kept whichever set was written onto their session. Two people
// on one assessment still answered different questions. The assessment decides
// now, so a stale setIndex on the session changes nothing.
const stale = tenSets(`stale-${RUN}`);
stale.invites = [{ candidateEmail: 'stale@example.com' }];
stale.sessions = [{
  id: 'stale-session',
  candidateEmail: 'stale@example.com',
  candidateName: 'Stale',
  status: 'in-progress',
  setIndex: 7,                       // handed out by the old random assignment
  currentTopicIndex: 0,
  topicResults: [],
  startedAt: new Date().toISOString(),
}];
db.assessments.set(stale.id, stale);

const { signCandidateToken } = await import('../middleware/auth.js');
const questionsChain = chainOf(candidate, 'get', '/:id/sessions/:sessionId/topics/:topicIndex/questions');

const served = await callChain(questionsChain, makeReq({
  params: { id: stale.id, sessionId: 'stale-session', topicIndex: '0' },
  headers: {
    authorization: `Bearer ${signCandidateToken({
      assessmentId: stale.id, sessionId: 'stale-session', email: 'stale@example.com',
    })}`,
  },
}));

check('a session still holding setIndex 7 is served set 0',
  served.body?.questions?.[0]?.question === 'set 0 q1',
  `served: ${served.body?.questions?.[0]?.question || `HTTP ${served.status}`}`);

// And with variation deliberately on, the stored set is honoured — that is the
// case it was written for.
const staleVaried = tenSets(`stale-varied-${RUN}`);
staleVaried.varyQuestions = true;
staleVaried.invites = [{ candidateEmail: 'sv@example.com' }];
staleVaried.sessions = [{
  ...stale.sessions[0], id: 'sv-session', candidateEmail: 'sv@example.com',
}];
db.assessments.set(staleVaried.id, staleVaried);

const servedVaried = await callChain(questionsChain, makeReq({
  params: { id: staleVaried.id, sessionId: 'sv-session', topicIndex: '0' },
  headers: {
    authorization: `Bearer ${signCandidateToken({
      assessmentId: staleVaried.id, sessionId: 'sv-session', email: 'sv@example.com',
    })}`,
  },
}));

check('with variation on, the set written on the session is still honoured',
  servedVaried.body?.questions?.[0]?.question === 'set 7 q1',
  `served: ${servedVaried.body?.questions?.[0]?.question || `HTTP ${servedVaried.status}`}`);

/* ══ What actually gets stored ═══════════════════════════════════════ */
group('Questions — one paper means one set on disk');

// The coding path builds from the local challenge bank, so this exercises the
// set-count decision without asking the model for anything.
const { buildTopics, NUM_SETS } = await import('../routes/recruiter.js');
const codeTopic = [{ name: 'JavaScript', type: 'code', challengeCount: 2 }];

const onePaper = await buildTopics(codeTopic, 'Dev', {}, { varyQuestions: false });
check('a single-paper assessment stores exactly one set',
  onePaper[0].challengeSets.length === 1 && onePaper[0].setCount === 1,
  `${onePaper[0].challengeSets.length} set(s), setCount ${onePaper[0].setCount}`);

const manyPapers = await buildTopics(codeTopic, 'Dev', {}, { varyQuestions: true });
check('asking for variation stores the full spread',
  manyPapers[0].challengeSets.length === NUM_SETS && manyPapers[0].setCount === NUM_SETS,
  `${manyPapers[0].challengeSets.length} set(s), setCount ${manyPapers[0].setCount}`);

const byDefault = await buildTopics(codeTopic, 'Dev', {});
check('with nothing passed it defaults to one set', byDefault[0].challengeSets.length === 1);

/* ══ Window blocks a start ═══════════════════════════════════════════ */
group('Window — starting an attempt');

const scheduled = tenSets(`sched-${RUN}`);
scheduled.invites = [{ candidateEmail: 'early@example.com' }];
scheduled.window = { opensAt: iso(minutes(30)), closesAt: iso(minutes(90)) };
const tooEarly = await startFor(scheduled, 'early@example.com');
check('starting before the window opens is refused',
  tooEarly.status === 425 && tooEarly.body?.code === 'WINDOW_NOT_OPEN',
  `HTTP ${tooEarly.status} ${tooEarly.body?.code || ''}`);

const ended = tenSets(`ended-${RUN}`);
ended.invites = [{ candidateEmail: 'late@example.com' }];
ended.window = { opensAt: iso(-minutes(120)), closesAt: iso(-minutes(60)) };
const tooLate = await startFor(ended, 'late@example.com');
check('starting after it closes is refused',
  tooLate.status === 410 && tooLate.body?.code === 'WINDOW_CLOSED',
  `HTTP ${tooLate.status} ${tooLate.body?.code || ''}`);

const live = tenSets(`live-${RUN}`);
live.invites = [{ candidateEmail: 'ontime@example.com' }];
live.window = { opensAt: iso(-minutes(5)), closesAt: iso(minutes(55)) };
const onTime = await startFor(live, 'ontime@example.com');
check('starting inside the window works', onTime.status === 201 || onTime.status === 200,
  `HTTP ${onTime.status}`);

/* ══ Spreadsheet rows ════════════════════════════════════════════════ */
group('Spreadsheet — name and email are both required');

const reviewed = reviewCandidateRows([
  { name: 'Asha Menon', email: 'asha@example.com' },
  { name: '', email: 'noname@example.com' },
  { name: 'No Email', email: '' },
  { name: 'Bad Address', email: 'not-an-email' },
  { name: 'Asha Again', email: 'ASHA@example.com' },
  { name: 'Already In', email: 'existing@example.com' },
  { name: '', email: '' },
  { name: 'Rahul Verma', email: 'rahul@example.com' },
], new Set(['existing@example.com']));

check('good rows are kept', reviewed.valid.length === 2,
  reviewed.valid.map(v => v.email).join(', '));
check('a row with no name is rejected',
  reviewed.rejected.some(r => r.email === 'noname@example.com' && /name/i.test(r.reason)));
check('a row with no email is rejected',
  reviewed.rejected.some(r => r.name === 'No Email' && /email/i.test(r.reason)));
check('a malformed address is rejected',
  reviewed.rejected.some(r => r.email === 'not-an-email'));
check('the same address twice in one file is a duplicate, not an error',
  reviewed.duplicates.some(r => r.email === 'asha@example.com'));
check('someone already invited is skipped rather than failed',
  reviewed.duplicates.some(r => r.email === 'existing@example.com'));
check('a blank trailing line is ignored entirely',
  reviewed.valid.length + reviewed.rejected.length + reviewed.duplicates.length === 7);
check('every problem row carries its line number',
  [...reviewed.rejected, ...reviewed.duplicates].every(r => Number.isInteger(r.row)));
check('header row counted, so the first data row is line 2',
  reviewed.valid[0]?.row === 2, `first valid row reported as line ${reviewed.valid[0]?.row}`);

const alternate = reviewCandidateRows([
  { Name: 'Capitalised Header', Email: 'caps@example.com' },
  { candidateName: 'Api Shape', candidateEmail: 'api@example.com' },
]);
check('the columns are recognised however they are spelled', alternate.valid.length === 2);

/* ══ Bulk quota is all-or-nothing ════════════════════════════════════ */
group('Bulk invite — the allowance is reserved as one');

// Real Redis: reserving several units atomically is the point, and a fake
// store would only prove the fake can count.
const quotaEmail = `__features_${RUN}__@ai4sees.invalid`;
cleanup.push(`user:${quotaEmail}`);

const { candidateAllowance, currentPeriod } = await import('../lib/plans.js');
const period = currentPeriod();

// Growth allows 50 a month; this account has spent 45 of them.
await redis.set(`user:${quotaEmail}`, {
  email: quotaEmail, name: 'Bulk Test', plan: 'growth',
  usage: { candidatePeriod: period, candidatesInPeriod: 45 },
});

const overBudget = await store.reserveQuota(
  quotaEmail, 'candidate', (u) => candidateAllowance(u).limit, period, 20,
);
check('20 rows against 5 remaining reserves nothing',
  overBudget.ok === false && overBudget.remaining === 5,
  `ok=${overBudget.ok} remaining=${overBudget.remaining}`);

const afterRefusal = await redis.get(`user:${quotaEmail}`);
check('a refused batch spends none of the allowance',
  afterRefusal.usage.candidatesInPeriod === 45,
  `counter at ${afterRefusal.usage.candidatesInPeriod}`);

const withinBudget = await store.reserveQuota(
  quotaEmail, 'candidate', (u) => candidateAllowance(u).limit, period, 5,
);
check('exactly the remaining 5 is allowed',
  withinBudget.ok === true && withinBudget.remaining === 0,
  `ok=${withinBudget.ok} remaining=${withinBudget.remaining}`);

const afterSpend = await redis.get(`user:${quotaEmail}`);
check('all five are spent in one write',
  afterSpend.usage.candidatesInPeriod === 50,
  `counter at ${afterSpend.usage.candidatesInPeriod}`);

await realRefundQuota(quotaEmail, 'candidate', period, 3);
const afterRefund = await redis.get(`user:${quotaEmail}`);
check('rows that never became an invitation are refunded',
  afterRefund.usage.candidatesInPeriod === 47,
  `counter at ${afterRefund.usage.candidatesInPeriod}`);

/* ══ Plan gating ═════════════════════════════════════════════════════ */
group('Plans — the new features are paid');

const NEW_FEATURES = ['bulk-invite', 'timed-window', 'answer-key', 'bulk-report'];

for (const feature of NEW_FEATURES) {
  check(`free does not include ${feature}`, !PLANS.free.features.includes(feature));
  check(`growth includes ${feature}`, PLANS.growth.features.includes(feature));
  check(`enterprise includes ${feature}`, PLANS.scale.features.includes(feature));
}

check('the free plan keeps everything it already had',
  ['mcq', 'proctoring', 'email-invite'].every(f => PLANS.free.features.includes(f)));

check('an upgrade path is named, cheapest first',
  plansWithFeature('bulk-invite').map(p => p.id).join(',') === 'growth,scale',
  plansWithFeature('bulk-invite').map(p => p.id).join(','));

check('hasFeature reads the account, not the request',
  hasFeature({ plan: 'growth' }, 'answer-key') && !hasFeature({ plan: 'free' }, 'answer-key'));

// The middleware itself, on an account the store will answer for.
const freeUser = { email: 'free@example.com', plan: 'free', name: 'Free' };
const growthUser = { email: 'growth@example.com', plan: 'growth', name: 'Growth' };
db.users.set(freeUser.email, freeUser);
db.users.set(growthUser.email, growthUser);

async function runGate(user, feature) {
  const mw = requireFeature(feature);
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      json(body) { resolve({ status: this.statusCode, body }); return this; },
    };
    mw(makeReq({ user }), res, () => resolve({ status: 200, body: null }));
  });
}

const refused = await runGate(freeUser, 'bulk-invite');
check('a free account is refused with 403 and a code',
  refused.status === 403 && refused.body?.code === 'FEATURE_NOT_IN_PLAN',
  `HTTP ${refused.status} ${refused.body?.code || ''}`);
check('the refusal names where to get it',
  /Growth/.test(refused.body?.error || '') && refused.body?.requiredPlan === 'growth',
  refused.body?.error || '');
check('and points at the pricing page', refused.body?.upgradeUrl === '/pricing');

const allowed = await runGate(growthUser, 'bulk-invite');
check('a Growth account passes through', allowed.status === 200 && allowed.body === null);

/* ══ Reports render for attachment ═══════════════════════════════════ */
group('Reports — rendering for email');

const reportAssessment = { position: 'Backend Engineer', passingScore: 60, topics: [{ name: 'Node', type: 'mcq' }] };
const reportSession = {
  id: 's1', candidateName: 'Asha Menon', candidateEmail: 'asha@example.com',
  status: 'completed', completedAt: new Date().toISOString(),
  totalScore: 7, totalPossible: 10,
  topicResults: [{ topicIndex: 0, topicName: 'Node', type: 'mcq', score: 7, total: 10, results: [] }],
  proctoring: { enabled: true, snapshots: [], events: [], tabSwitches: 2 },
};

const pdf = await renderReportBuffer(reportAssessment, reportSession);
check('a report renders to a buffer', Buffer.isBuffer(pdf) && pdf.length > 500, `${pdf.length} bytes`);
check('it really is a PDF', pdf.subarray(0, 5).toString() === '%PDF-');
check('the filename is safe to put in a header',
  reportFileName(reportSession) === 'Asha_Menon_report.pdf',
  reportFileName(reportSession));
check('a nameless candidate still gets a filename',
  reportFileName({}) === 'candidate_report.pdf', reportFileName({}));

/* ── Clean up ────────────────────────────────────────────────────────── */
let cleaned = 0;
for (const key of cleanup) {
  try { await redis.del(key); cleaned += 1; } catch { /* already gone */ }
}
check('test keys cleaned up', cleaned === cleanup.length, `${cleaned}/${cleanup.length}`);

/* ── Report ──────────────────────────────────────────────────────────── */
const pass = results.filter(r => r.pass).length;
const lines = [];
let last = '';
for (const r of results) {
  if (r.group !== last) { lines.push(`\n── ${r.group} ──`); last = r.group; }
  lines.push(`${r.pass ? 'PASS' : 'FAIL'}  ${r.label}${r.detail ? `  -> ${r.detail}` : ''}`);
}
lines.push(`\n${pass}/${results.length} passed`);

const out = lines.join('\n');
console.log(out);
process.exit(pass === results.length ? 0 : 1);
