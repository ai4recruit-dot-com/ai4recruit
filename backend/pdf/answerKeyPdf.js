// The answer key as a PDF.
//
// A recruiter marking submissions is usually not at the screen the answers are
// on - they are on a call, in a room with an interview panel, or reading a
// printout next to a candidate's code. So the key has to leave the app, and a
// CSV is the wrong shape for a coding answer: a forty-line Go function inside
// one spreadsheet cell is not something anyone reads.
//
// PDFKit's built-in Helvetica is WinAnsi-encoded, so every string drawn here
// goes through pdfSafe() - the same rule that turns a rupee sign into "¹" on an
// invoice applies to an em dash or a curly quote in an explanation.

import PDFDocument from 'pdfkit';
import { pdfSafe } from '../domain/billing/invoice.js';

const PAGE = { width: 595, height: 842 };       // A4 portrait
const M = 50;
const CONTENT_W = PAGE.width - M * 2;           // 495
const FOOTER_Y = PAGE.height - M - 14;
const CONTENT_BOTTOM = FOOTER_Y - 14;

const INK = '#111827';
const MUTED = '#6b7280';
const RULE = '#e5e7eb';
const BRAND = '#1F3AE0';
const RIGHT = '#0E8A4F';
const CODE_BG = '#f6f7f9';

/** "Frontend_Developer_answer_key.pdf" - safe as a filename and as a header. */
export function answerKeyFileName(assessment) {
  const base = String(assessment?.position || 'assessment')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'assessment';
  return `${base}_answer_key.pdf`;
}

