// A small document renderer for the handover PDFs.
//
// These are written from a structured description rather than laid out by
// hand, so that four documents come out looking like one set and a fifth costs
// a data change rather than a layout. Everything goes through pdfSafe(), which
// also expands tabs - PDFKit cannot render one, and a tab that reaches
// doc.text() corrupts the rest of its line rather than merely vanishing.
//
// The block types are the ones these documents actually need and no more:
// headings, prose, bullets, a two-column table, a labelled API entry, a code
// panel, and a callout. Anything else is a sign the document wants to say
// something the format was not built for.

import PDFDocument from 'pdfkit';
import { pdfSafe } from '../domain/billing/invoice.js';

const PAGE = { width: 595, height: 842 };          // A4 portrait
const M = 52;
const CONTENT_W = PAGE.width - M * 2;              // 491
const FOOTER_Y = PAGE.height - M + 8;
const CONTENT_BOTTOM = FOOTER_Y - 18;

const INK = '#111827';
const BODY = '#374151';
const MUTED = '#6b7280';
const RULE = '#e5e7eb';
const BRAND = '#1F3AE0';
const CODE_BG = '#f6f7f9';

const METHOD_COLOURS = {
  GET: '#0E8A4F',
  POST: '#1F3AE0',
  PATCH: '#B47800',
  PUT: '#B47800',
  DELETE: '#D0342C',
};

const CALLOUT = {
  note: { bg: '#EEF2FF', border: '#C7D2FE', ink: '#3730A3', label: 'Note' },
  warn: { bg: '#FFFBEB', border: '#FDE68A', ink: '#92400E', label: 'Careful' },
  good: { bg: '#ECFDF5', border: '#A7F3D0', ink: '#065F46', label: 'Why' },
};

/** Courier at 7.6pt fits about 88 characters across the content width. */
const CODE_COLS = 88;

function wrapCode(line) {
  if (line.length <= CODE_COLS) return [line];
  const indent = (line.match(/^\s*/) || [''])[0];
  const out = [];
  let rest = line;
  while (rest.length > CODE_COLS) {
    out.push(rest.slice(0, CODE_COLS));
    rest = indent + rest.slice(CODE_COLS);
  }
  out.push(rest);
  return out;
}

export function renderDoc(doc) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ margin: M, size: 'A4', bufferPages: true });
    const chunks = [];
    pdf.on('data', c => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    try {
      draw(pdf, doc);
      pdf.end();
    } catch (err) {
      reject(err);
    }
  });
}

