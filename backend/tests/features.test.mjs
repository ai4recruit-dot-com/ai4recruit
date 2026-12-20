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
 * test - a race against a fake Redis only tests the fake.
 */
import 'dotenv/config';

// Before the mailer is imported by anything: this suite drives invitation and
// report sending, and must never post a real message.
delete process.env.RESEND_API_KEY;

import { memoryStore, chainOf, callChain, makeReq, RUN } from './helpers/harness.mjs';

/* ── Tiny harness ────────────────────────────────────────────────────── */
const results = [];
let currentGroup = '';
const group = (name) => { currentGroup = name; };
const check = (label, pass, detail = '') =>
  results.push({ group: currentGroup, label, pass: !!pass, detail });

const { store, redis } = await import('../data/store.js');

// Captured before the in-memory store takes over. The bulk-quota group below
// needs the real, Redis-backed refund - atomicity is the thing under test
// there, and the harness replaces refundQuota with a no-op.
const realRefundQuota = store.refundQuota.bind(store);

const { db } = memoryStore(store);
const cleanup = [];

const {
  normalizeWindow, windowState, windowAccessError, isWindowClosed, closeOutSession,
} = await import('../domain/assessment/assessmentWindow.js');
const { reviewCandidateRows } = await import('../domain/assessment/candidateRows.js');
const { plansWithFeature, hasFeature, PLANS } = await import('../domain/billing/plans.js');
const { requireFeature } = await import('../middleware/plan.js');
const { renderReportBuffer, reportFileName } = await import('../routes/report.js');

const minutes = (n) => n * 60_000;
const iso = (ms) => new Date(Date.now() + ms).toISOString();

/* ══ Window: what it accepts ═════════════════════════════════════════ */
group('Window - validation');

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
group('Window - state');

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
group('Window - auto-submit');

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
group('Questions - the same paper for everyone');

const candidate = (await import('../routes/candidate.js')).default;
const startChain = chainOf(candidate, 'post', '/:id/sessions');

async function startFor(assessment, email) {
  db.assessments.set(assessment.id, assessment);
  await store.markVerified(email, assessment.id);
  return callChain(startChain, makeReq({
    params: { id: assessment.id }, body: { candidateEmail: email, consent: { agreed: true, adult: true, notice: "test" } },
  }));
}

