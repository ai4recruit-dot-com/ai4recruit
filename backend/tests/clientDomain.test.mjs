/*
 * Client domains: which database a key goes to, what a client's admin sees,
 * and what the connection check tells the operator to fix.
 *
 *   npm run test:client-domains
 *
 * No network and no database: the two databases are recorders and the
 * client's website is a stub.
 */
import jwt from 'jsonwebtoken';
import {
  isHiringKey, keyOf, routeByTenant, runForDeployment, runInMainDatabase, siteUrl,
} from '../data/tenant.js';
import { buildStudents, matchesStage } from '../domain/clientAdmin/students.js';
import { runConnectionCheck, detectHosting } from '../domain/deployments/check.js';
import { newClientAccount, sessionLogin, resetSubject, emailFromReset } from '../domain/deployments/clientLogins.js';
import { licenceState, publicLicence } from '../domain/licence/licence.js';
import { openingAllowance, assessmentAllowance } from '../domain/billing/plans.js';
import { sectionNameFrom } from '../domain/deployments/url.js';
import { openKey, sealKey } from '../services/clientAi.js';
import { testClientKey } from '../services/llm.js';
import { copyIsDue, decide, fingerprint } from '../domain/deployments/copyData.js';
import { clientDomain } from '../middleware/clientDomain.js';
import { env } from '../config/env.js';
import { allSnippets } from '../../frontend/src/lib/deploymentSnippets.js';
import { guideBlocks, readRules, setupGuidePdf } from '../domain/deployments/setupGuide.js';

const results = [];
const check = (label, pass, detail = '') => results.push({ label, pass: !!pass, detail });

/* ── Routing between the databases ───────────────────────────────────── */
const hiring = ['assessment:1', 'assessment:1:sessions', 'assessments:a@b.c', 'assessments_index', 'interview:1', 'interviews:a',
  'room:1', 'offer:1', 'offers:a', 'opening:1:seen', 'openings:a', 'otp:1:a', 'verified:1:a', 'answer-image:1:2',
  'assessment-draft:1', 'lock:assessment:1', 'opening:*:seen',
  'client-logins:1', 'lock:client-logins:1', 'client-ai:1:keys', 'client-ai:1:settings', 'hiring-copy:a'];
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
for (const [name, value, hosting] of [
  ['server', 'AkamaiGHost', 'akamai'], ['akamai-grn', '0.1', 'akamai'], ['x-azure-ref', 'abc', 'azure'], ['server', 'Microsoft-IIS/10.0', 'iis'], ['server', 'nginx', 'nginx'],
]) check(`${name}: ${value} is ${hosting}`, detectHosting(new Headers({ [name]: value })) === hosting);
const onAkamai = await runConnectionCheck(deployment, { fetchImpl: async () => new Response('no', { status: 404, headers: { server: 'AkamaiGHost' } }) });
check('on Akamai the rule goes below the others', onAkamai.hosting === 'akamai' && onAkamai.details.some(s => s.fix?.some(x => /below the other rules/.test(x))), JSON.stringify(onAkamai.details[0]));

const snippets = allSnippets({ ...deployment, slug: 'campus', clientName: 'C' }, { upstream: 'https://up.example', apiOrigin: 'https://api.example' });
check('every snippet names the path and the upstream', Object.values(snippets).every(s => s.includes('/campus') && s.includes('up.example')),
  Object.entries(snippets).filter(([, s]) => !s.includes('up.example')).map(([k]) => k).join());
const cloud = { upstream: 'https://up.example', apiOrigin: 'https://api.example' };
const whole = allSnippets({ publicUrl: 'https://careers.c.co.in', origin: 'https://careers.c.co.in', basePath: '/', slug: 'careers', clientName: 'C' }, cloud);
check('no snippet has a hole in it', [snippets, whole].every(set => Object.values(set).every(s => !/undefined|null|NaN/.test(s))));
check('Akamai: both addresses of the path, the host header and the sitemap', ['/campus  and  /campus/*', 'Origin Hostname', '/api/public/deployment/campus/sitemap.xml'].every(x => snippets.akamai.includes(x)));
const iisRule = new RegExp(/match url="(\^campus\(.*?)"/.exec(snippets.iis)[1]);
check('IIS: the path and what is under it, not a longer name', ['campus', 'campus/', 'campus/login'].every(p => iisRule.test(p)) && !iisRule.test('campus-life') && !iisRule.test('x/campus'));
check('a subdomain is suggested next to the main site, and kept when there is one', snippets.subdomain.includes('careers.c.example.com')
  && whole.subdomain.includes('Own subdomain - https://careers.c.co.in ') && whole.subdomain.includes('already has that address'), snippets.subdomain.split('\n')[0]);

