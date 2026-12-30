// Starts the API and the website together. Ctrl+C stops both.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const children = ['backend', 'frontend'].map((folder) => {
  const child = spawn('npm run dev', { cwd: path.join(root, folder), shell: true, stdio: 'inherit' });
  child.on('exit', (code) => stop(code ?? 0));
  return child;
});

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  children.forEach(child => child.kill());
  process.exitCode = code;
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
