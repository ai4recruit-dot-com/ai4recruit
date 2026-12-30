// Which version of the code this is, and whether it was changed since it was
// supplied. New versions are supplied for unchanged code only, so the Licence
// page of the admin panel shows both.
//
// code-version.json in the project folder lists every file with its fingerprint.
// Your settings, brand, pictures and privacy details are not part of that list.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MAX_NAMED = 20;

/** Line endings do not count: some editors and Git on Windows change them. */
const fingerprint = (data) => crypto.createHash('sha256')
  .update(data.includes(0) ? data : data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
  .digest('hex').slice(0, 16);

function read() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'code-version.json'), 'utf8'));
  } catch {
    return null;
  }
}

function check() {
  const list = read();
  if (!list) return { version: null, original: false, changed: ['code-version.json'], changedCount: 1 };
  const changed = [];
  for (const [file, expected] of Object.entries(list.files)) {
    const [folder] = file.split('/');
    // On a host that holds only the API, the website's files are not there to look at.
    if (file.includes('/') && !fs.existsSync(path.join(ROOT, folder))) continue;
    let actual = null;
    try { actual = fingerprint(fs.readFileSync(path.join(ROOT, file))); } catch { /* the file was removed */ }
    if (actual !== expected) changed.push(file);
  }
  return { version: list.version, original: !changed.length, changed: changed.slice(0, MAX_NAMED), changedCount: changed.length };
}

let result = null;

/** { version, original, changed: [file], changedCount }. Checked once per start of the server. */
export function codeVersion() {
  result ||= check();
  return result;
}
