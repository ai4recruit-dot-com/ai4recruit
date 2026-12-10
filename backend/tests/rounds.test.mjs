/*
 * Shortlisting and the next round.
 *
 *   node backend/tests/rounds.test.mjs
 *
 * What each group is protecting:
 *
 *   decision   a recruiter can mark only their own candidates, only finished
 *              attempts, and only with a known decision
 *   advance    only shortlisted candidates move on, only to an assessment the
 *              recruiter owns, and the allowance is checked before anything is
 *              linked or queued
 *   links      the two rounds and each moved attempt point at each other
 *
 * Runs against the in-memory store. The paths that would queue a real send are
 * not driven here - the shared queue is drained by live workers - so the happy
 * path is covered by the "already invited" case, which links without sending,
 * and by the quota case, which proves the allowance is asked for.
 */
import 'dotenv/config';

delete process.env.RESEND_API_KEY;

import { memoryStore, chainOf, callChain, makeReq, RUN } from './helpers/harness.mjs';

const results = [];
let currentGroup = '';
const group = (name) => { currentGroup = name; };
const check = (label, pass, detail = '') =>
  results.push({ group: currentGroup, label, pass: !!pass, detail });

const { store } = await import('../data/store.js');
const { db } = memoryStore(store);
const recruiter = (await import('../routes/recruiter.js')).default;

const decisionChain = chainOf(recruiter, 'post', '/:id/sessions/decision');
const advanceChain = chainOf(recruiter, 'post', '/:id/rounds/advance');
const detailChain = chainOf(recruiter, 'get', '/:id');

const owner = { email: `rounds-owner-${RUN}@northwind.co`, name: 'Round Owner', plan: 'growth' };
const stranger = { email: `rounds-other-${RUN}@northwind.co`, name: 'Someone Else', plan: 'growth' };
db.users.set(owner.email, owner);
db.users.set(stranger.email, stranger);

const session = (id, email, status = 'completed', extra = {}) => ({
  id, candidateName: `Cand ${id}`, candidateEmail: email, status,
  topicResults: [], totalScore: 5, totalPossible: 10, ...extra,
});

const round1 = {
  id: `r1-${RUN}`,
  recruiterId: owner.email,
  position: 'CRM Lead',
  topics: [{ name: 'CRM', type: 'mcq', timePerQuestion: 60, questionSets: [[]] }],
  invites: [],
  sessions: [
    session('s1', 'asha@northwind.co'),
    session('s2', 'ravi@northwind.co'),
    session('s3', 'meera@northwind.co', 'in-progress'),
  ],
};
const round2 = {
  id: `r2-${RUN}`,
  recruiterId: owner.email,
  position: 'CRM Lead - Panel',
  topics: [{ name: 'CRM', type: 'mcq', timePerQuestion: 60, questionSets: [[]] }],
  invites: [{ candidateName: 'Cand s1', candidateEmail: 'asha@northwind.co', invitedAt: new Date().toISOString() }],
  sessions: [],
};
const foreign = {
  id: `rx-${RUN}`,
  recruiterId: stranger.email,
  position: 'Not yours',
  topics: [],
  invites: [],
  sessions: [],
};
for (const a of [round1, round2, foreign]) db.assessments.set(a.id, a);

const decide = (user, id, body) => callChain(decisionChain, makeReq({ user, params: { id }, body }));
const advance = (user, id, body) => callChain(advanceChain, makeReq({ user, params: { id }, body }));

/* ══ Decisions ════════════════════════════════════════════════════════ */
group('Decision - who and what can be marked');

let r = await decide(stranger, round1.id, { sessionIds: ['s1'], decision: 'shortlisted' });
check('another recruiter cannot mark these candidates', r.status === 403, `HTTP ${r.status}`);

r = await decide(owner, round1.id, { sessionIds: ['s1'], decision: 'hired' });
check('an unknown decision is refused', r.status === 400, `HTTP ${r.status}`);

r = await decide(owner, round1.id, { sessionIds: [], decision: 'shortlisted' });
check('an empty selection is refused', r.status === 400, `HTTP ${r.status}`);

r = await decide(owner, round1.id, { sessionIds: ['s1', 's3'], decision: 'shortlisted' });
check('shortlisting answers 200', r.status === 200, `HTTP ${r.status}`);
check('only the finished attempt is marked',
  r.body?.updated?.length === 1 && r.body.updated[0].id === 's1', JSON.stringify(r.body?.updated));
check('the mark is stored with a time',
  round1.sessions[0].decision === 'shortlisted' && !!round1.sessions[0].decidedAt);
check('an attempt still running is left alone', !round1.sessions[2].decision);

r = await decide(owner, round1.id, { sessionIds: ['s2'], decision: 'rejected' });
check('rejecting is stored', r.status === 200 && round1.sessions[1].decision === 'rejected');

r = await decide(owner, round1.id, { sessionIds: ['s2'], decision: null });
check('a mark can be cleared', r.status === 200 && round1.sessions[1].decision === null
  && round1.sessions[1].decidedAt === null);

/* ══ Advance: the guards ══════════════════════════════════════════════ */
group('Advance - only shortlisted, only to your own assessment');

r = await advance(stranger, round1.id, { sessionIds: ['s1'], targetAssessmentId: round2.id });
check('another recruiter cannot move these candidates', r.status === 403, `HTTP ${r.status}`);

