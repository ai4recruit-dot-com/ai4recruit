// Makes the client version of the app: the code a company gets as a ZIP.
//
//   node client-edition/build.mjs              from the last commit, to client-edition/out
//   node client-edition/build.mjs --staged     from what is staged for the next commit
//   node client-edition/build.mjs --install    also to backend/client-edition (what the panel hands out)
//
// The commit hook does the last two by itself (.githooks/pre-commit, sync.mjs),
// so a feature added to the app is in the ZIP with the same commit.
//
// Files that git does not know (.env above all) cannot get in: everything
// comes from `git archive`. If a check fails no ZIP is written.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { makeStripper } from './lib/strip.mjs';
import { checkCode, dropUnusedMethods } from './lib/code.mjs';
import { findLeaks, secretsIn } from './lib/leaks.mjs';
import { fingerprints, hashOf, nextVersion, readChanges } from './lib/version.mjs';
import backendPatches from './patches-backend.mjs';
import frontendPatches from './patches-frontend.mjs';
import { PATHS, TEXT } from './renames.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAIN = path.dirname(HERE);
const flag = (name) => process.argv.includes(`--${name}`);
const at = (...p) => path.join(HERE, ...p);
const isText = (f) => /\.(js|jsx|mjs|css|html|svg|xml|json|txt|md)$|\.env\.example$|\.gitignore$/.test(f);
const lf = (s) => s.replace(/\r\n/g, '\n');
const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? walk(p, base) : [path.relative(base, p).split(path.sep).join('/')];
});

function fail(title, problems) {
  console.error(`\n✗ ${title}\n`);
  problems.slice(0, 80).forEach(p => console.error(`  ${p}`));
  if (problems.length > 80) console.error(`  ... and ${problems.length - 80} more`);
  process.exit(1);
}

/* 1. The app as git has it, without what clients never get */
const work = at('.work');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, 'main'), { recursive: true });
const git = (...args) => execFileSync('git', ['-C', MAIN, ...args], { encoding: 'utf8' }).trim();
const tree = flag('staged') ? git('write-tree') : 'HEAD';
git('archive', '--format=tar', '-o', path.join(work, 'main.tar'), tree, 'backend', 'frontend');
execFileSync('tar', ['-xf', 'main.tar', '-C', 'main'], { cwd: work });

const lines = lf(fs.readFileSync(at('remove.txt'), 'utf8')).split('\n').filter(l => l && !l.startsWith('#'));
const keep = new Set(lines.filter(l => l.startsWith('!')).map(l => l.slice(1)));
const remove = lines.filter(l => !l.startsWith('!'));
const overlay = walk(at('overlay'));
const skip = (f) => overlay.includes(f) || (!keep.has(f) && remove.some(r => (r.endsWith('/') ? f.startsWith(r) : f === r)));
const strip = makeStripper(MAIN);

/* 2. Comments out, patches in, final names */
const patches = { ...backendPatches, ...frontendPatches };
const files = new Map();
const patchProblems = [];
for (const file of walk(path.join(work, 'main'))) {
  if (skip(file)) continue;
  const raw = fs.readFileSync(path.join(work, 'main', file));
  if (!isText(file)) { files.set(file, raw); continue; }
  let code = strip(file, lf(raw.toString('utf8')));
  for (const [find, replace, count = 1] of patches[file] || []) {
    const found = typeof find === 'string'
      ? code.split(find).length - 1
      : [...code.matchAll(new RegExp(find.source, find.flags.includes('g') ? find.flags : `${find.flags}g`))].length;
    if (count === 'any' ? !found : found !== count) patchProblems.push(`${file}: found ${found}x, expected ${count}x: ${String(find).slice(0, 110)}`);
    if (typeof find === 'string') code = code.split(find).join(replace);
    else code = code.replace(find, replace);
  }
  for (const [find, replace] of TEXT) code = code.replace(find, replace);
  const name = PATHS.reduce((f, [from, to]) => f.replace(from, to), file);
  files.set(name, code);
}
for (const f of Object.keys(patches)) if (!fs.existsSync(path.join(work, 'main', f)) || skip(f)) patchProblems.push(`${f}: there is a patch for a file that is not used`);
if (patchProblems.length) fail('The main app changed: these patches no longer fit', patchProblems);

/* 3. Files written for the client version */
for (const f of overlay) files.set(f, isText(f) ? lf(fs.readFileSync(at('overlay', f), 'utf8')) : fs.readFileSync(at('overlay', f)));

// The public half of LICENCE_SIGNING_KEY. It can only check licences, not make them.
const publicKey = fs.readFileSync(at('licence-public-key.txt'), 'utf8').trim();
const envText = fs.existsSync(`${MAIN}/backend/.env`) ? fs.readFileSync(`${MAIN}/backend/.env`, 'utf8') : '';
const signingKey = /^LICENCE_SIGNING_KEY=(\S+)/m.exec(envText)?.[1];
if (signingKey && crypto.createPublicKey(crypto.createPrivateKey({ key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'pkcs8' }))
  .export({ format: 'der', type: 'spki' }).toString('base64') !== publicKey) {
  fail('LICENCE_SIGNING_KEY in backend/.env does not belong to licence-public-key.txt', ['Licences already handed out would stop working.']);
}
const licenceFile = 'backend/domain/licence/licence.js';
files.set(licenceFile, files.get(licenceFile).replace('__LICENCE_PUBLIC_KEY__', publicKey));

const removed = dropUnusedMethods(files, 'backend/data/store.js', MAIN);

