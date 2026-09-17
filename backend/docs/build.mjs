/*
 * Builds the handover PDFs.
 *
 *   npm run docs           (from the repo root)
 *   node backend/docs/build.mjs
 *
 * Each document is a spec file in ./specs describing blocks, not a laid-out
 * page - so the four come out looking like one set, and a fifth costs a data
 * file rather than a layout.
 */
import { writeFileSync } from 'node:fs';
import { renderDoc } from './lib/docPdf.js';

const specs = [
  (await import('./specs/jd-autofill.js')).default,
  (await import('./specs/candidate-upload.js')).default,
  (await import('./specs/assessment-lifecycle.js')).default,
  (await import('./specs/api-and-files.js')).default,
];

let failed = 0;

for (const spec of specs) {
  try {
    const pdf = await renderDoc(spec);
    const target = new URL(`./${spec.file}`, import.meta.url);
    writeFileSync(target, pdf);

    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    console.log(`  ${spec.file.padEnd(38)} ${String(pages).padStart(2)} pages  ${(pdf.length / 1024).toFixed(0)}KB`);
  } catch (err) {
    failed += 1;
    console.error(`  ${spec.file} FAILED: ${err.message}`);
  }
}

console.log(
  failed
    ? `\n${specs.length - failed} of ${specs.length} documents written`
    : `\n${specs.length} documents written to backend/docs/`,
);

process.exit(failed ? 1 : 0);
