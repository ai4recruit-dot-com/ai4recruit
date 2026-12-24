/*
 * Client domains: which database a key goes to, what a client's admin sees,
 * and what the connection check tells the operator to fix.
 *
 *   npm run test:client-domains
 *
 * No network and no database: the two databases are recorders and the
 * client's website is a stub.
 */
import {
  isHiringKey, keyOf, routeByTenant, runForDeployment, runInMainDatabase, siteUrl,
} from '../data/tenant.js';
import { buildStudents, assessmentRows, matchesStage } from '../domain/clientAdmin/students.js';
import { runConnectionCheck, detectHosting } from '../domain/deployments/check.js';
import { newClientAccount, sessionLogin, resetSubject, emailFromReset } from '../domain/deployments/clientLogins.js';
import { licenceState } from '../domain/licence/licence.js';
import { allSnippets } from '../../frontend/src/lib/deploymentSnippets.js';

const results = [];
const check = (label, pass, detail = '') => results.push({ label, pass: !!pass, detail });

/* ── Routing between the databases ───────────────────────────────────── */
const hiring = ['assessment:1', 'assessment:1:sessions', 'assessments:a@b.c', 'assessments_index', 'interview:1', 'interviews:a',
  'room:1', 'offer:1', 'offers:a', 'opening:1:seen', 'openings:a', 'otp:1:a', 'verified:1:a', 'answer-image:1:2',
  'assessment-draft:1', 'lock:assessment:1', 'opening:*:seen',
  'client-logins:1', 'lock:client-logins:1'];
const platform = ['user:a', 'users_index', 'admin:a', 'support:1', 'privacy-request:1', 'deployment:1', 'deployment-url:x',
  'trial:ip:1', 'ratelimit:login:1', 'logo:a', 'pwreset:1', 'jobs:pending', 'job:1', 'ai:settings', 'lock:user:a', 'healthcheck'];
check('hiring keys belong to the client database', hiring.every(isHiringKey), hiring.filter(k => !isHiringKey(k)).join());
check('platform keys never do', !platform.some(isHiringKey), platform.filter(isHiringKey).join());
check('the key is found in every argument shape',
  keyOf('exec', [['DELIFEQ', 'lock:x', 't']]) === 'lock:x' && keyOf('eval', ['lua', ['k'], []]) === 'k'
  && keyOf('scan', ['0', { match: 'offer:*' }]) === 'offer:*' && keyOf('mget', ['a', 'b']) === 'a' && keyOf('del', [['a']]) === 'a');

const recorder = (name) => ({ get: async (k) => `${name}:${k}` });
const db = routeByTenant(recorder('v1'), recorder('v2'));
const site = { id: 'd1', publicUrl: 'https://www.example.com/campus' };
const own = siteUrl();
check('our own site reads v1', await db.get('assessment:1') === 'v1:assessment:1');
check('a client site reads its students from v2', await runForDeployment(site, () => db.get('assessment:1')) === 'v2:assessment:1');
check('a client site still reads the account from v1', await runForDeployment(site, () => db.get('user:a')) === 'v1:user:a');
check('the choice survives an await', await runForDeployment(site, async () => {
  await new Promise(r => setTimeout(r, 5));
  return db.get('offer:1');
}) === 'v2:offer:1');
check('and can be switched back', await runForDeployment(site, () => runInMainDatabase(() => db.get('offer:1'))) === 'v1:offer:1');
const half = routeByTenant(recorder('v1'), null);
const refused = await runForDeployment(site, () => half.get('assessment:1')).then(() => null, e => e.code);
check('without a client database it fails rather than using v1', refused === 'NO_CLIENT_DATABASE', String(refused));
check('links follow the site', runForDeployment(site, siteUrl) === site.publicUrl && siteUrl() === own);

/* ── What the client's admin sees ────────────────────────────────────── */
const records = [
  { id: 'a1', position: 'Dev', createdAt: '2026-01-01', invites: [
    { candidateEmail: 'X@s.edu', candidateName: 'X', invitedAt: '2026-01-01' },
    { candidateEmail: 'y@s.edu', candidateName: 'Y', invitedAt: '2026-01-01' }],
  sessions: [{ id: 's1', candidateEmail: 'x@s.edu', candidateName: 'X', status: 'completed', totalScore: 8, totalPossible: 10, startedAt: '2026-01-02', completedAt: '2026-01-03', decision: 'shortlisted' }] },
  { id: 'a2', position: 'QA', createdAt: '2026-02-01', invites: [], sessions: [{ id: 's2', candidateEmail: 'x@s.edu', status: 'in-progress', startedAt: '2026-02-02', totalScore: 0, totalPossible: 0 }] },
];
const students = buildStudents(records);
const x = students.find(s => s.email === 'x@s.edu');
check('one row per person, whatever the case of the email', students.length === 2 && x.attempts.length === 2);
check('the furthest stage, best score and shortlist are kept', x.stage === 'completed' && x.bestPercent === 80 && x.shortlisted);
check('invited only', matchesStage(students.find(s => s.email === 'y@s.edu'), 'invited'));
check('assessments are counted', assessmentRows(records).find(a => a.id === 'a1').students === 2);