const tenSets = (id) => ({
  id,
  recruiterId: 'r@northwind.co',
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
fixed.invites = Array.from({ length: 10 }, (_, i) => ({ candidateEmail: `c${i}@northwind.co` }));
for (let i = 0; i < 10; i += 1) {
  // eslint-disable-next-line no-await-in-loop
  await startFor(fixed, `c${i}@northwind.co`);
}
const assigned = new Set((db.assessments.get(fixed.id).sessions || []).map(s => s.setIndex));
check('ten candidates all sit set 0',
  assigned.size === 1 && assigned.has(0),
  `sets handed out: ${[...assigned].join(', ') || 'none'}`);

// The same, with variation deliberately switched on.
const varied = tenSets(`varied-${RUN}`);
varied.varyQuestions = true;
varied.invites = Array.from({ length: 12 }, (_, i) => ({ candidateEmail: `v${i}@northwind.co` }));
for (let i = 0; i < 12; i += 1) {
  // eslint-disable-next-line no-await-in-loop
  await startFor(varied, `v${i}@northwind.co`);
}
const variedSets = new Set((db.assessments.get(varied.id).sessions || []).map(s => s.setIndex));
check('with variation on, candidates are spread across sets',
  variedSets.size > 1,
  `${variedSets.size} distinct set(s) across 12 candidates`);

// An assessment made before the option existed carries no flag at all.
const legacy = tenSets(`legacy-${RUN}`);
delete legacy.varyQuestions;
legacy.invites = [{ candidateEmail: 'old@northwind.co' }];
await startFor(legacy, 'old@northwind.co');
check('an assessment predating the option reads as "same for everyone"',
  db.assessments.get(legacy.id).sessions[0].setIndex === 0);

/* ══ The set already written on an old session is overridden ═════════ */
group('Questions - a session carrying an old random set');

// The case that was still broken after the first attempt at this: candidates
// who had already started, or who started before the assessment became a
// single paper, kept whichever set was written onto their session. Two people
// on one assessment still answered different questions. The assessment decides
// now, so a stale setIndex on the session changes nothing.
const stale = tenSets(`stale-${RUN}`);
stale.invites = [{ candidateEmail: 'stale@northwind.co' }];
stale.sessions = [{
  id: 'stale-session',
  candidateEmail: 'stale@northwind.co',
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
      assessmentId: stale.id, sessionId: 'stale-session', email: 'stale@northwind.co',
    })}`,
  },
}));

check('a session still holding setIndex 7 is served set 0',
  served.body?.questions?.[0]?.question === 'set 0 q1',
  `served: ${served.body?.questions?.[0]?.question || `HTTP ${served.status}`}`);

// And with variation deliberately on, the stored set is honoured - that is the
// case it was written for.
const staleVaried = tenSets(`stale-varied-${RUN}`);
staleVaried.varyQuestions = true;
staleVaried.invites = [{ candidateEmail: 'sv@northwind.co' }];
staleVaried.sessions = [{
  ...stale.sessions[0], id: 'sv-session', candidateEmail: 'sv@northwind.co',
}];
db.assessments.set(staleVaried.id, staleVaried);

const servedVaried = await callChain(questionsChain, makeReq({
  params: { id: staleVaried.id, sessionId: 'sv-session', topicIndex: '0' },
  headers: {
    authorization: `Bearer ${signCandidateToken({
      assessmentId: staleVaried.id, sessionId: 'sv-session', email: 'sv@northwind.co',
    })}`,
  },
}));

check('with variation on, the set written on the session is still honoured',
  servedVaried.body?.questions?.[0]?.question === 'set 7 q1',
  `served: ${servedVaried.body?.questions?.[0]?.question || `HTTP ${servedVaried.status}`}`);

/* ══ What actually gets stored ═══════════════════════════════════════ */
group('Questions - one paper means one set on disk');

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
group('Window - starting an attempt');

const scheduled = tenSets(`sched-${RUN}`);
scheduled.invites = [{ candidateEmail: 'early@northwind.co' }];
scheduled.window = { opensAt: iso(minutes(30)), closesAt: iso(minutes(90)) };
const tooEarly = await startFor(scheduled, 'early@northwind.co');
check('starting before the window opens is refused',
  tooEarly.status === 425 && tooEarly.body?.code === 'WINDOW_NOT_OPEN',
  `HTTP ${tooEarly.status} ${tooEarly.body?.code || ''}`);

const ended = tenSets(`ended-${RUN}`);
ended.invites = [{ candidateEmail: 'late@northwind.co' }];
ended.window = { opensAt: iso(-minutes(120)), closesAt: iso(-minutes(60)) };
const tooLate = await startFor(ended, 'late@northwind.co');
check('starting after it closes is refused',
  tooLate.status === 410 && tooLate.body?.code === 'WINDOW_CLOSED',
  `HTTP ${tooLate.status} ${tooLate.body?.code || ''}`);

const live = tenSets(`live-${RUN}`);
live.invites = [{ candidateEmail: 'ontime@northwind.co' }];
live.window = { opensAt: iso(-minutes(5)), closesAt: iso(minutes(55)) };
const onTime = await startFor(live, 'ontime@northwind.co');
check('starting inside the window works', onTime.status === 201 || onTime.status === 200,
  `HTTP ${onTime.status}`);

/* ══ Spreadsheet rows ════════════════════════════════════════════════ */
group('Spreadsheet - name and email are both required');

const reviewed = reviewCandidateRows([
  { name: 'Asha Menon', email: 'asha@northwind.co' },
  { name: '', email: 'noname@northwind.co' },
  { name: 'No Email', email: '' },
  { name: 'Bad Address', email: 'not-an-email' },
  { name: 'Asha Again', email: 'ASHA@northwind.co' },
  { name: 'Already In', email: 'existing@northwind.co' },
  { name: '', email: '' },
  { name: 'Rahul Verma', email: 'rahul@northwind.co' },
], new Set(['existing@northwind.co']));

check('good rows are kept', reviewed.valid.length === 2,
  reviewed.valid.map(v => v.email).join(', '));
check('a row with no name is rejected',
  reviewed.rejected.some(r => r.email === 'noname@northwind.co' && /name/i.test(r.reason)));
check('a row with no email is rejected',
  reviewed.rejected.some(r => r.name === 'No Email' && /email/i.test(r.reason)));
check('a malformed address is rejected',
  reviewed.rejected.some(r => r.email === 'not-an-email'));
check('the same address twice in one file is a duplicate, not an error',
  reviewed.duplicates.some(r => r.email === 'asha@northwind.co'));
check('someone already invited is skipped rather than failed',
  reviewed.duplicates.some(r => r.email === 'existing@northwind.co'));
check('a blank trailing line is ignored entirely',
  reviewed.valid.length + reviewed.rejected.length + reviewed.duplicates.length === 7);
check('every problem row carries its line number',
  [...reviewed.rejected, ...reviewed.duplicates].every(r => Number.isInteger(r.row)));
check('header row counted, so the first data row is line 2',
  reviewed.valid[0]?.row === 2, `first valid row reported as line ${reviewed.valid[0]?.row}`);

const alternate = reviewCandidateRows([
  { Name: 'Capitalised Header', Email: 'caps@northwind.co' },
  { candidateName: 'Api Shape', candidateEmail: 'api@northwind.co' },
]);
check('the columns are recognised however they are spelled', alternate.valid.length === 2);

/* ══ The preview the recruiter actually sees ═════════════════════════ */
group('Spreadsheet - the browser-side preview');

// The same rules, in the browser, so the preview does not promise more than
// the server delivers. Imported directly: reviewRows touches no spreadsheet
// parsing, which is loaded on demand inside the functions that need it.
const { reviewRows } = await import('../../frontend/src/lib/candidateSheet.js');

const previewed = reviewRows([
  { row: 2, name: 'Asha Menon', email: 'asha@northwind.co' },
  { row: 3, name: '', email: 'noname@northwind.co' },
  { row: 4, name: 'Bad Address', email: 'not-an-email' },
  { row: 5, name: 'Asha Again', email: 'asha@northwind.co' },
  { row: 6, name: 'Already In', email: 'existing@northwind.co' },
  { row: 7, name: 'Rahul Verma', email: 'rahul@northwind.co' },
], ['existing@northwind.co']);

check('good rows are ready to invite', previewed.ready.length === 2,
  previewed.ready.map(r => r.email).join(', '));

// The bug the screenshot showed: every line read "row undefined", because the
// picker reduced each row to name and email before anything could render the
// number. The line number has to survive into what the list is handed.
check('a ready row keeps the spreadsheet line it came from',
  previewed.ready.every(r => Number.isInteger(r.row)),
  previewed.ready.map(r => r.row).join(', '));

check('a missing name is a problem, not a duplicate',
  previewed.problems.some(r => r.email === 'noname@northwind.co'));
check('a malformed address is a problem',
  previewed.problems.some(r => r.email === 'not-an-email'));

// Re-uploading a sheet you have grown is the normal way to use this. Showing
// forty already-invited people as forty errors makes a working upload look
// broken, so they are their own group.
check('someone already invited is a duplicate, not a problem',
  previewed.duplicates.some(r => r.email === 'existing@northwind.co')
  && !previewed.problems.some(r => r.email === 'existing@northwind.co'));
check('the reason says plainly that they are already invited',
  /already invited/i.test(previewed.duplicates.find(r => r.email === 'existing@northwind.co')?.reason || ''),
  previewed.duplicates.find(r => r.email === 'existing@northwind.co')?.reason);
check('the same address twice in one file is also a duplicate',
  previewed.duplicates.some(r => r.name === 'Asha Again'));
check('nothing is counted in two groups at once',
  previewed.ready.length + previewed.problems.length + previewed.duplicates.length === 6);

// Uploading the very same file again: nobody is left to invite, and none of it
// reads as an error.
const reuploaded = reviewRows(
  previewed.ready.map(r => ({ ...r })),
  previewed.ready.map(r => r.email),
);
check('re-uploading the same file invites nobody and reports no problems',
  reuploaded.ready.length === 0 && reuploaded.problems.length === 0
  && reuploaded.duplicates.length === 2,
  `${reuploaded.ready.length} ready, ${reuploaded.problems.length} problems, `
  + `${reuploaded.duplicates.length} duplicates`);

// The list is editable, so the panels must be reading the shared component.
const listSrc = (await import('node:fs')).readFileSync(
  new URL('../../frontend/src/components/recruiter/CandidateList.jsx', import.meta.url), 'utf8',
);
check('a row can be removed from the list', /onRemove\(row\.email\)/.test(listSrc));
check('someone not in the file can be added', /Add someone not in the file/.test(listSrc));
check('adding refuses a malformed address', /not a valid email address/i.test(listSrc));
check('adding refuses an address already on the list', /already on the list/i.test(listSrc));
check('the add form never submits the page around it',
  /e\.preventDefault\(\);\s*\n\s*e\.stopPropagation\(\);/.test(listSrc));

// One invite panel now serves the create form and the assessment page.
for (const panel of ['InvitePanel.jsx']) {
  const src = (await import('node:fs')).readFileSync(
    new URL(`../../frontend/src/components/recruiter/${panel}`, import.meta.url), 'utf8',
  );
  check(`${panel} uses the shared editable list`, /<CandidateList/.test(src));
  check(`${panel} shows already-invited apart from errors`, /duplicates=\{/.test(src));
}

/* ══ Bulk quota is all-or-nothing ════════════════════════════════════ */
group('Bulk invite - the allowance is reserved as one');

// Real Redis: reserving several units atomically is the point, and a fake
// store would only prove the fake can count.
const quotaEmail = `__features_${RUN}__@ai4recruit.invalid`;
cleanup.push(`user:${quotaEmail}`);

const { candidateAllowance, currentPeriod } = await import('../domain/billing/plans.js');
const period = currentPeriod();

// Growth allows 500 a month; this account has spent 495 of them.
await redis.set(`user:${quotaEmail}`, {
  email: quotaEmail, name: 'Bulk Test', plan: 'growth',
  usage: { candidatePeriod: period, candidatesInPeriod: 495 },
});

const overBudget = await store.reserveQuota(
  quotaEmail, 'candidate', (u) => candidateAllowance(u).limit, period, 20,
);
check('20 rows against 5 remaining reserves nothing',
  overBudget.ok === false && overBudget.remaining === 5,
  `ok=${overBudget.ok} remaining=${overBudget.remaining}`);

const afterRefusal = await redis.get(`user:${quotaEmail}`);
check('a refused batch spends none of the allowance',
  afterRefusal.usage.candidatesInPeriod === 495,
  `counter at ${afterRefusal.usage.candidatesInPeriod}`);

const withinBudget = await store.reserveQuota(
  quotaEmail, 'candidate', (u) => candidateAllowance(u).limit, period, 5,
);
check('exactly the remaining 5 is allowed',
  withinBudget.ok === true && withinBudget.remaining === 0,
  `ok=${withinBudget.ok} remaining=${withinBudget.remaining}`);

const afterSpend = await redis.get(`user:${quotaEmail}`);
check('all five are spent in one write',
  afterSpend.usage.candidatesInPeriod === 500,
  `counter at ${afterSpend.usage.candidatesInPeriod}`);

await realRefundQuota(quotaEmail, 'candidate', period, 3);
const afterRefund = await redis.get(`user:${quotaEmail}`);
check('rows that never became an invitation are refunded',
  afterRefund.usage.candidatesInPeriod === 497,
  `counter at ${afterRefund.usage.candidatesInPeriod}`);

/* ══ Plan gating ═════════════════════════════════════════════════════ */
group('Plans - the new features are paid');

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
const freeUser = { email: 'free@northwind.co', plan: 'free', name: 'Free' };
const growthUser = { email: 'growth@northwind.co', plan: 'growth', name: 'Growth' };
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

/* ══ Coding answers ══════════════════════════════════════════════════ */
group('Answer key - coding challenges');

const { solutionsFor, SOLUTION_LANGUAGES } = await import('../domain/assessment/challengeSolutions.js');
const { CHALLENGE_BANK } = await import('../domain/assessment/questionBank.js');
const { renderAnswerKeyPdf, answerKeyFileName } = await import('../pdf/answerKeyPdf.js');

const everyChallenge = Object.values(CHALLENGE_BANK).flat();

check('every challenge in the bank has a model answer',
  everyChallenge.every(c => solutionsFor(c.id)),
  everyChallenge.filter(c => !solutionsFor(c.id)).map(c => c.id).join(', ') || 'all covered');

check('no model answer is written for a challenge that does not exist',
  (await import('../domain/assessment/challengeSolutions.js')).SOLVED_CHALLENGE_IDS
    .every(id => everyChallenge.some(c => c.id === id)));

// The languages the editor offers, read from the editor itself rather than
// copied here - a language added to the dropdown and not to this list would
// otherwise leave a gap nobody notices until a recruiter cannot mark a
// submission.
const editorSrc = (await import('node:fs')).readFileSync(
  new URL('../../frontend/src/components/candidate/CodeEditor.jsx', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

// Only the fixed list every challenge gets. The extras below it in that file
// are per-challenge - SQL is offered for a SQL challenge and nowhere else - so
// reading the whole file would demand a SQL answer for "flatten an array".
const listedBlock = editorSrc.slice(
  editorSrc.indexOf('const LANGUAGES = ['),
  editorSrc.indexOf('];', editorSrc.indexOf('const LANGUAGES = [')),
);
const EDITOR_LANGUAGES = [...listedBlock.matchAll(/value: '([a-z]+)'/g)].map(m => m[1]);

check('the editor language list could be read from the component',
  EDITOR_LANGUAGES.length >= 6, EDITOR_LANGUAGES.join(', '));

// The rule: a challenge either answers every language a candidate could pick
// for it, or carries a note saying which it answers and why. Silence is the
// thing that is not allowed - that is how a Go submission ends up with nothing
// to mark it against.
for (const c of everyChallenge) {
  const model = solutionsFor(c.id);
  const answered = model.languages.map(l => l.id);
  // What the editor would offer for this challenge: the fixed list plus
  // anything its own starter code is written in.
  const offered = [...new Set([...EDITOR_LANGUAGES, ...Object.keys(c.starterCode || {})])];
  const missing = offered.filter(l => !answered.includes(l));

  check(`${c.id}: every offered language is answered, or the gap is explained`,
    missing.length === 0 || !!model.note,
    missing.length === 0 ? `all of ${answered.join(', ')}` : `missing ${missing.join(', ')} - note: ${!!model.note}`);
}

const algorithmic = ['js-flatten', 'py-two-sum', 'py-valid-parens', 'py-fizzbuzz', 'gen-reverse-string', 'js-debounce'];
for (const id of algorithmic) {
  const langs = solutionsFor(id).languages.map(l => l.id);
  check(`${id} answers every general-purpose language`,
    EDITOR_LANGUAGES.every(l => langs.includes(l)),
    langs.join(', '));
}

check('the query challenge answers in SQL and says why only SQL',
  solutionsFor('sql-top-salaries').languages.map(l => l.id).join() === 'sql'
  && /SQL is the only language/.test(solutionsFor('sql-top-salaries').note || ''));

check('the editor offers SQL for a challenge whose starter code is SQL',
  /EXTRA_LANGUAGES/.test(editorSrc) && /sql: \{ value: 'sql'/.test(editorSrc));

check('every model answer carries the reasoning, not just code',
  everyChallenge.every(c => {
    const s = solutionsFor(c.id);
    return s.approach && s.watchFor && s.complexity?.time;
  }));

check('no model answer is an empty block',
  everyChallenge.every(c => solutionsFor(c.id).languages.every(l => l.code.trim().length > 20)));

check('every language is one the editor actually lists',
  everyChallenge.every(c =>
    solutionsFor(c.id).languages.every(l => SOLUTION_LANGUAGES[l.id])));

// The one that matters for where this started: the answers must not be
// reachable from anything a candidate can call.
const candidateSrc = (await import('node:fs')).readFileSync(
  new URL('../routes/candidate.js', import.meta.url), 'utf8',
);
check('candidate routes never import the model answers',
  !/challengeSolutions/.test(candidateSrc));

const bankSrc = (await import('node:fs')).readFileSync(
  new URL('../domain/assessment/questionBank.js', import.meta.url), 'utf8',
);
check('the challenge bank the candidate is served holds no solutions',
  !/challengeSolutions/.test(bankSrc) && !/\bsolutions\s*:/.test(bankSrc));

/* ══ The endpoint the panel actually calls ═══════════════════════════ */
group('Answer key - the endpoint');

const recruiter = (await import('../routes/recruiter.js')).default;
const keyChain = chainOf(recruiter, 'get', '/:id/answer-key');

const keyOwner = { email: 'keyowner@northwind.co', plan: 'growth', name: 'Key Owner' };
db.users.set(keyOwner.email, keyOwner);

const codeAssessment = {
  id: `codekey-${RUN}`,
  recruiterId: keyOwner.email,
  position: 'Frontend Developer',
  varyQuestions: false,
  sessions: [],
  invites: [],
  topics: [{
    name: 'JavaScript',
    type: 'code',
    timeLimit: 45 * 60,
    setCount: 1,
    challengeSets: [CHALLENGE_BANK.javascript],
  }],
};
db.assessments.set(codeAssessment.id, codeAssessment);

const keyRes = await callChain(keyChain, makeReq({
  user: keyOwner, params: { id: codeAssessment.id },
}));

const servedCodeTopic = keyRes.body?.topics?.[0];
const firstChallenge = servedCodeTopic?.challenges?.[0];

check('the endpoint answers 200 for a coding assessment', keyRes.status === 200,
  `HTTP ${keyRes.status}`);
check('the coding topic is labelled as code, not as questions',
  servedCodeTopic?.type === 'code', servedCodeTopic?.type || 'missing');
check('each challenge carries its brief and its tests',
  !!firstChallenge?.description && firstChallenge?.testCases?.length > 0);
check('each challenge carries model answers',
  firstChallenge?.solutions?.length > 0,
  `${firstChallenge?.solutions?.length || 0} language(s)`);
check('each model answer carries real code',
  firstChallenge?.solutions?.every(s => s.code?.length > 20 && s.label));
check('the marking notes come through',
  !!firstChallenge?.approach && !!firstChallenge?.watchFor);

/* ══ The answer key as a document ════════════════════════════════════ */
group('Answer key - CSV and PDF');

const codeKey = {
  assessmentId: 'abcd1234',
  position: 'Frontend Developer',
  varyQuestions: false,
  appliesToEveryCandidate: true,
  topics: [{
    index: 0,
    name: 'JavaScript',
    type: 'code',
    challenges: everyChallenge.slice(0, 3).map((c) => {
      const m = solutionsFor(c.id);
      return {
        id: c.id, title: c.title, difficulty: c.difficulty, description: c.description,
        timeLimit: c.timeLimit, hints: c.hints || [], starterCode: c.starterCode || {},
        testCases: (c.testCases || []).map(t => ({ input: t.input, expected: t.expected })),
        approach: m.approach, complexity: m.complexity, watchFor: m.watchFor,
        note: m.note, solutions: m.languages,
      };
    }),
  }],
};

const keyPdf = await renderAnswerKeyPdf(codeKey);
check('a coding answer key renders to a PDF',
  Buffer.isBuffer(keyPdf) && keyPdf.subarray(0, 5).toString() === '%PDF-',
  `${keyPdf.length} bytes`);

const keyPages = (keyPdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
check('the code fits on more than one page without losing any',
  keyPages >= 2, `${keyPages} page(s)`);

// The bug this locks down: PDFKit cannot map a tab in a built-in font, and it
// does not merely drop one - the encoder mis-maps the rest of the line. Go is
// formatted with tabs, so every indented line of every Go answer came out as
// mojibake while the unindented lines above it read fine.
const { pdfSafe } = await import('../domain/billing/invoice.js');
const zlibModule = await import('node:zlib');
check('pdfSafe turns tabs into spaces rather than passing them to PDFKit',
  !pdfSafe('\tindented').includes('\t') && pdfSafe('\tindented').startsWith('    '),
  JSON.stringify(pdfSafe('\tindented')));

const goCode = solutionsFor('js-flatten').languages.find(l => l.id === 'go').code;
check('the Go model answer is indented with tabs, as gofmt writes it',
  goCode.includes('\t'));

const goKey = {
  assessmentId: 'go1', position: 'Backend Developer',
  varyQuestions: false, appliesToEveryCandidate: true,
  topics: [{
    index: 0, name: 'Go', type: 'code',
    challenges: [{
      id: 'js-flatten', title: 'Flatten Nested Array', difficulty: 'medium',
      description: 'Flatten it.', timeLimit: 1200, hints: [], starterCode: {},
      testCases: [{ input: '[1,[2]]', expected: '[1,2]' }],
      ...(() => {
        const m = solutionsFor('js-flatten');
        return {
          approach: m.approach, complexity: m.complexity, watchFor: m.watchFor,
          note: m.note, solutions: m.languages.filter(l => l.id === 'go'),
        };
      })(),
    }],
  }],
};

const goPdf = await renderAnswerKeyPdf(goKey);
const goText = (() => {
  const zlib = zlibModule;
  const raw = goPdf.toString('latin1');
  let out = '';
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(raw))) {
    const a = m.index + m[0].length;
    const b = raw.indexOf('endstream', a);
    if (b < 0) continue;
    let t;
    try { t = zlib.inflateSync(Buffer.from(raw.slice(a, b), 'latin1')).toString('latin1'); }
    catch { continue; }
    for (const h of t.matchAll(/<([0-9a-fA-F]+)>/g)) {
      out += Buffer.from(h[1], 'hex').toString('latin1');
    }
  }
  return out;
})();

check('the Go answer comes out of the PDF as readable code, not mojibake',
  goText.includes('out := []int{}') && goText.includes('for _, item := range arr'),
  goText.includes('out := []int{}') ? 'readable' : 'still garbled');

check('the tab indentation survives as spaces',
  goText.includes('    out := []int{}'));

check('the PDF filename is safe as a header value',
  answerKeyFileName({ position: 'Frontend Developer' }) === 'Frontend_Developer_answer_key.pdf',
  answerKeyFileName({ position: 'Frontend Developer' }));

check('an assessment with no position still gets a filename',
  answerKeyFileName({}) === 'assessment_answer_key.pdf', answerKeyFileName({}));

// The CSV builder lives in the browser bundle, so its behaviour is asserted
// from the source: the bug was that it skipped every non-MCQ topic, which is
// what made a coding export one header row and nothing else.
const answerKeySrc = (await import('node:fs')).readFileSync(
  new URL('../../frontend/src/components/recruiter/AnswerKey.jsx', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

check('the CSV no longer skips coding topics',
  !/if \(topic\.type !== 'mcq'\) continue;/.test(answerKeySrc));
check('the CSV has a column for the language and the model answer',
  /'Language', 'Model answer'/.test(answerKeySrc));
check('a coding challenge writes one CSV row per language',
  /for \(const s of c\.solutions\)/.test(answerKeySrc));
check('the panel offers both a CSV and a PDF download',
  /downloadAnswerKey/.test(answerKeySrc) && /toCsv\(key\)/.test(answerKeySrc));

/* ══ Reading a job description into the form ═════════════════════════ */
group('JD autofill - the draft the form loads');

const { normalizeDraft } = await import('../domain/assessment/jdAutofill.js');

// Whatever the model returns has to land on a form that will submit. A draft
// whose difficulty split does not add up to its question count puts the
// recruiter on a form that refuses and does not say why.
const messy = normalizeDraft({
  position: '  Senior   Frontend Engineer ',
  yearsOfExperience: '7',
  experienceLevel: 'senior',
  skills: [
    { name: 'React', questionCount: 10, easy: 2, medium: 2, hard: 2, timePerQuestion: 75 },
    { name: 'TypeScript', questionCount: 6, easy: 4, medium: 4, hard: 4, timePerQuestion: 60 },
    { name: '', questionCount: 5 },
    { name: 'CSS', questionCount: 400, timePerQuestion: 9999 },
  ],
  inferred: ['yearsOfExperience'],
});

check('whitespace in the title is tidied',
  messy.position === 'Senior Frontend Engineer', messy.position);
check('a numeric string for years becomes a number',
  messy.yearsOfExperience === 7, String(messy.yearsOfExperience));
check('a nameless skill row is dropped', !messy.skills.some(s => !s.name));

const react = messy.skills.find(s => s.name === 'React');
check('a split that is short is topped up to the count',
  react.difficulty.easy + react.difficulty.medium + react.difficulty.hard === react.questionCount,
  JSON.stringify(react.difficulty));

const ts = messy.skills.find(s => s.name === 'TypeScript');
check('a split that overshoots is trimmed back to the count',
  ts.difficulty.easy + ts.difficulty.medium + ts.difficulty.hard === ts.questionCount,
  JSON.stringify(ts.difficulty));
check('no bucket is trimmed below zero',
  Object.values(ts.difficulty).every(v => v >= 0), JSON.stringify(ts.difficulty));

// A select whose value is absent from its options renders blank, so a draft
// that proposes 75 seconds would clear the field it was meant to fill.
const createFormSrc = (await import('node:fs')).readFileSync(
  new URL('../../frontend/src/pages/recruiter/CreateAssessment.jsx', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');
const timeBlockAt = createFormSrc.indexOf('const TIME_OPTIONS = [');
const timeBlock = createFormSrc.slice(timeBlockAt, createFormSrc.indexOf('];', timeBlockAt));
const FORM_TIMES = [...timeBlock.matchAll(/value: (\d+)/g)].map(m => Number(m[1]));

check('the form time options could be read', FORM_TIMES.length >= 5, FORM_TIMES.join(', '));
check('every drafted time is one the form actually offers',
  messy.skills.every(s => FORM_TIMES.includes(s.timePerQuestion)),
  messy.skills.map(s => s.timePerQuestion).join(', '));

const css = messy.skills.find(s => s.name === 'CSS');
check('an absurd question count is clamped, not passed through',
  css.questionCount <= 30 && css.questionCount >= 1, String(css.questionCount));

check('what the model guessed is carried through to the recruiter',
  messy.inferred.includes('yearsOfExperience'));

// Nothing at all from the model still has to produce a loadable form.
const empty = normalizeDraft(null, { fallbackPosition: 'Typed By Hand' });
check('an empty response falls back to what the recruiter typed',
  empty.position === 'Typed By Hand' && empty.skills.length === 0);
check('a missing seniority defaults to mid, not to undefined',
  empty.experienceLevel === 'mid' && Number.isFinite(empty.yearsOfExperience));

const noSplit = normalizeDraft({
  experienceLevel: 'junior',
  skills: [{ name: 'HTML', questionCount: 10 }],
});
const html = noSplit.skills[0];
check('a skill with no difficulty given gets one that sums correctly',
  html.difficulty.easy + html.difficulty.medium + html.difficulty.hard === 10,
  JSON.stringify(html.difficulty));
check('a junior role is weighted towards easy',
  html.difficulty.easy >= html.difficulty.hard, JSON.stringify(html.difficulty));

check('the skill list is capped so the form stays usable',
  normalizeDraft({ skills: Array.from({ length: 20 }, (_, i) => ({ name: `S${i}`, questionCount: 5 })) })
    .skills.length <= 6);

/* ══ The Starter trial ═══════════════════════════════════════════════ */
group('Trial — five days');

const {
  trialState, trialExpiredError, trialSnapshot, dueTrialReminder, TRIAL_DAYS,
} = await import('../domain/billing/trial.js');

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

check('the trial is five days', TRIAL_DAYS === 5, String(TRIAL_DAYS));

const fresh = trialState({ plan: 'free', trialStartedAt: daysAgo(0), trialGranted: true });
check('a new account is on trial with the full run',
  fresh.onTrial && fresh.daysRemaining === 5, `${fresh.daysRemaining} day(s)`);

const midway = trialState({ plan: 'free', trialStartedAt: daysAgo(3), trialGranted: true });
check('three days in, two are left', midway.daysRemaining === 2, `${midway.daysRemaining} day(s)`);

const lastDay = trialState({ plan: 'free', trialStartedAt: daysAgo(4.5), trialGranted: true });
check('a part-used last day still reads as one day left, not zero',
  lastDay.onTrial && lastDay.daysRemaining === 1, `${lastDay.daysRemaining} day(s)`);

const over = trialState({ plan: 'free', trialStartedAt: daysAgo(6), trialGranted: true });
check('past five days it is over', over.expired && over.daysRemaining === 0);

// Accounts that predate trials must not all expire the moment this deploys.
const legacyAccount = trialState({ plan: 'free', createdAt: daysAgo(200) });
check('an account with no trial date is grandfathered, not expired',
  !legacyAccount.applies && legacyAccount.grandfathered && !legacyAccount.expired);
check('a grandfathered account is never refused', trialExpiredError({ plan: 'free' }) === null);

// Paying customers have no trial to be in.
const paying = trialState({ plan: 'growth', trialStartedAt: daysAgo(90), trialGranted: true });
check('a paid account has no trial state at all', !paying.applies && !paying.expired);
check('a paid account is never refused for a trial',
  trialExpiredError({ plan: 'growth', trialStartedAt: daysAgo(90) }) === null);

// A signup whose trial was refused: the account works, but has no days.
const noDays = trialState({ plan: 'free', trialStartedAt: daysAgo(0), trialGranted: false });
check('a refused trial is expired from the start',
  noDays.applies && noDays.expired && noDays.daysRemaining === 0);

const refusal = trialExpiredError({ plan: 'free', trialStartedAt: daysAgo(6), trialGranted: true });
check('the refusal is 402 with a code a client can branch on',
  refusal.status === 402 && refusal.code === 'TRIAL_ENDED', `${refusal.status} ${refusal.code}`);
check('the refusal says the work is still there, not lost',
  /still here and still/i.test(refusal.error), refusal.error);
check('and points at the pricing page', refusal.upgradeUrl === '/pricing');

/* ══ Reminders ═══════════════════════════════════════════════════════ */
group('Trial — the countdown emails');

const remind = (days, sent = []) => dueTrialReminder({
  plan: 'free', trialStartedAt: daysAgo(days), trialGranted: true, trialRemindersSent: sent,
});

check('nothing is sent on day one', remind(1) === null);
check('two days out, the 2-day notice is due', remind(3)?.days === 2);
check('on the last day, the 1-day notice is due', remind(4)?.days === 1);
check('once it has ended, the ended notice is due', remind(6)?.days === 0);
check('a notice already sent is not sent again', remind(3, [2]) === null);

// A sweep running hourly must not work through the milestones one per hour.
check('an account that went quiet gets the most urgent unsent notice, not the stalest',
  remind(6, [])?.days === 0, String(remind(6, [])?.days));
check('a refused trial is never chased with countdown emails',
  dueTrialReminder({ plan: 'free', trialStartedAt: daysAgo(1), trialGranted: false }) === null);

const snapshot = trialSnapshot({ plan: 'free', trialStartedAt: daysAgo(2), trialGranted: true });
check('the snapshot carries what the banner needs',
  snapshot.applies && snapshot.daysRemaining === 3 && snapshot.daysTotal === 5,
  `${snapshot.daysRemaining} of ${snapshot.daysTotal}`);

/* ══ What each plan actually allows ══════════════════════════════════ */
group('Plans - the catalogue');

const { candidateAllowance: allowanceOf, allowancePeriod, PLANS: PLANS2 } =
  await import('../domain/billing/plans.js');

check('Starter is a five-day trial', PLANS2.free.trialDays === 5);
check('Starter has unlimited assessments - the limit on it is time, not volume',
  PLANS2.free.assessmentQuota === Infinity);
check('Starter allows 10 invitations', PLANS2.free.candidatesPerMonth === 10);

check('Growth is Rs 14,999', PLANS2.growth.amount === 14_999_00, String(PLANS2.growth.amount));
check('Growth allows 500 a month', PLANS2.growth.candidatesPerMonth === 500);
check('Growth has unlimited assessments', PLANS2.growth.assessmentQuota === Infinity);

check('Enterprise is Rs 29,999', PLANS2.scale.amount === 29_999_00, String(PLANS2.scale.amount));
check('Enterprise allows 10,000 a month', PLANS2.scale.candidatesPerMonth === 10_000);
check('Enterprise has unlimited assessments', PLANS2.scale.assessmentQuota === Infinity);

check('Enterprise costs more than Growth', PLANS2.scale.amount > PLANS2.growth.amount);
check('and allows more candidates', PLANS2.scale.candidatesPerMonth > PLANS2.growth.candidatesPerMonth);

// Every plan counts by the month today. allowancePeriod is the one place that
// decides, so a plan that wanted a daily bucket would only set candidatesPerDay
// - nothing else would have to change.
const thisMonth = currentPeriod();
for (const id of ['free', 'growth', 'scale']) {
  check(`${id} counts invitations by the month`,
    allowancePeriod({ plan: id }) === thisMonth, allowancePeriod({ plan: id }));
}

const trialAllowance = allowanceOf({
  plan: 'free',
  usage: { candidatePeriod: thisMonth, candidatesInPeriod: 3 },
});
check('three invitations sent leaves seven',
  trialAllowance.remaining === 7 && trialAllowance.allowed,
  `${trialAllowance.used} of ${trialAllowance.limit}`);

const spent = allowanceOf({
  plan: 'free',
  usage: { candidatePeriod: thisMonth, candidatesInPeriod: 10 },
});
check('ten sent leaves none', !spent.allowed && spent.remaining === 0);

const lastMonth = allowanceOf({
  plan: 'free',
  usage: { candidatePeriod: '2020-01', candidatesInPeriod: 10 },
});
check('a counter from another period does not count against this one',
  lastMonth.allowed && lastMonth.remaining === 10, `${lastMonth.remaining} left`);

/* ══ The features list is the only authority ═════════════════════════ */
group('Plans - features decide, nothing else');

const {
  FEATURE_CATALOGUE, allFeatures, hasFeature: planHasFeature,
  featureUpgradeError, plansWithFeature: plansWith,
} = await import('../domain/billing/plans.js');

// Driven by the catalogue rather than by a list written here. Move a feature
// between plans and these checks follow it on the next run; nobody has to
// remember to come and update a test.
const FEATURES = allFeatures();
check('every feature in use has a label', FEATURES.every(f => FEATURE_CATALOGUE[f]?.label),
  FEATURES.filter(f => !FEATURE_CATALOGUE[f]?.label).join(', ') || 'all labelled');
check('no label describes a feature no plan offers',
  Object.keys(FEATURE_CATALOGUE).every(f => FEATURES.includes(f)),
  Object.keys(FEATURE_CATALOGUE).filter(f => !FEATURES.includes(f)).join(', ') || 'none spare');

// The whole grid: every feature against every plan. This is the check that
// makes the catalogue authoritative — if 'code-challenge' is added to Growth
// tomorrow, the Growth row below starts asserting Growth can use it.
let gridChecked = 0;
let gridWrong = [];
for (const feature of FEATURES) {
  for (const id of Object.keys(PLANS2)) {
    const listed = PLANS2[id].features.includes(feature);
    const granted = planHasFeature({ plan: id }, feature);
    gridChecked += 1;
    if (listed !== granted) gridWrong.push(`${id}/${feature}`);
  }
}
check('every plan gets exactly the features its list names',
  gridWrong.length === 0,
  gridWrong.length ? gridWrong.join(', ') : `${gridChecked} plan/feature pairs agree`);

// A refusal has to name the plans that would actually help. The old gates
// hardcoded their upgrade target, so a feature that moved kept pointing people
// at the plan it used to be on.
let refusalsWrong = [];
for (const feature of FEATURES) {
  const holders = plansWith(feature).map(p => p.id);
  for (const id of Object.keys(PLANS2)) {
    if (holders.includes(id)) continue;
    const refusal = featureUpgradeError({ plan: id }, feature);

    const namesRight = refusal.availableOn.join() === holders.join();
    const targetRight = refusal.requiredPlan === (holders[0] || null);
    // And the prose must name them too, not just the machine-readable fields.
    const proseRight = holders.every(h => refusal.error.includes(PLANS2[h].name));

    if (!namesRight || !targetRight || !proseRight) {
      refusalsWrong.push(`${id}/${feature}`);
    }
  }
}
check('every refusal names the plans that do include the feature',
  refusalsWrong.length === 0,
  refusalsWrong.length ? refusalsWrong.join(', ') : 'all refusals derived from the catalogue');

check('a refusal carries the code and the upgrade link',
  ['code', 'upgradeUrl', 'currentPlan', 'feature']
    .every(k => featureUpgradeError({ plan: 'free' }, 'bulk-invite')[k]));

// A feature nothing offers must not invite an upgrade that would not help.
const nowhere = featureUpgradeError({ plan: 'free' }, 'does-not-exist');
check('a feature no plan has says so rather than pointing anywhere',
  nowhere.availableOn.length === 0 && nowhere.requiredPlan === null
  && !/available on/i.test(nowhere.error),
  nowhere.error);

// The gates themselves. Every one must read the list rather than a rank or a
// hardcoded plan id.
const planSrc = (await import('node:fs')).readFileSync(
  new URL('../middleware/plan.js', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

check('the rank-based gate is gone - it answered a different question',
  !/export function requirePlan/.test(planSrc) && !/PLAN_RANK/.test(planSrc));
check('requireFeature refuses from the catalogue',
  /featureUpgradeError\(user, feature\)/.test(planSrc));
check('the code-challenge gate no longer hardcodes a plan',
  !/requiredPlan: 'scale'/.test(planSrc) && /featureUpgradeError\(user, 'code-challenge'\)/.test(planSrc));

const recruiterSrc = (await import('node:fs')).readFileSync(
  new URL('../routes/recruiter.js', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');
check('the scheduled-window gate no longer hardcodes a plan',
  !/requiredPlan: 'growth'/.test(recruiterSrc)
  && /featureUpgradeError\(req\.account, 'timed-window'\)/.test(recruiterSrc));

// And the interface. Three panels used to name their plans in their own words.
for (const rel of [
  '../../frontend/src/components/recruiter/InvitePanel.jsx',
  '../../frontend/src/pages/recruiter/CreateAssessment.jsx',
]) {
  const src = (await import('node:fs')).readFileSync(new URL(rel, import.meta.url), 'utf8');
  const name = rel.split('/').pop();
  check(`${name} does not name plans in its own words`,
    !/Growth and Enterprise|Growth or Enterprise/.test(src));
  check(`${name} uses the shared upgrade notice`, /<UpgradeNotice/.test(src));
}

const pricingSrc = (await import('node:fs')).readFileSync(
  new URL('../../frontend/src/pages/public/Pricing.jsx', import.meta.url), 'utf8',
);
check('the comparison table is derived, not hand-written per plan',
  /compareRows\(tiers, featureLabels, featureOrder\)/.test(pricingSrc)
  && !/const COMPARE_ROWS/.test(pricingSrc));

/* ══ The trial is one-way ════════════════════════════════════════════ */
group('Plans - leaving the trial');

const { planChangeCheck } = await import('../domain/billing/plans.js');

const upgrade = planChangeCheck({ plan: 'free' }, 'growth');
check('the trial can be left for a paid plan, immediately',
  upgrade.allowed && upgrade.timing === 'immediate');

const between = planChangeCheck({ plan: 'growth' }, 'scale');
check('paid plans swap at the period boundary, not mid-month',
  between.allowed && between.timing === 'next-cycle');

// The rule the product asked for: a trial is a thing you have once. Without
// this, cancelling to Starter every month would be an unlimited supply of free
// weeks rather than a trial.
for (const from of ['growth', 'scale']) {
  const back = planChangeCheck({ plan: from }, 'free');
  check(`${from} cannot go back to the trial`, !back.allowed && back.oneWay === true);
  check(`and the refusal from ${from} says why rather than implying a condition`,
    /not a plan to return to/i.test(back.reason || ''), back.reason);
}

check('being already on a plan is refused separately from the one-way rule',
  planChangeCheck({ plan: 'free' }, 'free').samePlan === true);

/* ══ One trial per person ════════════════════════════════════════════ */
group('Trial — multiple accounts');

const {
  emailRoot, isDisposableEmail, signupSignals, claimKeys, NETWORK_TRIAL_ALLOWANCE,
} = await import('../domain/identity/signupIdentity.js');

// The cheapest trick by a distance: the same Gmail inbox, dressed up.
check('gmail dots are the same inbox',
  emailRoot('a.s.h.a@gmail.com') === emailRoot('asha@gmail.com'), emailRoot('a.s.h.a@gmail.com'));
check('a plus tag is the same inbox',
  emailRoot('asha+trial2@gmail.com') === emailRoot('asha@gmail.com'));
check('dots and a tag together are still the same inbox',
  emailRoot('a.s.h.a+five@googlemail.com') === emailRoot('asha@gmail.com'));
check('plus tags are stripped everywhere, not only on gmail',
  emailRoot('asha+x@outlook.com') === 'asha@outlook.com', emailRoot('asha+x@outlook.com'));
check('dots are kept where they are significant',
  emailRoot('first.last@outlook.com') === 'first.last@outlook.com',
  emailRoot('first.last@outlook.com'));
check('two genuinely different people stay different',
  emailRoot('asha@gmail.com') !== emailRoot('rahul@gmail.com'));

check('throwaway inboxes are recognised',
  ['x@mailinator.com', 'y@10minutemail.com', 'z@yopmail.com', 'q@guerrillamail.com']
    .every(isDisposableEmail));
check('a subdomain of a throwaway provider is too',
  isDisposableEmail('a@inbox.mailinator.com'));
check('real providers are not', !isDisposableEmail('asha@gmail.com') && !isDisposableEmail('a@ai4recruit.com'));

const reqA = {
  headers: { 'x-forwarded-for': '203.0.113.9', 'user-agent': 'Mozilla/5.0 Chrome/120' },
  socket: { remoteAddress: '203.0.113.9' },
};
const sigA = signupSignals(reqA, { email: 'asha@gmail.com', deviceFingerprint: 'abcdef0123456789abcdef' });
const sigB = signupSignals(reqA, { email: 'a.s.h.a+2@gmail.com', deviceFingerprint: 'abcdef0123456789abcdef' });

check('the same inbox produces the same email signal', sigA.emailRoot === sigB.emailRoot);
check('the same machine produces the same device signal', sigA.device === sigB.device);
check('the raw address is never part of the signals',
  !JSON.stringify(sigA).includes('203.0.113.9'));

// A VPN changes the network and nothing else — which is exactly why the device
// signal is there.
const viaVpn = {
  headers: { 'x-forwarded-for': '198.51.100.77', 'user-agent': 'Mozilla/5.0 Chrome/120' },
  socket: { remoteAddress: '198.51.100.77' },
};
const sigVpn = signupSignals(viaVpn, {
  email: 'someone-else@outlook.com', deviceFingerprint: 'abcdef0123456789abcdef',
});
check('a new email on a VPN still matches on the device',
  sigVpn.device === sigA.device && sigVpn.ip !== sigA.ip && sigVpn.emailRoot !== sigA.emailRoot);

// A dynamic home address moves within its block.
const sameBlock = signupSignals({
  headers: { 'x-forwarded-for': '203.0.113.40' }, socket: { remoteAddress: '203.0.113.40' },
}, { email: 'third@outlook.com' });
check('a different address in the same /24 matches on the subnet',
  sameBlock.subnet === sigA.subnet && sameBlock.ip !== sigA.ip);

const keysA = claimKeys(sigA);
check('the email is checked before the network, so the reason is the specific one',
  keysA[0].kind === 'email' && keysA.at(-1).kind === 'subnet',
  keysA.map(k => k.kind).join(' > '));
check('the user agent is recorded but never matched on',
  !!sigA.userAgent && !keysA.some(k => k.kind === 'userAgent'));
check('a signup with no fingerprint still claims on what it has',
  claimKeys(signupSignals(reqA, { email: 'nodevice@outlook.com' })).length === 3);

// Networks are shared by real people, so they tolerate more than one.
check('an inbox and a device get one trial each',
  (NETWORK_TRIAL_ALLOWANCE.email ?? 1) === 1 && (NETWORK_TRIAL_ALLOWANCE.device ?? 1) === 1);
check('a network tolerates several, because offices exist',
  NETWORK_TRIAL_ALLOWANCE.ip > 1 && NETWORK_TRIAL_ALLOWANCE.subnet > NETWORK_TRIAL_ALLOWANCE.ip,
  `ip ${NETWORK_TRIAL_ALLOWANCE.ip}, subnet ${NETWORK_TRIAL_ALLOWANCE.subnet}`);

/* ══ The claim is atomic ═════════════════════════════════════════════ */
group('Trial — claiming, against real Redis');

// Atomicity is the thing under test, so this runs against the real store: two
// signups arriving together must not both read "nobody has claimed this".
const claimEmail = `__trial_${RUN}__@ai4recruit.invalid`;
const claimKeysFor = [{ kind: 'email', value: claimEmail }];
cleanup.push(`trial:email:${claimEmail}`);

const first = await store.claimTrial(claimKeysFor);
check('the first signup gets the trial', first.granted && !first.refusedOn);

const second = await store.claimTrial(claimKeysFor);
check('the second is refused, and says which signal matched',
  !second.granted && second.refusedOn === 'email', second.refusedOn);

await store.releaseTrialClaim(claimKeysFor);
await store.releaseTrialClaim(claimKeysFor);
const afterRelease = await store.claimTrial(claimKeysFor);
check('a claim handed back frees the trial again', afterRelease.granted);
await store.releaseTrialClaim(claimKeysFor);

// Ten at once. Exactly one may win.
const raceEmail = `__trial_race_${RUN}__@ai4recruit.invalid`;
const raceKeys = [{ kind: 'email', value: raceEmail }];
cleanup.push(`trial:email:${raceEmail}`);

const raced = await Promise.all(
  Array.from({ length: 10 }, () => store.claimTrial(raceKeys)),
);
const granted = raced.filter(r => r.granted).length;
check('ten simultaneous signups on one inbox grant exactly one trial',
  granted === 1, `${granted} granted`);

const shared = `__trial_net_${RUN}__`;
cleanup.push(`trial:subnet:${shared}`);
const officeKeys = [{ kind: 'subnet', value: shared }];
const officeResults = [];
for (let i = 0; i < 6; i += 1) {
  // eslint-disable-next-line no-await-in-loop
  officeResults.push(await store.claimTrial(officeKeys, { allowance: NETWORK_TRIAL_ALLOWANCE }));
}
check('an office network gets several trials before it stops',
  officeResults.filter(r => r.granted).length === NETWORK_TRIAL_ALLOWANCE.subnet,
  `${officeResults.filter(r => r.granted).length} of 6 granted`);

/* ══ Long sends leave the request ════════════════════════════════════ */
group('Scale - bulk sends are queued, not inline');

const { enqueue, register: registerJob, runNext, getJob } = await import('../jobs/queue.js');
// Its own queue. The shared one is drained by whatever else is running -
// another test run, or a dev server's worker - and a stolen job makes this
// suite fail for a reason that has nothing to do with the code.
const TEST_QUEUE = `jobs:test:${RUN}`;
cleanup.push(TEST_QUEUE);
const { BATCH_SIZE } = await import('../services/mailer.js');

check('emails go out fifty at a time', BATCH_SIZE === 50, String(BATCH_SIZE));

const mailerSrc = (await import('node:fs')).readFileSync(
  new URL('../services/mailer.js', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');
check('there is a batch path that calls the provider once per fifty',
  /resend\.batch\.send\(/.test(mailerSrc));
check('calls are paced, because the provider rate-limits',
  /const GAP_MS/.test(mailerSrc) && /await pause\(GAP_MS\)/.test(mailerSrc));
check('messages carrying an attachment go one at a time',
  /export async function sendEachPaced/.test(mailerSrc));

// The routes must hand the work over rather than doing it themselves. Five
// hundred invitations inside one request is four minutes no browser holds.
const recruiterNow = (await import('node:fs')).readFileSync(
  new URL('../routes/recruiter.js', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

check('the bulk invite queues instead of sending inline',
  /enqueue\(INVITE_JOB/.test(recruiterNow) && /res\.status\(202\)/.test(recruiterNow));
check('the report send queues too',
  /enqueue\(REPORT_JOB/.test(recruiterNow));
check('neither route loops over recipients any more',
  !/for \(const row of valid\) \{/.test(recruiterNow)
  && !/for \(const session of chosen\) \{/.test(recruiterNow));
check('a single invite still sends immediately - one email needs no worker',
  /await sendEmail\(\{\s*\n\s*to: invite\.candidateEmail/.test(recruiterNow));
// Under the assessment, because that is where the app asks for it. This
// assertion was pinned to '/jobs/:jobId' and passed while the endpoint was
// unreachable - the route existed, just not at the address anyone dialled.
// tests/routes.test.mjs now checks both sides against each other.
check('there is a way to watch a queued send',
  /router\.get\('\/:id\/jobs\/:jobId'/.test(recruiterNow));
check('one recruiter cannot read another recruiter\'s recipient list',
  /job\.ownerEmail !== req\.user\.email/.test(recruiterNow));

// The queue itself, against real Redis - a fake queue proves nothing about
// whether a job survives the process that made it.
const jobKeys = [];
registerJob('__test_echo__', async (payload, ctx) => {
  await ctx.progress({ done: 1, total: 2, sent: 1 });
  await ctx.progress({ done: 2, total: 2, sent: 2 });
  return { seen: payload.n };
});

const queued = await enqueue('__test_echo__', { n: 7 }, { ownerEmail: 'owner@northwind.co', queue: TEST_QUEUE });
jobKeys.push(`job:${queued.id}`, `job:${queued.id}:progress`);
cleanup.push(...jobKeys);

check('a job is written before it is queued', queued.status === 'queued' && !!queued.id);

const foundWork = await runNext(TEST_QUEUE);
const ranJob = await getJob(queued.id);

check('the worker picks it up and runs it', foundWork && ranJob.status === 'done',
  `${foundWork} / ${ranJob.status}`);
check('the result is kept', ranJob.result?.seen === 7);

// The bug this locks down: progress lived on the job document, so the
// handler's "2 of 2" and the runner's "status: done" were two
// read-modify-writes on one value and the second erased the first. A job
// finished reporting zero progress - the one moment the number is worth
// having.
check('progress survives the completion write',
  ranJob.progress.done === 2 && ranJob.progress.sent === 2,
  JSON.stringify(ranJob.progress));

const queueSrc = (await import('node:fs')).readFileSync(
  new URL('../jobs/queue.js', import.meta.url), 'utf8',
);
check('progress is kept on its own key so it cannot be clobbered',
  /const progressKey = \(id\) =>/.test(queueSrc));
check('an unknown job type fails loudly rather than vanishing',
  /No handler registered for/.test(queueSrc));
check('a failed job is not retried behind the recruiter\'s back',
  /Retrying a half-finished send would email the people who already got/.test(queueSrc));

check('the queue is empty again', (await runNext(TEST_QUEUE)) === false);

/* ══ One bad address must not sink the batch ═════════════════════════ */
group('Scale - a rejected batch retries one at a time');

// The regression this locks down, which shipped and a recruiter hit: the
// provider rejects a batch whole, and every one of the fifty came back failed
// carrying the bad address's error. Four invitations reported as four
// failures when only two addresses were actually wrong - and the two real
// ones never went out at all. That is worse than not batching.
check('a rejected batch is retried individually rather than all marked failed',
  /retrying individually/.test(mailerSrc) && /await sendEachPaced\(batch\)/.test(mailerSrc));
check('the old whole-batch failure is gone',
  !/results\.push\(\.\.\.batch\.map\(m => \(\{ to: m\.to, sent: false, reason \}\)\)\)/.test(mailerSrc));

const { isUndeliverableDomain, UNDELIVERABLE_REASON } =
  await import('../domain/assessment/candidateRows.js');

// Addresses that are shaped correctly and can never receive mail. They pass
// every syntax check and fail at the provider, which is the worst place to
// find out - so they are refused at upload, where the row can still be fixed.
for (const bad of [
  'a@example.com', 'b@example.org', 'c@test.invalid',
  'd@sub.example', 'f@localhost', 'g@anything.invalid',
]) {
  check(`${bad} is refused before anything is sent`, isUndeliverableDomain(bad));
}
// Plausible-looking placeholders are NOT blocked: company.com and
// yourcompany.com are really registered, and refusing one would turn away a
// genuine candidate whose employer happens to own it.
for (const good of ['asha@gmail.com', 'hr@ai4recruit.com', 'a.b@my-company.co.in', 'x@yourcompany.com']) {
  check(`${good} is allowed through`, !isUndeliverableDomain(good));
}

check('the reason says what to do, not just that it failed',
  /reserved for examples/i.test(UNDELIVERABLE_REASON) && /real address/i.test(UNDELIVERABLE_REASON),
  UNDELIVERABLE_REASON);

// Both halves check the same rule, so the preview cannot promise a send the
// server will refuse. They are separate files because the two apps do not
// import from each other.
const sheetSrc = (await import('node:fs')).readFileSync(
  new URL('../../frontend/src/lib/candidateSheet.js', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');
const rowsSrc = (await import('node:fs')).readFileSync(
  new URL('../domain/assessment/candidateRows.js', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

const domainsFrom = (src) => {
  const block = src.slice(src.indexOf('UNDELIVERABLE_DOMAINS = new Set(['));
  return [...block.slice(0, block.indexOf(']')).matchAll(/'([^']+)'/g)].map(m => m[1]).sort();
};
check('the browser and the server refuse the same domains',
  domainsFrom(sheetSrc).join() === domainsFrom(rowsSrc).join(),
  `${domainsFrom(sheetSrc).length} vs ${domainsFrom(rowsSrc).length}`);
check('the preview applies the rule too',
  /isUndeliverableDomain\(r\.email\)/.test(sheetSrc));

// The template was the source of the example.com rows in the first place.
// The template uses the reserved domain deliberately: uploading it unedited
// is then refused at the door, with a reason that says what to do, rather
// than failing at the provider after the recruiter thought it had worked.
const templateBlock = sheetSrc.slice(sheetSrc.indexOf('downloadTemplate'));
check('the template uses the reserved domain, so an unedited upload is refused',
  /@example\.com/.test(templateBlock) && isUndeliverableDomain('x@example.com'));
check('and not a placeholder that is really somebody else\'s registered domain',
  !/@(yourcompany|company|mycompany|email)\.com/.test(templateBlock));

/* ══ Concurrent writes cannot lose each other ════════════════════════ */
group('Scale - the lock holds');

const { LockBusyError } = await import('../data/store.js');
const storeSrc = (await import('node:fs')).readFileSync(
  new URL('../data/store.js', import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

// The change that matters most here. withLock used to run the function anyway
// when it could not take the lock, which is exactly how a submission is lost:
// two callers read the same document and the second write erases the first.
check('a caller that cannot take the lock is refused, not let through',
  /if \(!token\) throw new LockBusyError\(key\)/.test(storeSrc));
check('the old fall-through is gone',
  !/Falls through and runs anyway/.test(storeSrc));
check('waiters back off so a burst becomes a queue, not a scramble',
  /gap = Math\.min\(gap \* 2, 400\)/.test(storeSrc));
check('the refusal is a 503 the client can safely retry',
  new LockBusyError('x').status === 503 && new LockBusyError('x').code === 'RECORD_BUSY');

const appSrc = (await import('node:fs')).readFileSync(
  new URL('../app.js', import.meta.url), 'utf8',
);
check('a busy record answers 503 with Retry-After, not 500',
  /err instanceof LockBusyError/.test(appSrc) && /Retry-After/.test(appSrc));

// Reading every user was four hundred sequential round trips at ten thousand
// accounts. One call per two hundred now.
check('bulk reads use MGET where the client has it',
  /typeof redis\.mget === 'function'/.test(storeSrc));
check('and fall back rather than failing if a batch is refused',
  /falling back to individual gets/.test(storeSrc));

/* ══ Reports render for attachment ═══════════════════════════════════ */
group('Reports - rendering for email');

const reportAssessment = { position: 'Backend Engineer', passingScore: 60, topics: [{ name: 'Node', type: 'mcq' }] };
const reportSession = {
  id: 's1', candidateName: 'Asha Menon', candidateEmail: 'asha@northwind.co',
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
