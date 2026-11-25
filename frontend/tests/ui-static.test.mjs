/*
 * Static checks the bundler cannot do.
 *
 *   node frontend/tests/ui-static.test.mjs
 *
 * Vite and esbuild compile JSX; they do not check that the names inside it
 * exist. `setResult(null)` after the `useState` that declared it was removed
 * bundles perfectly and throws a ReferenceError the first time a person
 * clicks the thing — which is how a broken spreadsheet upload shipped past a
 * green build.
 *
 * This is the narrow class of mistake a refactor makes: a binding removed in
 * one place and still called in another. Not a linter, and not trying to be —
 * just the check that would have caught it.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const results = [];
const check = (label, pass, detail = '') => results.push({ label, pass: !!pass, detail });

/* ── Files ───────────────────────────────────────────────────────────── */
function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.jsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * Comments removed — and only comments.
 *
 * Comments have to go: camera.js explains an old bug by quoting
 * `setError(...)` in prose, and reading that as a real call reports a problem
 * that does not exist. A check that cries wolf gets switched off.
 *
 * String literals are deliberately left alone. Stripping them meant matching
 * quotes, and an apostrophe in ordinary JSX text — "you don't have" — opens a
 * string that runs to the next apostrophe several lines later, swallowing the
 * `useState` in between and reporting a setter as missing when it is right
 * there. The false positive was worse than the thing it was avoiding.
 */
function code(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

/** Setters that are not ours: the browser's and the timer API's. */
const GLOBALS = new Set(['setTimeout', 'setInterval', 'setImmediate']);

const files = sourceFiles(SRC);
check('there are components to check', files.length > 20, `${files.length} files`);

const dangling = [];

for (const file of files) {
  const src = code(readFileSync(file, 'utf8'));

  const called = new Set([...src.matchAll(/\b(set[A-Z]\w*)\s*\(/g)].map(m => m[1]));
  if (!called.size) continue;

  const declared = new Set([
    // const [value, setValue] = useState(...)
    ...[...src.matchAll(/\[\s*\w+\s*,\s*(set[A-Z]\w*)\s*\]/g)].map(m => m[1]),
    // a plain binding, or a function of that name
    ...[...src.matchAll(/(?:const|let|var|function)\s+(set[A-Z]\w*)\b/g)].map(m => m[1]),
    // arrived as a prop, or was destructured out of something
    ...[...src.matchAll(/(set[A-Z]\w*)\s*[,}=)]/g)].map(m => m[1]),
    // imported by name
    ...[...src.matchAll(/import\s*\{([^}]*)\}/g)]
      .flatMap(m => m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop()))
      .filter(n => /^set[A-Z]/.test(n)),
  ]);

  for (const name of called) {
    if (GLOBALS.has(name)) continue;
    // A method on something — `send.setThing()` — is not a free identifier.
    if (new RegExp(`[.\\w]\\s*\\.\\s*${name}\\s*\\(`).test(src)) continue;
    if (declared.has(name)) continue;

    dangling.push(`${path.relative(SRC, file).replace(/\\/g, '/')}: ${name}()`);
  }
}

check('no component calls a setter it no longer has',
  dangling.length === 0,
  dangling.length ? dangling.join('; ') : `${files.length} files clean`);

/* ── Report ──────────────────────────────────────────────────────────── */
const pass = results.filter(r => r.pass).length;
for (const r of results) {
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.label}${r.detail ? `  -> ${r.detail}` : ''}`);
}
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
