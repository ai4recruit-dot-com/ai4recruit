// Puts what is being committed into the client ZIP as well. Run by the commit
// hook (.githooks/pre-commit), so nobody has to remember it.
//
// A commit is never stopped by this. When the ZIP cannot be made (a patch no
// longer fits, or the leak check found something), the last good one stays, and
// version.json says since when it is behind. The super admin then sees that on
// "Code for ..." until the next build works.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAIN = path.dirname(HERE);
const HANDED_OUT = 'backend/client-edition';
const git = (...args) => execFileSync('git', ['-C', MAIN, ...args], { encoding: 'utf8' });

const touchesZip = (f) => /^(backend|frontend|client-edition)\//.test(f)
  && !f.startsWith('backend/tests/') && !f.startsWith(`${HANDED_OUT}/`);
if (!git('diff', '--cached', '--name-only').split('\n').some(touchesZip)) process.exit(0);

const build = spawnSync(process.execPath, [path.join(HERE, 'build.mjs'), '--staged', '--install'], { encoding: 'utf8' });
process.stdout.write(build.stdout || '');

if (build.status === 0) {
  git('add', '--', HANDED_OUT, 'client-edition/locks');
} else {
  const file = path.join(MAIN, HANDED_OUT, 'version.json');
  const info = JSON.parse(fs.readFileSync(file, 'utf8'));
  const problems = String(build.stderr || build.error || '').split('\n').map(l => l.trim()).filter(Boolean);
  info.behind = { since: info.behind?.since || new Date().toISOString(), problems: problems.slice(0, 12) };
  fs.writeFileSync(file, `${JSON.stringify(info, null, 2)}\n`);
  git('add', '--', file);
  console.error(`\n! The client ZIP was not updated. It stays at version ${info.version}.\n${problems.map(p => `  ${p}`).join('\n')}`);
  console.error('  Fix this in client-edition/ (patches-*.mjs, remove.txt or overlay/) and commit again. This commit goes ahead.\n');
}