/* 4. Checks */
const { problems, packages, spare } = checkCode(files, MAIN);

// package.json gets exactly the packages the code imports, in the main app's versions.
const TOOLS = { frontend: ['@vitejs/plugin-react', 'autoprefixer', 'postcss', 'tailwindcss', 'vite'], backend: [] };
const BUILT_IN = new Set(createRequire(import.meta.url)('node:module').builtinModules);
for (const side of ['backend', 'frontend']) {
  const main = JSON.parse(fs.readFileSync(path.join(work, 'main', side, 'package.json'), 'utf8'));
  const versions = { ...main.dependencies, ...main.devDependencies };
  const pkg = JSON.parse(files.get(`${side}/package.json`));
  const names = [...packages[side]].filter(n => !BUILT_IN.has(n) && !TOOLS[side].includes(n)).sort();
  names.filter(n => !versions[n]).forEach(n => problems.push(`${side}: package ${n} is imported but not in package.json`));
  pkg.dependencies = Object.fromEntries(names.map(n => [n, versions[n]]));
  if (pkg.devDependencies) pkg.devDependencies = Object.fromEntries(TOOLS[side].map(n => [n, versions[n]]));
  files.set(`${side}/package.json`, `${JSON.stringify(pkg, null, 2)}\n`);
}
if (problems.length) fail('The code is not complete or has leftovers', problems);
// The download fills in the client's details in these files only.
const FILLED = { 'README.md': 1, 'LICENSE.txt': 1, 'backend/.env.example': 1 };
const unfilled = [...files].flatMap(([name, data]) => [...new Set(String(data).match(/\b__[A-Z][A-Z_]*__\b/g) || [])]
  .filter(p => p !== '__BRAND__' && !(FILLED[name] && /^__(CLIENT_NAME|LICENCE_(KEY|TOKEN|FROM|TO))__$/.test(p)))
  .map(p => `${name}: ${p}`));
if (unfilled.length) fail('Places that nobody fills in', unfilled);

const leaks = findLeaks(files, secretsIn(envText));
if (leaks.length) fail('Leak check failed. No ZIP was written', leaks);

/* 5. Write */
const out = at('out');
fs.mkdirSync(out, { recursive: true });
fs.rmSync(path.join(out, 'source'), { recursive: true, force: true });
for (const [f, content] of files) {
  const p = path.join(out, 'source', f);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

// Lock files, so every client installs the versions that were tested.
for (const side of ['backend', 'frontend']) {
  const pkg = files.get(`${side}/package.json`);
  const cache = at('locks', `${side}-${crypto.createHash('sha1').update(pkg).digest('hex').slice(0, 12)}.json`);
  if (!fs.existsSync(cache)) {
    console.log(`  locking package versions of ${side}...`);
    const lock = path.join(out, 'source', side, 'package-lock.json');
    fs.copyFileSync(path.join(work, 'main', side, 'package-lock.json'), lock);
    execFileSync('npm install --package-lock-only --prefer-offline --no-audit --no-fund', { cwd: path.join(out, 'source', side), shell: true, stdio: 'ignore' });
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    fs.copyFileSync(lock, cache);
  }
  files.set(`${side}/package-lock.json`, lf(fs.readFileSync(cache, 'utf8')));
  fs.writeFileSync(path.join(out, 'source', side, 'package-lock.json'), files.get(`${side}/package-lock.json`));
}

/* 6. The version, and the ZIP */
const installed = path.join(MAIN, 'backend/client-edition');
const infoFile = path.join(installed, 'version.json');
const last = fs.existsSync(infoFile) ? JSON.parse(fs.readFileSync(infoFile, 'utf8')) : {};
const hash = hashOf(files);
const same = last.hash === hash;
const { version, date } = same ? last : nextVersion(last.version);
const info = { version, date, files: files.size + 1, hash, changes: readChanges(files.get('WHATS-NEW.md'), version, last.changes) };

const list = `${JSON.stringify({ version, files: fingerprints(files) }, null, 1)}\n`;
files.set('code-version.json', list);
fs.writeFileSync(path.join(out, 'source', 'code-version.json'), list);

// Not compressed: git keeps only the difference between two of these that way.
// The ZIP the client gets is compressed when it is made.
const { zipSync } = createRequire(`${MAIN}/backend/package.json`)('fflate');
const zip = Buffer.from(zipSync(Object.fromEntries([...files].sort().map(([f, c]) => [f, new Uint8Array(Buffer.from(c))])),
  { level: 0, mtime: new Date('2026-01-01T00:00:00') }));
fs.writeFileSync(path.join(out, 'template.zip'), zip);
console.log(`✓ Client ZIP: version ${version}${same ? ' (no change)' : ''}, ${files.size} files, ${Math.round(zip.length / 1024)} KB. Leak check passed.`);
if (flag('spare')) console.log(`  store methods left out: ${removed.length}\n  exports only used in their own file:\n    ${spare.join('\n    ')}`);

if (flag('check') && (!same || last.behind)) {
  console.error('✗ backend/client-edition is not in step with the app. Run: node client-edition/build.mjs --install');
  process.exit(1);
}
if (flag('install')) {
  if (!same && last.changes?.length === info.changes.length) {
    console.log('  Nothing new in client-edition/overlay/WHATS-NEW.md. If clients should know about this change, add a line there.');
  }
  fs.mkdirSync(installed, { recursive: true });
  fs.writeFileSync(path.join(installed, 'template.zip'), zip);
  fs.writeFileSync(infoFile, `${JSON.stringify(info, null, 2)}\n`);
}