/* ── The connection check ────────────────────────────────────────────── */
const PAGE = '<meta name="ai4recruit-app" content="1"><script type="module" src="https://www.ai4recruit.com/assets/i.js"></script>';
const deployment = { publicUrl: 'https://c.example.com/campus', origin: 'https://c.example.com', basePath: '/campus', status: 'live' };
const stub = (routes) => async (url) => {
  const [status, body, headers] = routes[url] || [404, 'nope', {}];
  const res = new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });
  Object.defineProperty(res, 'url', { value: url });
  return res;
};
const working = {
  'https://c.example.com/': [200, 'home', { 'x-vercel-id': 'x' }],
  'https://c.example.com/campus': [200, PAGE, {}],
  'https://c.example.com/campus/': [200, PAGE, {}],
  'https://www.ai4recruit.com/assets/i.js': [200, '', { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }],
  'https://c.example.com/campus/sitemap.xml': [200, '<urlset>https://c.example.com/campus/</urlset>', {}],
};
const good = await runConnectionCheck(deployment, { fetchImpl: stub(working) });
check('a working site passes', good.ok && good.hosting === 'vercel' && good.details.every(s => s.ok), JSON.stringify(good.details.filter(s => !s.ok)));
const { 'https://c.example.com/campus/': _gone, ...noSlash } = working;
const slash = await runConnectionCheck(deployment, { fetchImpl: stub(noSlash) });
const step = slash.details.find(s => s.step === 'Address with a closing slash');
check('a missing closing slash is named, with the fix', !slash.ok && step && !step.ok && step.fix.some(f => f.includes('/campus/(.*)')));
const none = await runConnectionCheck(deployment, { fetchImpl: stub({}) });
check('a missing rule lists what to do', !none.ok && none.details[0].fix?.length > 0);
check('unknown hosting is not guessed', detectHosting(new Headers()) === null);

const snippets = allSnippets({ ...deployment, slug: 'campus', clientName: 'C' }, { upstream: 'https://up.example', apiOrigin: 'https://api.example' });
check('every snippet names the path and the upstream', Object.values(snippets).every(s => s.includes('/campus') && s.includes('up.example')),
  Object.entries(snippets).filter(([, s]) => !s.includes('up.example')).map(([k]) => k).join());
check('the Vercel rule covers the closing slash', snippets.vercel.includes('"/campus/(.*)"') && !snippets.vercel.includes('"/campus/:path*"'));

/* ── The login the super admin makes ─────────────────────────────────── */
const iat = 1_800_000_000;
const logins = [
  { id: 'l1', role: 'admin', email: 'a@c.com', passwordChangedAt: null },
  { id: 'l2', role: 'recruiter', email: 'a@c.com', passwordChangedAt: new Date((iat + 60) * 1000).toISOString() },
];
check('a login opens its own panel', sessionLogin(logins, 'admin', { loginId: 'l1', iat }).valid);
check('and not the other one', !sessionLogin(logins, 'recruiter', { loginId: 'l1', iat }).valid);
check('a new password ends older sessions', !sessionLogin(logins, 'recruiter', { loginId: 'l2', iat }).valid
  && sessionLogin(logins, 'recruiter', { loginId: 'l2', iat: iat + 60 }).valid);
check('a removed login is signed out', !sessionLogin([], 'admin', { loginId: 'l1', iat }).valid);
check('the customer account stands in only until a login exists', sessionLogin([], 'admin', { iat }).valid && !sessionLogin(logins, 'admin', { iat }).valid);
check('a reset link belongs to one client', emailFromReset('d1', resetSubject('d1', 'A@c.com')) === 'a@c.com'
  && emailFromReset('d2', resetSubject('d1', 'a@c.com')) === null && emailFromReset('d1', 'a@c.com') === null);
check('a new client account is read-only until it has a licence',
  licenceState(newClientAccount({ email: 'n@c.com', name: 'N', company: 'C', passwordHash: 'x', now: new Date().toISOString() })).active === false);

for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.label}${r.pass || !r.detail ? '' : `  -> ${r.detail}`}`);
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
