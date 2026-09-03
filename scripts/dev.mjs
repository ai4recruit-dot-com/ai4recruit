// Starts the backend and the frontend together.
//
// Running them in two terminals is how the proxy ends up pointing at nothing:
// the frontend is the one you look at, so it is the one that stays running,
// and every /api call then fails with ECONNREFUSED — which reads as a broken
// app rather than a missing process.
//
// No new dependency: two child processes and a shared console is all this
// needs, and adding `concurrently` for it would be a dependency to keep
// updated forever.

import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const isWindows = process.platform === 'win32';

const services = [
  { name: 'api', colour: '\x1b[36m', cwd: path.join(root, 'backend'), args: ['run', 'dev'] },
  { name: 'web', colour: '\x1b[35m', cwd: path.join(root, 'frontend'), args: ['run', 'dev'] },
];

const RESET = '\x1b[0m';
const DIM = '\x1b[2m';

const children = [];
let shuttingDown = false;

/** Prefixes each line so two streams in one terminal stay readable. */
function pipe(stream, name, colour) {
  let buffered = '';
  stream.on('data', (chunk) => {
    buffered += chunk.toString();
    const lines = buffered.split('\n');
    // The last element is whatever came after the final newline — hold it back
    // until the rest of that line arrives, or partial writes get their own tag.
    buffered = lines.pop();
    for (const line of lines) {
      process.stdout.write(`${colour}${name}${RESET} ${DIM}│${RESET} ${line}\n`);
    }
  });
}

for (const { name, colour, cwd, args } of services) {
  // shell:true on Windows, where npm is npm.cmd and spawn will not find it
  // otherwise. Arguments here are ours, not user input.
  const child = spawn('npm', args, { cwd, shell: isWindows });

  pipe(child.stdout, name, colour);
  pipe(child.stderr, name, colour);

  child.on('exit', (code) => {
    if (shuttingDown) return;
    console.log(`\n${colour}${name}${RESET} exited (${code}). Stopping the other one too.\n`);
    stopAll();
    process.exit(code ?? 1);
  });

  children.push(child);
}

function stopAll() {
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill();
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopAll();
    process.exit(0);
  });
}

console.log(`\n  ${services.map(s => `${s.colour}${s.name}${RESET}`).join('  ')}  starting — Ctrl+C stops both\n`);
