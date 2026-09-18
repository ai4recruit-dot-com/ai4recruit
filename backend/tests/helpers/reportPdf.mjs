// Renders the executed register as a PDF laid out like the original QA report.
//
// PDFKit's built-in Helvetica is WinAnsi-encoded, so every string drawn here
// goes through pdfSafe() - the same rule that turned the rupee sign into "¹" on
// invoices applies to an em dash or a curly quote in a comment.

import PDFDocument from 'pdfkit';
import { createWriteStream } from 'node:fs';
import { pdfSafe } from '../../domain/billing/invoice.js';

const PAGE = { w: 842, h: 595 };          // A4 landscape, like the original
const M = 28;
const CONTENT_W = PAGE.w - M * 2;

const INK = '#111827';
const MUTED = '#6b7280';
const RULE = '#e5e7eb';
const BRAND = '#1F3AE0';

// Widths tuned so the widest columns are the ones carrying prose.
const COLS = [
  { key: 'id', label: 'TC No.', w: 48 },
  { key: 'module', label: 'Module', w: 78 },
  { key: 'description', label: 'Description', w: 122 },
  { key: 'steps', label: 'Steps', w: 118 },
  { key: 'expected', label: 'Expected Result', w: 118 },
  { key: 'priority', label: 'Priority', w: 42 },
  { key: 'type', label: 'Type', w: 46 },
  { key: 'comments', label: 'Comments - files changed', w: 132 },
  { key: 'resolution', label: 'Resolution / Status', w: 82 },
];

const PRIORITY_BG = { High: '#FCEDEC', Medium: '#FDF5E3', Low: '#E8F6EE' };
const OUTCOME = {
  pass: { label: 'Executed - PASS', colour: '#0E8A4F' },
  fail: { label: 'Executed - FAIL', colour: '#D0342C' },
  error: { label: 'Executed - ERROR', colour: '#D0342C' },
  manual: { label: 'Manual verification', colour: '#B47800' },
};

/** The resolution cell: what happened, plus the evidence from the run. */
function resolutionText(t) {
  const head = OUTCOME[t.outcome].label;
  const parts = [head];
  if (t.priorStatus) parts.push(`Was: ${t.priorStatus}`);
  if (t.detail) parts.push(t.detail);
  return parts.join('\n');
}