/* ── The guide for the web team ──────────────────────────────────────── */
const guided = { ...deployment, clientName: 'C Ltd', lastCheck: { hosting: 'akamai' } };
const rules = readRules(snippets);
const said = JSON.stringify(guideBlocks(guided, { rules, ...cloud }));
check('the guide has every hosting, with this address in it', ['nginx', 'apache', 'iis', 'cloudflare', 'akamai', 'cloudfront', 'azure', 'vercel', 'netlify', 'render', 'node', 'any'].every(k => said.includes(JSON.stringify(rules[k].trimEnd()).slice(1, -1)))
  && said.includes(deployment.publicUrl) && !/undefined|\bnull\b/.test(said));
check('and names the hosting the last check found', said.includes('Start with \\"Akamai\\"'));
check('it does not say what we use ourselves', !/our Vercel|super.?admin|DATABASE|onrender/i.test(said));
const pdf = await setupGuidePdf(guided, { rules, ...cloud });
check('it is a PDF, also when the API address is not set', pdf.subarray(0, 4).toString() === '%PDF' && (await setupGuidePdf({ ...guided, basePath: '/' }, { rules, upstream: cloud.upstream, apiOrigin: '' })).length > 5000);
let missing = null;
try { readRules({ nginx: 'x' }); } catch (err) { missing = err; }
check('a request without the rules is refused', missing?.status === 400);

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

/* ── The free trial's limit ──────────────────────────────────────────── */
const now = new Date();
const account = (kind, usage) => ({
  email: 't@c.com', createdAt: now.toISOString(), usage,
  ...(kind === 'licence'
    ? { licence: { status: 'active', startsAt: new Date(now - 86_400_000).toISOString(), endsAt: new Date(+now + 86_400_000).toISOString() } }
    : { trialStartedAt: now.toISOString(), trialGranted: true }),
});
const full = { freeAssessmentsUsed: 5, freeOpeningsUsed: 4 };
check('a trial allows 5 assessments and 5 jobs, counted apart',
  !assessmentAllowance(account('trial', full)).allowed && openingAllowance(account('trial', full)).remaining === 1
  && !openingAllowance(account('trial', { freeOpeningsUsed: 5 })).allowed);
check('a licence has no limit', assessmentAllowance(account('licence', full)).unlimited && openingAllowance(account('licence', full)).unlimited);
const shown = publicLicence(licenceState(account('trial', full)), account('trial', full)).roles;
check('the panels are given both counts', shown.used === 5 && shown.limit === 5 && shown.jobs.used === 4 && shown.jobs.limit === 5, JSON.stringify(shown));

/* ── The client's own AI key ─────────────────────────────────────────── */
const sealed = sealKey('sk-example-key-1234', 'd1');
check('an AI key is stored encrypted and opens for its own client', !sealed.includes('1234') && openKey(sealed, 'd1') === 'sk-example-key-1234');
check('and for no other client, nor once altered', openKey(sealed, 'd2') === null && openKey(`${sealed.slice(0, -2)}AA`, 'd1') === null && openKey('x', 'd1') === null);

/* ── Bringing over what the account made on our own site ─────────────── */
const v = (n) => ({ id: 'a1', n });
const mark = fingerprint(v(1));
check('what was never copied is added', decide(v(1), null, undefined) === 'add');
check('the same value again is left, and only noted if it was not', decide(v(1), v(1), mark) === null && decide(v(1), v(1), undefined) === 'mark');
check('a newer version replaces an untouched copy', decide(v(2), v(1), mark) === 'update');
check('what the client changed is never written over', decide(v(2), v(9), mark) === null && decide(v(1), v(9), mark) === null
  && decide(v(1), v(9), undefined) === null);
