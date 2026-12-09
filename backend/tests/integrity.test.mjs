/*
 * Assessment-integrity suite.
 *
 *   npm run test:integrity
 *
 * Covers the gaps the QA image listed as "Real gap", plus the in-flight rule:
 *
 *   sequence   topic access out of order - currentTopicIndex was never read
 *   timing     per-question / per-topic deadline was purely client-side
 *   flight     one assessment generation at a time per account
 *
 * The sequence and timing rules are pure functions, so they are exercised
 * directly. The flight lock is a Redis primitive, so it runs against the real
 * store with throwaway keys that are deleted afterwards.
 */
import 'dotenv/config';
delete process.env.RESEND_API_KEY;

const results = [];
let currentGroup = '';
const group = (n) => { currentGroup = n; };
const check = (label, pass, detail = '') =>
  results.push({ group: currentGroup, label, pass: !!pass, detail });

/* ══════════════════════════════════════════════════════════════════════
   Topic order
   ══════════════════════════════════════════════════════════════════════ */
group('Topic sequence (image: "Real gap")');

const {
  nextTopicDue, topicAccessError, topicAllowanceSeconds, lateness, graceSeconds,
} = await import('../domain/assessment/topicGate.js');

const assessment = {
  topics: [
    { name: 'React', type: 'mcq', timePerQuestion: 60 },
    { name: 'SQL', type: 'mcq', timePerQuestion: 90 },
    { name: 'Coding', type: 'code', timeLimit: 1800 },
  ],
};

const fresh = { topicResults: [] };
check('a fresh session is due topic 0', nextTopicDue(assessment, fresh) === 0);
check('topic 0 is allowed', topicAccessError(assessment, fresh, 0) === null);

const skipped = topicAccessError(assessment, fresh, 2);
check('jumping straight to the last topic is refused', skipped?.status === 409, `HTTP ${skipped?.status}`);
check('  with a code the client can act on', skipped?.code === 'TOPIC_OUT_OF_SEQUENCE');
check('  and it says which topic is actually next', skipped?.nextTopicIndex === 0,
  String(skipped?.nextTopicIndex));

const oneDone = { topicResults: [{ topicIndex: 0 }] };
check('after topic 0, topic 1 is due', nextTopicDue(assessment, oneDone) === 1);
check('topic 1 is now allowed', topicAccessError(assessment, oneDone, 1) === null);
check('topic 2 is still refused', topicAccessError(assessment, oneDone, 2)?.status === 409);

const replay = topicAccessError(assessment, oneDone, 0);
check('re-requesting a submitted topic is refused', replay?.status === 400, `HTTP ${replay?.status}`);
check('  as already-submitted, not out-of-sequence',
  replay?.code === 'TOPIC_ALREADY_SUBMITTED', replay?.code);

// Out-of-range and nonsense indexes.
for (const [label, idx] of [['negative', -1], ['past the end', 99], ['not a number', NaN]]) {
  const bad = topicAccessError(assessment, fresh, idx);
  check(`an index that is ${label} is a 404`, bad?.status === 404, `HTTP ${bad?.status}`);
}

// Completed session.
const allDone = { topicResults: [{ topicIndex: 0 }, { topicIndex: 1 }, { topicIndex: 2 }] };
check('a finished session is due nothing', nextTopicDue(assessment, allDone) === 3);

// Out-of-order results must not confuse the calculation.
const gapped = { topicResults: [{ topicIndex: 1 }] };
check('a gap in the results still points at the lowest missing topic',
  nextTopicDue(assessment, gapped) === 0, String(nextTopicDue(assessment, gapped)));

/* ══════════════════════════════════════════════════════════════════════
   Timing
   ══════════════════════════════════════════════════════════════════════ */
group('Server-side deadline (image: "Real gap")');

check('an MCQ topic is priced per question',
  topicAllowanceSeconds(assessment.topics[0], 10) === 600, String(topicAllowanceSeconds(assessment.topics[0], 10)));
check('a code topic uses its own limit',
  topicAllowanceSeconds(assessment.topics[2], 3) === 1800);
check('a code topic with no limit falls back to 45 minutes',
  topicAllowanceSeconds({ type: 'code' }, 1) === 2700);
check('an MCQ topic with no per-question time has no deadline',
  topicAllowanceSeconds({ type: 'mcq' }, 10) === null);

const NOW = Date.parse('2026-09-08T12:00:00Z');
const ago = (seconds) => new Date(NOW - seconds * 1000).toISOString();

check('grace is 25%, floored at a minute', graceSeconds(600) === 150 && graceSeconds(60) === 60,
  `${graceSeconds(600)} / ${graceSeconds(60)}`);