export async function renderTestReport(executed, counts, targetUrl) {
  const doc = new PDFDocument({ size: [PAGE.w, PAGE.h], margin: M, bufferPages: true });
  const stream = createWriteStream(targetUrl);
  doc.pipe(stream);

  // Sections used to begin with an unconditional addPage(), which is how the
  // report ended up carrying a page with a single findings box on it and
  // another with a half-empty summary. Break only when what comes next will
  // not actually fit, and leave a gap when it does.
  const startSection = (needed) => {
    if (y + needed > PAGE.h - M - 14) {
      doc.addPage();
      y = M;
    } else if (y > M) {
      y += 20;
    }
  };

  /* ── Cover ─────────────────────────────────────────────────────────── */
  let y = M;

  doc.fontSize(20).font('Helvetica-Bold').fillColor(BRAND)
    .text('AI4RECRUIT - QA Test Execution Report', M, y, { width: CONTENT_W, lineBreak: false });
  y += 26;

  doc.fontSize(9).font('Helvetica').fillColor(MUTED)
    .text(
      pdfSafe('Every case from the QA plan, run against the code rather than reviewed by eye. '
        + 'Cases that cannot honestly be automated here say so, and say why.'),
      M, y, { width: CONTENT_W },
    );
  y = doc.y + 14;

  const meta = [
    ['Generated', new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })],
    ['Codebase', 'skill-asessment (frontend: React/Vite, backend: Node/Express)'],
    ['Total test cases', String(executed.length)],
    ['Executed automatically', `${counts.pass + counts.fail + counts.error}`],
    ['Passed', `${counts.pass}`],
    ['Failed / errored', `${counts.fail + counts.error}`],
    ['Manual verification required', `${counts.manual}`],
    ['Method', 'node backend/tests/report.test.mjs - routes called through their real middleware chains'],
  ];

  for (const [label, value] of meta) {
    doc.fontSize(8.5).font('Helvetica-Bold').fillColor(INK)
      .text(pdfSafe(label), M, y, { width: 150, lineBreak: false });
    doc.font('Helvetica').fillColor('#374151')
      .text(pdfSafe(value), M + 155, y, { width: CONTENT_W - 155, lineBreak: false });
    y += 14;
  }

  y += 8;
  doc.moveTo(M, y).lineTo(M + CONTENT_W, y).stroke(RULE);
  y += 16;

  /* ── The two priority findings, and what was done ──────────────────── */
  const findings = [
    {
      title: 'Priority finding 1 - Offer links had no identity check',
      body: 'FIXED. Signing or declining an offer now requires a one-time code sent to the address the '
        + 'offer was issued to, and the owning recruiter is refused outright. Reading is unchanged: the '
        + 'link stays the credential for viewing, which is the bargain every e-signature product makes. '
        + 'New: backend/domain/identity/offerIdentity.js, backend/domain/identity/viewerRole.js. Changed: backend/routes/offer.js, '
        + 'frontend/src/pages/candidate/CandidateOffer.jsx, frontend/src/api.js. See TC-043.',
    },
    {
      title: 'Priority finding 2 - Missing HTML-escaping in offer emails',
      body: 'FIXED. backend/routes/offer.js contained no escapeHtml at all; candidateName, recruiterName, '
        + 'position and companyName went into the email HTML raw. All four are now escaped in every '
        + 'template. interview.js already escaped. The PDF path uses pdfSafe() instead, which is the '
        + 'correct tool for a PDF. See TC-044.',
    },
    {
      title: 'Reported by the product owner - free-plan quota could be beaten with a second tab',
      body: 'FIXED. The allowance was read, decided on, and only then spent - three awaits apart - so two '
        + 'requests both read "2 of 3 used" and both spent it. store.reserveQuota() now decides inside the '
        + 'same lock that writes, and a further single-flight lock allows only one generation per account '
        + 'at a time. New: backend/middleware/singleFlight.js. Changed: backend/data/store.js, '
        + 'backend/middleware/plan.js, backend/routes/recruiter.js. Verified against the real Redis lock: '
        + 'ten concurrent creations, exactly one granted.',
    },
    {
      title: 'From the threat-category review - two "Real gap" items',
      body: 'FIXED. (1) Topic access was not sequenced server-side: currentTopicIndex was written and never '
        + 'read, so a candidate could request the last topic first and collect the whole paper. (2) The '
        + 'per-question and per-topic clocks existed only in the browser, with no deadline check on submit. '
        + 'New: backend/domain/assessment/topicGate.js. Changed: backend/routes/candidate.js. An overrun is recorded as a '
        + 'proctoring event rather than refused, so a network stall does not destroy real work.',
    },
    {
      title: 'Reported by the product owner - an old password reset link stayed valid',
      body: 'FIXED. Reset tokens were stored under the hash of the token and nothing else, with no link back to the account. Every /forgot-password request therefore minted another independently valid token and left the earlier ones alive for their full lifetime - ask for three links and all three work. Which link is live is now decided by issue order and never by delivery order, which matters because mail arrives out of order: ask at 7:00, ask again at 7:05, and the 7:00 link is dead the moment the 7:05 one is minted, however late either email lands. The window itself is also 10 minutes rather than 30 - a reset link is a live credential, and the risk is measured in how long a stray copy stays usable, not in how long someone might take to read their email. That is the opposite of what a second request means: people ask again because the first did not arrive, went to the wrong place, or they believe someone else has seen it, and in each of those cases the old link is the one that must stop working. savePasswordReset() now holds a pwreset:current:<email> pointer, deletes the account\'s previous token row when a new one is issued, and does both inside the account lock so two simultaneous requests cannot each believe they are current; clearPasswordReset() drops the pointer too, but only while it still names the token being consumed. Changed: backend/data/store.js, backend/routes/auth.js. See TC-051 and TC-052.',
    },
    {
      title: 'Found while executing TC-002 - login leaked account existence by timing',
      body: 'FIXED. Login answered unknown emails and wrong passwords with the same message, but not with the same work. The no-such-account branch compared against a hand-written placeholder that only looked like a bcrypt hash; bcrypt could not parse it and returned false without hashing anything, so an unknown email answered in about 5ms while a real account with a wrong password took about 180ms. Anyone could classify an address as registered from response time alone, and no wording change would have closed it. The placeholder is now a real hash at the real cost factor, so both branches do equal work: measured 598ms against 608ms, a ratio of 1.02. New: backend/domain/identity/password.js. Changed: backend/routes/auth.js, backend/routes/admin.js (the same broken placeholder was in both). See TC-002.',
    },
  ];

  for (const f of findings) {
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#A62822');
    const titleH = doc.heightOfString(pdfSafe(f.title), { width: CONTENT_W - 16 });
    doc.fontSize(8).font('Helvetica');
    const bodyH = doc.heightOfString(pdfSafe(f.body), { width: CONTENT_W - 16 });
    const boxH = titleH + bodyH + 16;

    if (y + boxH > PAGE.h - M - 20) { doc.addPage(); y = M; }

    doc.rect(M, y, CONTENT_W, boxH).fillAndStroke('#FCEDEC', '#F8D6D3');
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#A62822')
      .text(pdfSafe(f.title), M + 8, y + 6, { width: CONTENT_W - 16 });
    doc.fontSize(8).font('Helvetica').fillColor('#7f1d1d')
      .text(pdfSafe(f.body), M + 8, y + 6 + titleH + 2, { width: CONTENT_W - 16 });
    y += boxH + 8;
  }

  /* ── Summary by module ─────────────────────────────────────────────── */
  // Room for the heading, the header row, one row per module and the note.
  const moduleCount = new Set(executed.map(t => t.module)).size;
  startSection(22 + 18 + moduleCount * 18 + 18 + 46);
  doc.fontSize(13).font('Helvetica-Bold').fillColor(BRAND)
    .text('Summary', M, y, { lineBreak: false });
  y += 22;

  const byModule = new Map();
  for (const t of executed) {
    const row = byModule.get(t.module) || { total: 0, pass: 0, fail: 0, manual: 0 };
    row.total += 1;
    if (t.outcome === 'pass') row.pass += 1;
    else if (t.outcome === 'manual') row.manual += 1;
    else row.fail += 1;
    byModule.set(t.module, row);
  }

  const sumCols = [
    { label: 'Module', w: 220 },
    { label: 'Cases', w: 60 },
    { label: 'Passed', w: 60 },
    { label: 'Failed', w: 60 },
    { label: 'Manual', w: 60 },
  ];

  const drawSummaryRow = (cells, { bold = false, bg = null } = {}) => {
    const h = 18;
    let x = M;
    if (bg) doc.rect(M, y, sumCols.reduce((s, c) => s + c.w, 0), h).fill(bg);
    doc.fontSize(8.5).font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor(bold ? '#ffffff' : INK);
    sumCols.forEach((c, i) => {
      doc.text(pdfSafe(String(cells[i])), x + 5, y + 5, { width: c.w - 10, lineBreak: false });
      x += c.w;
    });
    y += h;
  };

  drawSummaryRow(sumCols.map(c => c.label), { bold: true, bg: BRAND });
  for (const [name, row] of byModule) {
    drawSummaryRow([name, row.total, row.pass, row.fail, row.manual]);
    doc.moveTo(M, y).lineTo(M + sumCols.reduce((s, c) => s + c.w, 0), y).stroke(RULE);
  }
  y += 18;

  doc.fontSize(8).font('Helvetica').fillColor(MUTED)
    .text(
      pdfSafe('"Manual" means the case depends on something no test in this repository can assert - an '
        + 'in-browser PDF parse, a webcam, a third-party gateway, or how a domain is hosted. Each one '
        + 'names its reason in the register.'),
      M, y, { width: CONTENT_W },
    );

  /* ── The register ──────────────────────────────────────────────────── */
  const tableW = COLS.reduce((s, c) => s + c.w, 0);

  const header = () => {
    doc.rect(M, y, tableW, 22).fill(BRAND);
    let x = M;
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#ffffff');
    for (const c of COLS) {
      doc.text(pdfSafe(c.label), x + 4, y + 7, { width: c.w - 8, lineBreak: false });
      x += c.w;
    }
    y += 22;
  };

  // A heading and a column header with a single row beneath them reads worse
  // than a clean break, so the register asks for room for several.
  startSection(22 + 22 + 22 * 4);
  doc.fontSize(13).font('Helvetica-Bold').fillColor(BRAND)
    .text('Full Test Case Register', M, y, { lineBreak: false });
  y += 22;
  header();

  for (const t of executed) {
    const cells = {
      ...t,
      resolution: resolutionText(t),
    };

    // Measure the tallest cell before committing to a row height.
    doc.fontSize(7).font('Helvetica');
    const heights = COLS.map(c =>
      doc.heightOfString(pdfSafe(String(cells[c.key] ?? '')), { width: c.w - 8 }));
    const rowH = Math.max(22, Math.max(...heights) + 10);

    if (y + rowH > PAGE.h - M - 14) {
      doc.addPage();
      y = M;
      header();
    }

    // A tinted band for the whole row, keyed on the outcome, so a failure is
    // findable without reading every cell.
    if (t.outcome !== 'pass') {
      doc.rect(M, y, tableW, rowH).fill(t.outcome === 'manual' ? '#FDFBF3' : '#FDF2F2');
    }

    let x = M;
    for (const c of COLS) {
      const value = pdfSafe(String(cells[c.key] ?? ''));

      if (c.key === 'priority' && PRIORITY_BG[t.priority]) {
        doc.rect(x + 2, y + 3, c.w - 6, rowH - 6).fill(PRIORITY_BG[t.priority]);
      }

      doc.fontSize(7)
        .font(c.key === 'id' ? 'Helvetica-Bold' : 'Helvetica')
        .fillColor(c.key === 'resolution' ? OUTCOME[t.outcome].colour : INK)
        .text(value, x + 4, y + 5, { width: c.w - 8 });

      x += c.w;
    }

    doc.moveTo(M, y + rowH).lineTo(M + tableW, y + rowH).stroke(RULE);
    y += rowH;
  }

  /* ── Footer on every page ──────────────────────────────────────────── */
  const footer = pdfSafe(
    `AI4RECRUIT QA execution report  ·  ${counts.pass}/${executed.length} passed, `
    + `${counts.manual} manual  ·  ${new Date().toLocaleDateString('en-GB')}`,
  );
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);

    // The stamp sits below the bottom margin, and PDFKit answers text placed
    // past that margin by starting a fresh page. So every page being stamped
    // produced a blank one behind it, and the report came out at double length
    // with the footer stranded on empty pages. Drop the margin for the stamp
    // and restore it, so the text lands where it is told and nothing is added.
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    doc.fontSize(7).font('Helvetica').fillColor('#9ca3af')
      .text(footer, M, PAGE.h - M + 6, { width: CONTENT_W, align: 'center', lineBreak: false });

    doc.page.margins.bottom = bottom;
  }

  doc.end();
  await new Promise((resolve, reject) => {
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}