function draw(pdf, spec) {
  // Own cursor, advanced deliberately. PDFKit does not maintain doc.y across
  // absolute drawing, and reading it back after positioning text absolutely is
  // how a layout ends up printing over itself.
  let y = M;

  const room = (needed) => {
    if (y + needed > CONTENT_BOTTOM) {
      pdf.addPage();
      y = M;
      return true;
    }
    return false;
  };

  const write = (str, {
    size = 9.5, font = 'Helvetica', colour = BODY,
    indent = 0, gap = 5, width = CONTENT_W - indent,
  } = {}) => {
    const safe = pdfSafe(String(str ?? ''));
    pdf.fontSize(size).font(font).fillColor(colour);
    const h = pdf.heightOfString(safe, { width });
    room(h);
    pdf.text(safe, M + indent, y, { width });
    y += h + gap;
  };

  /* ── Cover ───────────────────────────────────────────────────────── */
  pdf.fontSize(9).font('Helvetica-Bold').fillColor(BRAND)
    .text('AI4RECRUIT', M, y, { lineBreak: false });
  y += 18;

  pdf.fontSize(19).font('Helvetica-Bold').fillColor(INK)
    .text(pdfSafe(spec.title), M, y, { width: CONTENT_W });
  y = pdf.y + 4;

  if (spec.subtitle) {
    pdf.fontSize(10.5).font('Helvetica').fillColor(MUTED)
      .text(pdfSafe(spec.subtitle), M, y, { width: CONTENT_W });
    y = pdf.y + 8;
  }

  pdf.moveTo(M, y).lineTo(M + CONTENT_W, y).stroke(RULE);
  y += 8;

  write(
    `${spec.audience || 'Engineering and product'}  ·  ${new Date().toLocaleDateString('en-GB', {
      day: 'numeric', month: 'long', year: 'numeric',
    })}`,
    { size: 8, colour: MUTED, gap: 14 },
  );

  /* ── Blocks ──────────────────────────────────────────────────────── */
  for (const block of spec.blocks) {
    switch (block.type) {
      case 'h1': {
        room(46);
        y += 6;
        pdf.fontSize(14).font('Helvetica-Bold').fillColor(BRAND)
          .text(pdfSafe(block.text), M, y, { width: CONTENT_W });
        y = pdf.y + 3;
        pdf.moveTo(M, y).lineTo(M + CONTENT_W, y).stroke(RULE);
        y += 9;
        break;
      }

      case 'h2':
        room(34);
        y += 4;
        write(block.text, { size: 11, font: 'Helvetica-Bold', colour: INK, gap: 5 });
        break;

      case 'p':
        write(block.text, { gap: 8 });
        break;

      case 'bullets':
        for (const item of block.items) {
          // The dash is drawn separately so a wrapped bullet stays aligned
          // under its own text rather than under the marker.
          const safe = pdfSafe(String(item));
          pdf.fontSize(9.5).font('Helvetica').fillColor(BODY);
          const h = pdf.heightOfString(safe, { width: CONTENT_W - 14 });
          room(h);
          pdf.text('-', M + 2, y, { width: 8, lineBreak: false });
          pdf.text(safe, M + 14, y, { width: CONTENT_W - 14 });
          y += h + 3;
        }
        y += 5;
        break;

      case 'table': {
        const labelW = block.labelWidth || 150;
        for (const [label, value] of block.rows) {
          const safeLabel = pdfSafe(String(label));
          const safeValue = pdfSafe(String(value));
          pdf.fontSize(9).font('Helvetica-Bold').fillColor(INK);
          const lh = pdf.heightOfString(safeLabel, { width: labelW - 10 });
          pdf.font('Helvetica').fillColor(BODY);
          const vh = pdf.heightOfString(safeValue, { width: CONTENT_W - labelW });
          const h = Math.max(lh, vh);
          room(h + 6);

          pdf.fontSize(9).font('Helvetica-Bold').fillColor(INK)
            .text(safeLabel, M, y, { width: labelW - 10 });
          pdf.font('Helvetica').fillColor(BODY)
            .text(safeValue, M + labelW, y, { width: CONTENT_W - labelW });

          y += h + 5;
          pdf.moveTo(M, y - 2).lineTo(M + CONTENT_W, y - 2).stroke('#f1f2f4');
        }
        y += 6;
        break;
      }

      case 'api': {
        room(52);
        const colour = METHOD_COLOURS[block.method] || BRAND;

        pdf.fontSize(8).font('Helvetica-Bold').fillColor('#ffffff');
        const methodW = pdf.widthOfString(block.method) + 12;
        pdf.roundedRect(M, y, methodW, 14, 3).fill(colour);
        pdf.fillColor('#ffffff').text(block.method, M + 6, y + 3.5, { lineBreak: false });

        pdf.fontSize(9).font('Courier').fillColor(INK)
          .text(pdfSafe(block.path), M + methodW + 8, y + 3.5, {
            width: CONTENT_W - methodW - 8, lineBreak: false,
          });
        y += 20;

        if (block.auth) write(block.auth, { size: 8, colour: MUTED, gap: 4 });
        if (block.summary) write(block.summary, { size: 9.5, gap: 5 });

        if (block.request) {
          write('Request', { size: 8, font: 'Helvetica-Bold', colour: MUTED, gap: 3 });
          drawCode(block.request);
        }
        if (block.response) {
          write('Response', { size: 8, font: 'Helvetica-Bold', colour: MUTED, gap: 3 });
          drawCode(block.response);
        }
        if (block.errors?.length) {
          write('Refuses with', { size: 8, font: 'Helvetica-Bold', colour: MUTED, gap: 3 });
          for (const e of block.errors) write(e, { size: 8.5, indent: 10, colour: BODY, gap: 2 });
          y += 4;
        }
        y += 6;
        break;
      }

      case 'code':
        if (block.label) write(block.label, { size: 8, font: 'Helvetica-Bold', colour: MUTED, gap: 3 });
        drawCode(block.text);
        break;

      case 'callout': {
        const tone = CALLOUT[block.tone] || CALLOUT.note;
        const safe = pdfSafe(block.text);
        pdf.fontSize(9).font('Helvetica');
        const textH = pdf.heightOfString(safe, { width: CONTENT_W - 24 });
        const boxH = textH + 26;
        room(boxH);

        pdf.roundedRect(M, y, CONTENT_W, boxH, 5).fillAndStroke(tone.bg, tone.border);
        pdf.fontSize(7.5).font('Helvetica-Bold').fillColor(tone.ink)
          .text((block.label || tone.label).toUpperCase(), M + 12, y + 7, { lineBreak: false });
        pdf.fontSize(9).font('Helvetica').fillColor(tone.ink)
          .text(safe, M + 12, y + 18, { width: CONTENT_W - 24 });

        y += boxH + 10;
        break;
      }

      default:
        throw new Error(`Unknown block type: ${block.type}`);
    }
  }

  /* ── Footer on every page ────────────────────────────────────────── */
  // Drawn inside the content area. Anything past the bottom margin makes
  // PDFKit start a new page, which is how a document ends up with a blank
  // page behind every real one carrying nothing but this line.
  const footer = pdfSafe(`AI4RECRUIT  ·  ${spec.title}`);
  const range = pdf.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    pdf.switchToPage(i);
    const bottom = pdf.page.margins.bottom;
    pdf.page.margins.bottom = 0;
    pdf.fontSize(7.5).font('Helvetica').fillColor('#9ca3af')
      .text(`${footer}   |   page ${i - range.start + 1} of ${range.count}`, M, FOOTER_Y, {
        width: CONTENT_W, align: 'center', lineBreak: false,
      });
    pdf.page.margins.bottom = bottom;
  }

  /**
   * A code panel, drawn line by line so a long block can break across pages.
   *
   * Setting the whole block as one string would let PDFKit paginate it, but
   * the tinted rectangle behind it cannot follow - the result is code running
   * off a coloured box onto white.
   */
  function drawCode(text) {
    const lineH = 10.2;
    const pad = 7;
    const lines = String(text || '').replace(/\t/g, '    ').split('\n').flatMap(wrapCode);

    let i = 0;
    while (i < lines.length) {
      const available = Math.floor((CONTENT_BOTTOM - y - pad * 2) / lineH);
      if (available < 3) {
        pdf.addPage();
        y = M;
        continue;
      }

      const chunk = lines.slice(i, i + available);
      const boxH = chunk.length * lineH + pad * 2;

      pdf.roundedRect(M, y, CONTENT_W, boxH, 4).fill(CODE_BG);
      pdf.fontSize(7.6).font('Courier').fillColor('#111827');
      chunk.forEach((line, n) => {
        pdf.text(pdfSafe(line), M + pad, y + pad + n * lineH, {
          width: CONTENT_W - pad * 2,
          lineBreak: false,
        });
      });

      y += boxH;
      i += chunk.length;
      if (i < lines.length) { pdf.addPage(); y = M; }
    }

    y += 9;
  }
}