r = await advance(owner, round1.id, { sessionIds: ['s1'], targetAssessmentId: foreign.id });
check('another recruiter\'s assessment reads as not found', r.status === 404, `HTTP ${r.status}`);

r = await advance(owner, round1.id, { sessionIds: ['s1'], targetAssessmentId: round1.id });
check('a round cannot follow itself', r.status === 400, `HTTP ${r.status}`);

r = await advance(owner, round1.id, { sessionIds: ['s1', 's2'], targetAssessmentId: round2.id });
check('a candidate who is not shortlisted is refused',
  r.status === 400 && r.body?.code === 'NOT_SHORTLISTED', `HTTP ${r.status} ${r.body?.code || ''}`);

r = await advance(owner, round1.id, { sessionIds: ['nope'], targetAssessmentId: round2.id });
check('an unknown attempt is refused', r.status === 400, `HTTP ${r.status}`);
check('nothing was linked by the refusals', !round2.round && !round1.nextRounds && !round1.sessions[0].advancedTo);

/* ══ Advance: the allowance is asked for before anything is linked ════ */
group('Advance - the allowance');

// Ravi is shortlisted and not yet invited to round 2, so this would send.
await decide(owner, round1.id, { sessionIds: ['s2'], decision: 'shortlisted' });
const realReserve = store.reserveQuota;
let asked = null;
store.reserveQuota = async (email, kind, limitOf, period, count) => {
  asked = { email, kind, count };
  return { ok: false, used: 10, limit: 10, remaining: 0 };
};
r = await advance(owner, round1.id, { sessionIds: ['s2'], targetAssessmentId: round2.id });
store.reserveQuota = realReserve;

check('moving on counts against the candidate allowance',
  asked?.kind === 'candidate' && asked?.count === 1 && asked?.email === owner.email, JSON.stringify(asked));
check('an exhausted allowance refuses with the quota code',
  r.status === 403 && r.body?.code === 'CANDIDATE_QUOTA_EXCEEDED', `HTTP ${r.status} ${r.body?.code || ''}`);
check('a refused move links nothing', !round2.round && !round1.sessions[1].advancedTo);

/* ══ Advance: links, without a send ═══════════════════════════════════ */
group('Advance - the rounds point at each other');

// Asha is already on round 2's invite list, so nothing is queued.
r = await advance(owner, round1.id, { sessionIds: ['s1'], targetAssessmentId: round2.id });
check('an already-invited candidate answers 200 with nothing queued',
  r.status === 200 && r.body?.queued === 0, `HTTP ${r.status} ${JSON.stringify(r.body)}`);
check('round 2 knows it is round 2 of round 1',
  round2.round?.number === 2 && round2.round?.previousAssessmentId === round1.id, JSON.stringify(round2.round));
check('round 1 lists round 2 as its next round',
  Array.isArray(round1.nextRounds) && round1.nextRounds.includes(round2.id));
check('the attempt records where the candidate went',
  round1.sessions[0].advancedTo?.assessmentId === round2.id);
check('candidates who were not moved are untouched', !round1.sessions[1].advancedTo);

// Doing it again must not stack a second link.
await advance(owner, round1.id, { sessionIds: ['s1'], targetAssessmentId: round2.id });
check('moving the same person twice does not duplicate the link',
  round1.nextRounds.filter(id => id === round2.id).length === 1);

/* ══ Detail view ══════════════════════════════════════════════════════ */
group('Detail - what the pipeline is given');

const d1 = await callChain(detailChain, makeReq({ user: owner, params: { id: round1.id } }));
check('round 1 shows its next round by name',
  d1.body?.nextRounds?.[0]?.id === round2.id && d1.body.nextRounds[0].position === round2.position
  && d1.body.nextRounds[0].number === 2, JSON.stringify(d1.body?.nextRounds));
const s1 = d1.body?.sessions?.find(s => s.id === 's1');
check('each attempt carries its mark and where it went',
  s1?.decision === 'shortlisted' && s1?.advancedTo?.assessmentId === round2.id);

const d2 = await callChain(detailChain, makeReq({ user: owner, params: { id: round2.id } }));
check('round 2 names the round before it',
  d2.body?.round?.number === 2 && d2.body.round.previousAssessmentId === round1.id
  && d2.body.round.previousPosition === round1.position, JSON.stringify(d2.body?.round));

/* ══ Invitation email ═════════════════════════════════════════════════ */
group('Invitation - a later round says so');

const { buildInviteEmail } = await import('../email/inviteEmail.js');
const first = buildInviteEmail(round1, { candidateName: 'Asha' }, 'Owner');
const second = buildInviteEmail(round2, { candidateName: 'Asha' }, 'Owner');
check('a first-round invite is unchanged', !/Round \d/.test(first.subject) && !/Round \d/.test(first.html));
check('a round-2 invite names the round', /Round 2/.test(second.subject) && /Round 2/.test(second.html), second.subject);

/* ── Report ──────────────────────────────────────────────────────────── */
const pass = results.filter(x => x.pass).length;
const lines = [];
let last = '';
for (const x of results) {
  if (x.group !== last) { lines.push(`\n── ${x.group} ──`); last = x.group; }
  lines.push(`${x.pass ? 'PASS' : 'FAIL'}  ${x.label}${x.detail ? `  -> ${x.detail}` : ''}`);
}
lines.push(`\n${pass}/${results.length} passed`);
console.log(lines.join('\n'));
process.exit(pass === results.length ? 0 : 1);
