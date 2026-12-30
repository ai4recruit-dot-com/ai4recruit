// Looks for anything that belongs to the supplier's own system and not to the
// client. Every finding stops the build.

const WORDS = [
  /super[\s_-]?admin/i, /customer/i, /tenant/i, /client[\s_-]?(domain|database|admin|login|edition)/i, /\bdeployments?\b/i, /operator/i,
  /\btrials?\b/i, /ai4sees/i, /hireiq/i, /x-client/i, /dunning/i, /supabase/i, /upstash/i, /onrender\.com/i, /vercel\.app/i,
  /\bupgrade(Url|Notice)?\b/i, /billing/i, /planFeatures|\bquota\b/i, /test[\s_-]?mode|test[\s_-]?otp|review(er)?[\s_-]?account/i,
  /ai4r/i, /copilot/i, /google7a89/i, /8867583329/,
];
/** Places where a word above is meant to be there: [file, line has to match]. */
const ALLOWED = [
  ['backend/config/vendor.js', /AI4RECRUIT/],
  ['frontend/src/config/vendor.js', /AI4RECRUIT/],
  ['LICENSE.txt', /AI4RECRUIT/],
  ['README.md', /AI4RECRUIT|ai4recruit@ai4recruit\.com/],
  ['backend/services/competencyGenerator.js', /customer/i],
  ['frontend/src/components/recruiter/QuestionReview.jsx', /customer/i],
  ['frontend/src/pages/recruiter/CreateAssessment.jsx', /customer/i],
  ['backend/domain/assessment/challengeSolutions.js', /operator/],
  ['backend/services/llm.js', /deployment|insufficient_quota|out of credit or quota/i],
  ['backend/services/providers/anthropic.js', /console\.anthropic\.com/],
  ['README.md', /<project>\.vercel\.app/],
  ['backend/package.json', /@upstash\/redis/],
  ['backend/data/store.js', /@upstash\/redis/],
  ['backend/scripts/dbClient.js', /@upstash\/redis/],
];
const IGNORED_FILES = /package-lock\.json$/;
const SECRET_FILES = /(^|\/)(\.env(?!\.example$)[^/]*|\.git(\/.*)?|.*\.(pem|key|p12))$/;
const TEXT = /\.(js|jsx|mjs|json|css|html|svg|txt|md|xml)$|\.env\.example$|\.gitignore$/;

/**
 * @param {Map<string, string|Buffer>} files path in the ZIP -> content
 * @param {string[]} secrets values that may appear nowhere
 */
export function findLeaks(files, secrets = []) {
  const problems = [];
  for (const [file, content] of files) {
    if (SECRET_FILES.test(file)) problems.push(`${file}: this kind of file may not be in the ZIP`);
    const text = Buffer.isBuffer(content) ? content.toString('latin1') : content;
    for (const s of secrets) if (text.includes(s)) problems.push(`${file}: contains a secret from backend/.env`);
    if (/-----BEGIN [A-Z ]*PRIVATE KEY/.test(text)) problems.push(`${file}: contains a private key`);
    for (const w of WORDS) if (w.test(file)) problems.push(`${file}: file name matches ${w}`);
    if (IGNORED_FILES.test(file) || !TEXT.test(file)) continue;
    text.split('\n').forEach((line, i) => {
      for (const w of WORDS) {
        if (w.test(line) && !ALLOWED.some(([f, re]) => f === file && re.test(line))) {
          problems.push(`${file}:${i + 1}: ${w} in: ${line.trim().slice(0, 140)}`);
        }
      }
    });
  }
  return problems;
}

const NOT_SECRET = /^(PORT|NODE_ENV|.*_MODEL.*|.*_URLS?|.*_SCHEMA|.*_TTL|.*_DAYS|.*_VERSION|EMAIL_FROM|.*_EMAILS?|APP_.*|BRAND_.*|.*_PROVIDER)$/;
/** Values of a .env file worth searching for: keys, passwords, and whole connection strings with their passwords. */
export function secretsIn(envText) {
  const out = new Set();
  for (const line of envText.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(line);
    if (!m) continue;
    const value = m[2].replace(/^(["'])(.*)\1$/, '$2');
    const password = /^[a-z]+:\/\/[^:/]*:([^@]+)@/i.exec(value)?.[1];
    if (password) { out.add(value); out.add(password); out.add(decodeURIComponent(password)); }
    if (!NOT_SECRET.test(m[1]) && value.length >= 8) out.add(value);
  }
  return [...out].filter(v => v.length >= 6);
}