check('submitting inside the allowance is not late',
  lateness(ago(300), 600, NOW) === null);
check('submitting inside the grace margin is not late',
  lateness(ago(700), 600, NOW) === null, 'allowance 600 + grace 150');
check('an hour over a ten-minute topic IS late',
  lateness(ago(3600), 600, NOW) !== null);

const late = lateness(ago(3600), 600, NOW);
check('  and reports how far over', late?.overBySeconds === 3600 - 750, String(late?.overBySeconds));
check('  along with what it was allowed', late?.allowanceSeconds === 600);

check('no recorded start time means no verdict - it cannot be held against them',
  lateness(null, 600, NOW) === null);
check('no allowance means no verdict', lateness(ago(9999), null, NOW) === null);
check('a clock that ran backwards is ignored rather than flagged',
  lateness(new Date(NOW + 5000).toISOString(), 600, NOW) === null);

/* ══════════════════════════════════════════════════════════════════════
   One generation at a time
   ══════════════════════════════════════════════════════════════════════ */
group('Single-flight (user report: second tab)');

const { store, redis } = await import('../data/store.js');
const RUN = Date.now().toString(36);
const NAME = `test-flight:${RUN}`;
const cleanup = [`flight:${NAME}`];

const first = await store.acquireNamedLock(NAME, 30);
check('the first request takes the lock', !!first);

const second = await store.acquireNamedLock(NAME, 30);
check('a second request while it is held is refused', second === null,
  second ? 'GRANTED - leak' : 'refused');

check('releasing with the wrong token does nothing',
  (await store.releaseNamedLock(NAME, 'not-my-token')) === false);
check('  so the lock is still held', (await store.acquireNamedLock(NAME, 30)) === null);

check('releasing with the right token works', (await store.releaseNamedLock(NAME, first)) === true);

const third = await store.acquireNamedLock(NAME, 30);
check('and the next request can then proceed', !!third);
await store.releaseNamedLock(NAME, third);

check('releasing a lock nobody holds is harmless',
  (await store.releaseNamedLock(NAME, 'anything')) === false);

// Two accounts must not block each other.
const A = `test-flight-a:${RUN}`;
const B = `test-flight-b:${RUN}`;
cleanup.push(`flight:${A}`, `flight:${B}`);
const lockA = await store.acquireNamedLock(A, 30);
const lockB = await store.acquireNamedLock(B, 30);
check('two different accounts can generate at the same time', !!lockA && !!lockB);
await store.releaseNamedLock(A, lockA);
await store.releaseNamedLock(B, lockB);

/* ── The route wires it in the right order ───────────────────────────── */
const recruiterSrc = (await import('node:fs')).readFileSync(
  new URL('../routes/recruiter.js', import.meta.url), 'utf8',
);
// Compared inside the route definition, not against the whole file - the
// middleware is also named in the import at the top, and that always comes
// first. Getting this wrong was the previous version of this assertion.
// Line endings normalised first: this file is CRLF on Windows, so a needle
// written with \n silently matches nothing.
const normalised = recruiterSrc.replace(/\r\n/g, '\n');
const routeStart = normalised.indexOf("router.post(\n  '/',");
const createRoute = normalised.slice(
  routeStart,
  normalised.indexOf('async (req, res) => {', routeStart),
);
const flightAt = createRoute.indexOf("singleFlight('assessment-create'");
const quotaAt = createRoute.indexOf('enforceAssessmentQuota');

check('the create route is guarded', flightAt !== -1);
check('the lock runs BEFORE the quota, so a refused request spends nothing',
  flightAt !== -1 && quotaAt !== -1 && flightAt < quotaAt,
  `flight@${flightAt} quota@${quotaAt} within the route`);

const candidateSrc = (await import('node:fs')).readFileSync(
  new URL('../routes/candidate.js', import.meta.url), 'utf8',
);
check('every topic endpoint (questions, photo upload, submit) calls the gate',
  (candidateSrc.match(/topicAccessError\(assessment, session, idx\)/g) || []).length === 3,
  `${(candidateSrc.match(/topicAccessError\(/g) || []).length} call(s)`);
check('the topic start time is written once, not on every reload',
  candidateSrc.includes('if (!session.topicStartedAt?.[idx])'));
check('an overrun is filed as a proctoring event',
  candidateSrc.includes("type: 'time-overrun'"));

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
(await import('node:fs')).writeFileSync(
  new URL('./integrity-results.txt', import.meta.url), `${out}\n`, 'utf8',
);
console.log(out);
process.exit(pass === results.length ? 0 : 1);
