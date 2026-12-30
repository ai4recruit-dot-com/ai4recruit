/*
 * Builds the handover PDFs in docs/.
 *
 *   npm run docs                        (from the repo root)
 *   node backend/scripts/buildDocs.mjs
 *
 * The content and the tooling are deliberately in different places.
 *
 * What each document says lives in docs/specs/*.js as structured blocks — no
 * dependencies, no layout, readable by anyone. The thing that turns those
 * blocks into a PDF lives in backend/pdf/ next to the report and answer-key
 * renderers, because it is the same job and it needs the same library. Putting
 * the renderer beside the content would have meant a second copy of pdfkit at
 * the repo root to relocate four files, which is a worse trade than this.
 *
 * So: a fifth document costs a data file in docs/specs/ and nothing else.
 */
import { writeFileSync } from 'node:fs';
import { renderDoc } from '../pdf/docPdf.js';

/** Where the specs are read from and the PDFs are written. */
const DOCS = new URL('../../docs/', import.meta.url);

const specs = [
  (await import('../../docs/specs/jd-autofill.js')).default,
  (await import('../../docs/specs/candidate-upload.js')).default,
  (await import('../../docs/specs/assessment-lifecycle.js')).default,
  (await import('../../docs/specs/api-and-files.js')).default,
  (await import('../../docs/specs/client-domain-deployment.js')).default,
  (await import('../../docs/specs/domain-setup-guide.js')).default,
];

let failed = 0;

for (const spec of specs) {
  try {
    const pdf = await renderDoc(spec);
    writeFileSync(new URL(spec.file, DOCS), pdf);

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
    : `\n${specs.length} documents written to docs/`,
);

process.exit(failed ? 1 : 0);
