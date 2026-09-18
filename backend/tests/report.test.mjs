/*
 * Executes the 50-case register from the QA report and renders the result as a
 * PDF beside this file.
 *
 *   npm run test:report
 *
 * The PDF is generated FROM the run, not written by hand - so a case marked
 * executed really was, and one that cannot be automated says so and says why.
 * Nothing here is allowed to claim a pass it did not earn.
 */
import 'dotenv/config';

// Before anything imports the mailer: this suite exercises flows that send
// email, and it must never post a real message.
delete process.env.RESEND_API_KEY;

import { memoryStore, RUN } from './helpers/harness.mjs';
import { authCases } from './register/auth.mjs';
import { assessmentCases } from './register/assessment.mjs';
import { restCases } from './register/rest.mjs';

const { store, redis } = await import('../data/store.js');
const { db, restore } = memoryStore(store);
const cleanup = [];

const cases = [
  ...authCases({ store, db, restore }),
  ...assessmentCases({ store, db }),
  ...restCases({ store, db, redis, RUN, cleanup }),
].sort((a, b) => a.id.localeCompare(b.id));

/* ── Execute ─────────────────────────────────────────────────────────── */
const executed = [];

for (const tc of cases) {
  if (typeof tc.run !== 'function') {
    executed.push({ ...tc, outcome: 'manual', detail: tc.manualReason || '' });
    continue;
  }
  try {
    // eslint-disable-next-line no-await-in-loop
    const { pass, detail } = await tc.run();
    executed.push({ ...tc, outcome: pass ? 'pass' : 'fail', detail: detail || '' });
  } catch (err) {
    executed.push({ ...tc, outcome: 'error', detail: err.message });
  }
}

for (const key of cleanup) {
  try { await redis.del(key); } catch { /* already gone */ }
}

const counts = {
  pass: executed.filter(t => t.outcome === 'pass').length,
  fail: executed.filter(t => t.outcome === 'fail').length,
  error: executed.filter(t => t.outcome === 'error').length,
  manual: executed.filter(t => t.outcome === 'manual').length,
};

/* ── Console summary ─────────────────────────────────────────────────── */
const lines = [];
let lastModule = '';
for (const t of executed) {
  if (t.module !== lastModule) { lines.push(`\n── ${t.module} ──`); lastModule = t.module; }
  const mark = { pass: 'PASS  ', fail: 'FAIL  ', error: 'ERROR ', manual: 'MANUAL' }[t.outcome];
  lines.push(`${mark} ${t.id}  ${t.description}`);
  if (t.detail) lines.push(`         ${t.detail}`);
}
lines.push(
  `\n${counts.pass} passed, ${counts.fail} failed, ${counts.error} errored, `
  + `${counts.manual} require manual verification  (of ${executed.length})`,
);
console.log(lines.join('\n'));

/* ── PDF ─────────────────────────────────────────────────────────────── */
const { renderTestReport } = await import('./helpers/reportPdf.mjs');
const target = new URL('./AI4RECRUIT_Test_Execution_Report.pdf', import.meta.url);
await renderTestReport(executed, counts, target);
console.log(`\nPDF written to backend/tests/${target.pathname.split('/').pop()}`);

// A failure or an error is a real problem; a manual case is not.
process.exit(counts.fail === 0 && counts.error === 0 ? 0 : 1);