export function renderAnswerKeyPdf(key) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: M, size: 'A4', bufferPages: true });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      draw(doc, key);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function draw(doc, key) {
  // Own cursor, advanced deliberately. PDFKit does not maintain doc.y across
  // absolute drawing, and reading it back after positioning text absolutely is
  // how a layout ends up printing over itself.
  let y = M;

  /** A new page when `needed` points will not fit below the current cursor. */
  const room = (needed) => {
    if (y + needed > CONTENT_BOTTOM) {
      doc.addPage();
      y = M;
      return true;
    }
    return false;
  };

  const text = (str, opts = {}) => {
    const {
      size = 10, font = 'Helvetica', colour = INK,
      indent = 0, width = CONTENT_W - indent, gap = 4,
    } = opts;
    const safe = pdfSafe(String(str ?? ''));
    doc.fontSize(size).font(font).fillColor(colour);
    const h = doc.heightOfString(safe, { width });
    room(h);
    doc.text(safe, M + indent, y, { width });
    y += h + gap;
  };

  /* ── Cover ───────────────────────────────────────────────────────── */
  doc.fontSize(20).font('Helvetica-Bold').fillColor(BRAND)
    .text('AI4RECRUIT', M, y, { lineBreak: false });
  y += 26;

  doc.fontSize(13).font('Helvetica-Bold').fillColor(INK)
    .text(pdfSafe(`Answer key - ${key.position || 'Assessment'}`), M, y, { width: CONTENT_W });
  y = doc.y + 8;

  doc.moveTo(M, y).lineTo(M + CONTENT_W, y).stroke(RULE);
  y += 14;

  text(
    key.appliesToEveryCandidate
      ? 'Every candidate sits this exact paper, so this key checks any script.'
      : 'This assessment hands out different sets. Check each candidate against the set they were given, '
        + 'not against one key.',
    { size: 9, colour: key.appliesToEveryCandidate ? RIGHT : '#B47800', gap: 6 },
  );

  text(
    'Confidential - this document contains the answers. Do not send it to candidates.',
    { size: 8, colour: MUTED, gap: 14 },
  );

  /* ── Topics ──────────────────────────────────────────────────────── */
  for (const topic of key.topics || []) {
    room(60);

    doc.fontSize(13).font('Helvetica-Bold').fillColor(BRAND)
      .text(pdfSafe(topic.name), M, y, { width: CONTENT_W });
    y = doc.y + 2;

    text(topic.type === 'code' ? 'Coding challenges' : 'Multiple choice', {
      size: 8, colour: MUTED, gap: 8,
    });

    if (topic.type === 'mcq') drawMcqTopic(topic, key);
    else drawCodeTopic(topic);

    y += 8;
  }

  /* ── Footer on every page ────────────────────────────────────────── */
  // Drawn at FOOTER_Y, inside the content area. Anything past the bottom
  // margin makes PDFKit start another page, which is how a report ends up with
  // a blank page behind every real one carrying nothing but this line.
  const footer = pdfSafe(
    `AI4RECRUIT answer key  -  ${key.position || 'Assessment'}  -  confidential`,
  );
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.fontSize(8).font('Helvetica').fillColor('#9ca3af')
      .text(footer, M, FOOTER_Y, { width: CONTENT_W, align: 'center', lineBreak: false });
  }

  /* ── The two topic renderers ─────────────────────────────────────── */

  function drawMcqTopic(topic) {
    for (const set of topic.sets || []) {
      if (!key.appliesToEveryCandidate) {
        text(`Set ${set.setIndex + 1}`, { size: 9, font: 'Helvetica-Bold', colour: MUTED, gap: 6 });
      }

      (set.questions || []).forEach((q, i) => {
        room(70);
        text(`${i + 1}. ${q.question}`, { size: 10, font: 'Helvetica-Bold', gap: 4 });

        (q.options || []).forEach((opt, n) => {
          const right = n === q.correctIndex;
          const label = `${String.fromCharCode(65 + n)}.  ${opt}`;
          text(right ? `${label}   <- correct` : label, {
            size: 9.5,
            indent: 14,
            colour: right ? RIGHT : '#374151',
            font: right ? 'Helvetica-Bold' : 'Helvetica',
            gap: 2,
          });
        });

        if (q.explanation) {
          y += 2;
          text(q.explanation, { size: 8.5, colour: MUTED, indent: 14, gap: 4 });
        }
        y += 6;
      });
    }
  }

  function drawCodeTopic(topic) {
    for (const c of topic.challenges || []) {
      room(90);

      doc.fontSize(11).font('Helvetica-Bold').fillColor(INK)
        .text(pdfSafe(c.title), M, y, { width: CONTENT_W });
      y = doc.y + 2;

      const meta = [c.difficulty, c.timeLimit ? `${Math.round(c.timeLimit / 60)} min` : null]
        .filter(Boolean).join('  -  ');
      if (meta) text(meta, { size: 8, colour: MUTED, gap: 6 });

      if (c.description) {
        text('The question', { size: 9, font: 'Helvetica-Bold', colour: MUTED, gap: 3 });
        // Markdown fences and emphasis read as noise in a PDF.
        text(stripMarkdown(c.description), { size: 9, colour: '#374151', gap: 8 });
      }

      if (c.approach) {
        text('What a good answer does', { size: 9, font: 'Helvetica-Bold', colour: MUTED, gap: 3 });
        text(c.approach, { size: 9, colour: '#374151', gap: 6 });
      }

      if (c.complexity) {
        text(`Complexity - time ${c.complexity.time}; space ${c.complexity.space}`, {
          size: 8.5, colour: MUTED, gap: 6,
        });
      }

      if (c.watchFor) {
        text('Common mistakes', { size: 9, font: 'Helvetica-Bold', colour: MUTED, gap: 3 });
        text(c.watchFor, { size: 9, colour: '#374151', gap: 6 });
      }

      if (c.testCases?.length) {
        text('Tests it must pass', { size: 9, font: 'Helvetica-Bold', colour: MUTED, gap: 3 });
        for (const t of c.testCases) {
          text(`${t.input}  ->  ${t.expected}`, {
            size: 8.5, font: 'Courier', colour: '#374151', indent: 12, gap: 2,
          });
        }
        y += 6;
      }

      if (c.note) text(c.note, { size: 8.5, colour: '#B47800', gap: 6 });

      if (c.solutions?.length) {
        text('Model answers', { size: 9, font: 'Helvetica-Bold', colour: MUTED, gap: 4 });
        for (const s of c.solutions) drawCode(s.label, s.code);
      } else {
        text('No model answer recorded for this challenge.', { size: 9, colour: '#B47800', gap: 6 });
      }

      if (c.hints?.length) {
        text(`Hints shown to the candidate: ${c.hints.join('; ')}`, {
          size: 8, colour: MUTED, gap: 6,
        });
      }

      y += 10;
      doc.moveTo(M, y).lineTo(M + CONTENT_W, y).stroke(RULE);
      y += 12;
    }
  }

  /**
   * A block of code on a tinted panel.
   *
   * Drawn line by line so a long function can break across pages. Setting the
   * whole block as one string would let PDFKit paginate it itself, but the
   * tinted rectangle behind it cannot follow, and the result is code running
   * off a coloured box onto white.
   */
  function drawCode(label, code) {
    room(40);
    text(label, { size: 8.5, font: 'Helvetica-Bold', colour: BRAND, gap: 3 });

    const lineH = 10.5;
    const pad = 6;
    // Tabs expanded before anything measures the line. pdfSafe() would do it
    // at draw time anyway, but the wrapping below counts characters, and a tab
    // counted as one character puts the break in the wrong column.
    const lines = String(code || '')
      .replace(/\t/g, '    ')
      .split('\n')
      .flatMap(wrapCodeLine);

    let i = 0;
    while (i < lines.length) {
      const available = Math.floor((CONTENT_BOTTOM - y - pad * 2) / lineH);
      if (available < 3) {
        doc.addPage();
        y = M;
        continue;
      }

      const chunk = lines.slice(i, i + available);
      const boxH = chunk.length * lineH + pad * 2;

      doc.rect(M, y, CONTENT_W, boxH).fill(CODE_BG);
      doc.fontSize(7.8).font('Courier').fillColor('#111827');
      chunk.forEach((line, n) => {
        doc.text(pdfSafe(line), M + pad, y + pad + n * lineH, {
          width: CONTENT_W - pad * 2,
          lineBreak: false,
        });
      });

      y += boxH;
      i += chunk.length;
      if (i < lines.length) { doc.addPage(); y = M; }
    }

    y += 8;
  }
}

/** Courier at 7.8pt fits about 92 characters across the content width. */
const CODE_COLS = 92;

function wrapCodeLine(line) {
  if (line.length <= CODE_COLS) return [line];
  const out = [];
  // Continuation lines keep the original indent, so wrapped code still reads
  // as code rather than as a paragraph.
  const indent = (line.match(/^\s*/) || [''])[0];
  let rest = line;
  while (rest.length > CODE_COLS) {
    out.push(rest.slice(0, CODE_COLS));
    rest = indent + rest.slice(CODE_COLS);
  }
  out.push(rest);
  return out;
}

/** Turns the markdown in a challenge description into flat readable text. */
function stripMarkdown(md) {
  return String(md)
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
