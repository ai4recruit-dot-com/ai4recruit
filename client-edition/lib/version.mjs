// The version of the client's code: the date it was made. It changes only when
// the code itself changes, so two builds of the same code are the same version.
import crypto from 'node:crypto';

/** Files the client is meant to change. They do not count as a change of the code. */
const FREE = [
  /^README\.md$/, /^LICENSE\.txt$/, /^brand\.config\.json$/, /^code-version\.json$/, /^WHATS-NEW\.md$/, /^SETUP-GUIDE\.pdf$/,
  /^frontend\/public\/brand\//, /^frontend\/src\/lib\/privacy\.js$/, /(^|\/)package-lock\.json$/, /(^|\/)vercel\.json$/,
  /(^|\/)\.env\.example$/, /(^|\/)\.gitignore$/, /^frontend\/public\/robots\.txt$/,
];
const bytes = (content) => (Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'));

/** The same as in overlay/backend/domain/licence/codeVersion.js. */
const fingerprint = (data) => crypto.createHash('sha256')
  .update(data.includes(0) ? data : data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
  .digest('hex').slice(0, 16);

export const fingerprints = (files) => Object.fromEntries([...files].sort()
  .filter(([f]) => !FREE.some(re => re.test(f)))
  .map(([f, content]) => [f, fingerprint(bytes(content))]));

export function hashOf(files) {
  const sum = crypto.createHash('sha256');
  for (const [f, content] of [...files].sort()) sum.update(`${f}\0`).update(bytes(content)).update('\0');
  return sum.digest('hex').slice(0, 32);
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** "2026.12.30", and "2026.12.30-2" for the second one of a day. */
export function nextVersion(last) {
  const date = today();
  const base = date.replace(/-/g, '.');
  const [day, n] = String(last || '').split('-');
  return { version: day === base ? `${base}-${(Number(n) || 1) + 1}` : base, date };
}

/**
 * "- 2026-12-30: text" lines of WHATS-NEW.md, newest first, each with the
 * version that brought it. `known` is the list of the version before this one.
 */
export function readChanges(markdown, version, known = []) {
  const since = new Map(known.map(c => [c.text, c.version]));
  return [...markdown.matchAll(/^- (\d{4}-\d{2}-\d{2}): (.+)$/gm)]
    .map(([, date, text]) => ({ version: since.get(text) || version, date, text }));
}
