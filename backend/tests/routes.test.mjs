/*
 * Does every path the app calls actually exist on the server?
 *
 *   node backend/tests/routes.test.mjs
 *   npm run test:routes
 *
 * This exists because of a bug that got all the way to a person using the
 * product. The job-status route was written as `/jobs/:jobId` while the app
 * called `/assessments/:id/jobs/:jobId`. Both files were correct on their own,
 * neither was checked against the other, and every test and both builds passed
 * — because nothing in the project ever compared the two sides. The recruiter
 * found it: "No such endpoint".
 *
 * So this is the comparison. It reads the mounts out of app.js, the paths out
 * of every router, and the calls out of the frontend's api.js, and matches
 * them. It cannot check that a route does the right thing — the other suites
 * do that — only that the address the client dials is one somebody answers.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const results = [];
const check = (label, pass, detail = '') => results.push({ label, pass: !!pass, detail });

const BACKEND = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const API_FILE = new URL('../../frontend/src/api.js', import.meta.url).pathname
  .replace(/^\/([A-Za-z]:)/, '$1');

const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

/* ── Where each router is mounted ────────────────────────────────────── */
const appSrc = read(path.join(BACKEND, 'app.js'));

// Which file each imported router came from, and whether it was the default
// export or a named one — both matter, because a file can export two routers
// that are mounted at different prefixes.
//
//   import recruiterRoutes from './routes/recruiter.js'
//   import interviewRoutes, { publicInterviewRouter } from './routes/interview.js'
const importedFrom = new Map();
for (const m of appSrc.matchAll(/import\s+([\w{},\s]+?)\s+from\s+'(\.\/routes\/[\w.]+)'/g)) {
  const file = m[2].replace(/^\.\//, '');
  const clause = m[1];

  const defaultName = clause.split('{')[0].replace(',', '').trim();
  if (defaultName) importedFrom.set(defaultName, { file, routerName: 'default' });

  const named = clause.match(/\{([^}]*)\}/)?.[1] || '';
  for (const name of named.split(',').map(s => s.trim()).filter(Boolean)) {
    importedFrom.set(name, { file, routerName: name });
  }
}

// app.use('/api/recruiter/assessments', recruiterRoutes)
const mounts = [];
for (const m of appSrc.matchAll(/app\.use\(\s*'([^']+)'\s*,\s*([\w?.:\s]*?)(\w+Routes|\w+Router)\s*\)/g)) {
  const found = importedFrom.get(m[3]);
  if (found) mounts.push({ prefix: m[1], ...found });
}

check('router mounts were found in app.js', mounts.length >= 8, `${mounts.length} mounts`);

/* ── Every path each router defines ──────────────────────────────────── */
const routeFiles = readdirSync(path.join(BACKEND, 'routes')).filter(f => f.endsWith('.js'));

/** Turns '/:id/jobs/:jobId' into a regex that matches a real URL path. */
const toMatcher = (full) => new RegExp(
  `^${full
    .replace(/\/+$/, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\\\$/g, '$')
    .replace(/:(\w+)/g, '[^/]+')}/?$`,
);

const routes = [];
for (const { prefix, file, routerName } of mounts) {
  const src = read(path.join(BACKEND, file));

  // A file can define several routers. routes/offer.js has the recruiter's
  // `router` as its default export and `publicOfferRouter` beside it, mounted
  // at a different prefix — so the paths have to be read from the one this
  // mount actually names, or the two sets get attributed to each other's URLs.
  const localName = routerName === 'default' ? 'router' : routerName;
  const declares = new RegExp(`\\b${localName}\\.(get|post|put|patch|delete)\\(\\s*'([^']*)'`, 'g');

  for (const m of src.matchAll(declares)) {
    const full = `${prefix}${m[2] === '/' ? '' : m[2]}`;
    routes.push({ method: m[1].toUpperCase(), full, matcher: toMatcher(full), file });
  }
}

check('routes were found across the routers', routes.length >= 40, `${routes.length} routes`);

/* ── Every path the app calls ────────────────────────────────────────── */
const apiSrc = read(API_FILE);

// api.get(`/recruiter/assessments/${id}/jobs/${jobId}`)  |  api.post('/auth/login', ...)
const calls = [];
for (const m of apiSrc.matchAll(/\bapi\.(get|post|put|patch|delete)\(\s*([`'"])([^`'"]+)\2/g)) {
  calls.push({ method: m[1].toUpperCase(), raw: m[3] });
}

// downloadFile('/recruiter/assessments/${id}/answer-key.pdf', ...) is a GET too.
for (const m of apiSrc.matchAll(/downloadFile\(\s*([`'"])([^`'"]+)\1/g)) {
  calls.push({ method: 'GET', raw: m[2] });
}

check('API calls were found in the frontend', calls.length >= 25, `${calls.length} calls`);

/* ── Do they meet? ───────────────────────────────────────────────────── */
// `${expr}` stands for whatever value the app puts there; any non-empty
// segment will do for matching a route pattern.
const concrete = (raw) => `/api${raw.replace(/\$\{[^}]*\}/g, 'X')}`;

const orphans = [];
for (const call of calls) {
  const url = concrete(call.raw);
  const hit = routes.some(r => r.method === call.method && r.matcher.test(url));
  if (!hit) orphans.push(`${call.method} ${call.raw}`);
}

check('every path the app calls is answered by a route',
  orphans.length === 0,
  orphans.length ? orphans.join('  |  ') : `${calls.length} calls all matched`);

/* ── The specific one that shipped broken ────────────────────────────── */
const recruiterSrc = read(path.join(BACKEND, 'routes/recruiter.js'));
check('the job-status route sits under an assessment, as the app calls it',
  /router\.get\('\/:id\/jobs\/:jobId'/.test(recruiterSrc));
check('and the app asks for it that way',
  /\/recruiter\/assessments\/\$\{assessmentId\}\/jobs\/\$\{jobId\}/.test(apiSrc));

/* ── Report ──────────────────────────────────────────────────────────── */
const pass = results.filter(r => r.pass).length;
for (const r of results) {
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.label}${r.detail ? `  -> ${r.detail}` : ''}`);
}
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