check('what the client deleted does not come back', decide(v(1), null, mark) === null && decide(v(2), null, mark) === null);
check('nothing is copied from nothing', decide(null, v(1), mark) === null && decide(undefined, null, undefined) === null);
const at = (hoursAgo) => new Date(now - hoursAgo * 3_600_000).toISOString();
const client = { status: 'live', ownerEmail: 'O@c.com', dataCopy: { at: at(2), email: 'o@c.com' } };
check('a live client is copied at first, then once a day', copyIsDue({ ...client, dataCopy: null }) && !copyIsDue(client)
  && copyIsDue({ ...client, dataCopy: { at: at(25), email: 'o@c.com' } }));
check('and again for another account, but never as a draft', copyIsDue({ ...client, ownerEmail: 'new@c.com' })
  && !copyIsDue({ ...client, dataCopy: null, status: 'draft' }) && !copyIsDue({ status: 'live' }));

/* ── A recruiter reloading a page on a client's site ─────────────────── */
env.jwtSecret ||= 'only-for-this-test';
const recruiterToken = jwt.sign({ email: 'o@c.com', role: 'recruiter', deploymentId: 'd1', loginId: 'l2' }, env.jwtSecret);
const ask = async (path) => {
  let status = 0;
  const res = { status: (s) => { status = s; return { json: () => {} }; } };
  await clientDomain({ path, method: 'GET', headers: { authorization: `Bearer ${recruiterToken}` }, query: {} }, res, () => { status = 200; });
  return status;
};
check('asking which site this is never ends the session', await ask('/api/public/deployment') === 200);
check('the same session is still refused on our own site', await ask('/api/recruiter/openings') === 401);

/* ── Testing a client's Azure key ─────────────────────────────────────── */
const realFetch = globalThis.fetch;
const azure = { provider: 'azure', model: 'gpt-4.1-mini', endpoint: 'https://example.services.ai.azure.com', apiKey: 'example-key' };
const reply = (status, body) => new Response(JSON.stringify(body), { status });
const noDeployment = () => reply(404, { error: { code: 'DeploymentNotFound', message: 'The API deployment for this resource does not exist.' } });
const works = () => reply(200, { model: 'gpt-4.1-mini', choices: [{ message: { content: 'OK' } }] });
async function tryKey(own, answer) {
  const calls = [];
  globalThis.fetch = async (url, { body }) => { calls.push({ url: String(url), model: JSON.parse(body).model }); return answer(String(url)); };
  try {
    return { calls, saved: await testClientKey({ recordUsage() {}, recordFailure() {} }, own) };
  } catch (err) {
    return { calls, error: err.message };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const v1 = await tryKey(azure, works);
check('an Azure key is tried on the /openai/v1 address, with the deployment name', v1.calls.length === 1
  && v1.calls[0].url === `${azure.endpoint}/openai/v1/chat/completions` && v1.calls[0].model === azure.model, JSON.stringify(v1));
check('and saved with that address', v1.saved?.endpoint === `${azure.endpoint}/openai/v1`);
env.azureApiVersion = '2025-04-14';
const classic = await tryKey(azure, url => (url.includes('/openai/v1/') ? noDeployment() : works()));
check('an older Azure resource is found on its own address', classic.calls.length === 2 && classic.saved?.endpoint === azure.endpoint);
check('with an API version that does not come from our settings', classic.calls[1]?.url.endsWith('/openai/deployments/gpt-4.1-mini/chat/completions?api-version=2024-10-21'), classic.calls[1]?.url);
const absent = await tryKey(azure, noDeployment);
check('a wrong deployment name is told with where to look', /no deployment called "gpt-4\.1-mini" at example\.services\.ai\.azure\.com/.test(absent.error) && !/site admin/.test(absent.error), absent.error);
const badKey = await tryKey(azure, () => reply(401, { error: { message: 'Access denied' } }));
check('a wrong key is not tried twice', badKey.calls.length === 1 && /did not accept your AI key/.test(badKey.error), badKey.error);

check('/ta is written out in the section name', sectionNameFrom('/ta') === 'Talent Acquisition' && sectionNameFrom('/campus-recruit') === 'Campus Recruit');

for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.label}${r.pass || !r.detail ? '' : `  -> ${r.detail}`}`);
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
