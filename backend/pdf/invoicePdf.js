// Renders a stored invoice record as a PDF.
//
// The same document the customer received by email, downloadable later from
// the billing page or the admin panel. It reads only from the invoice record -
// never from the live plan catalogue - so re-downloading a two-year-old invoice
// still shows the price that was actually charged.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import { env } from '../config/env.js';
import { moneyAscii, pdfSafe } from '../domain/billing/invoice.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// The one logo, served from backend/public and embedded here. Resolved once:
// a missing file must degrade to a wordmark rather than throw mid-stream.
const LOGO_PATH = path.join(here, '..', 'public', env.brandLogoFile);
const LOGO_EXISTS = (() => {
  try { return fs.existsSync(LOGO_PATH); } catch { return false; }
})();

const INK = '#14181f';
const MUTED = '#6b7280';
const LINE = '#e5e7eb';
const ACCENT = '#1F3AE0';

const LEFT = 50;
const RIGHT = 545;

function formatDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Streams the invoice into `res`. The caller sets no headers - this owns the
 * content type and filename so every download is labelled the same way.
 */
export function streamInvoicePdf(invoice, res) {
  const doc = new PDFDocument({ margin: LEFT, size: 'A4' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="invoice-${invoice.id}.pdf"`);
  doc.pipe(res);

  drawInvoice(doc, invoice);
  doc.end();
}

/**
 * The same document as a Buffer, for attaching to the invoice email.
 *
 * Resend takes attachment content in memory, so the PDF is collected rather
 * than streamed. Invoices are a page long, which is why buffering one is fine
 * here and would not be for a candidate report.
 */
export function renderInvoicePdfBuffer(invoice) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: LEFT, size: 'A4' });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      drawInvoice(doc, invoice);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/** Lays the invoice out on an open document. Shared by both entry points. */
function drawInvoice(doc, invoice) {
  /* ── Masthead ── */
  if (LOGO_EXISTS) {
    // Height-constrained so the mark keeps its own aspect ratio, exactly as the
    // web header treats it.
    doc.image(LOGO_PATH, LEFT, 46, { height: 34 });
  }

  const seller = invoice.seller || {};
  const sellerName = seller.name || env.invoiceSellerName;

  doc.fontSize(9).font('Helvetica-Bold').fillColor(INK)
    .text(pdfSafe(String(sellerName).toUpperCase()), LEFT, LOGO_EXISTS ? 86 : 50);

  // Our own registration numbers. A tax invoice that does not identify the
  // seller is not a tax invoice, so these sit in the masthead rather than
  // being tucked into the footer.
  const sellerAddress = seller.address ?? env.invoiceSellerAddress;
  const sellerGstin = seller.gstin ?? env.invoiceSellerGstin;
  const sellerPan = seller.pan ?? env.invoiceSellerPan;
  const sellerEmail = seller.email || env.invoiceSellerEmail;
  const sellerPhone = seller.phone ?? env.invoiceSellerPhone;

  const sellerLines = [
    sellerAddress,
    sellerGstin ? `GSTIN ${sellerGstin}` : null,
    sellerPan ? `PAN ${sellerPan}` : null,
    sellerEmail,
    sellerPhone || null,
  ].filter(Boolean);

  doc.fontSize(8.5).font('Helvetica').fillColor(MUTED);
  let y = LOGO_EXISTS ? 98 : 62;
  for (const line of sellerLines) {
    doc.text(pdfSafe(line), LEFT, y, { width: 260 });
    y = doc.y + 1;
  }

  /* ── Invoice identity, right aligned ── */
  doc.fontSize(20).font('Helvetica-Bold').fillColor(INK)
    .text('INVOICE', 320, 50, { width: 225, align: 'right' });
  doc.fontSize(10).font('Helvetica').fillColor(ACCENT)
    .text(invoice.id, 320, 74, { width: 225, align: 'right' });
  doc.fontSize(9).fillColor(MUTED)
    .text(`Issued ${formatDate(invoice.issuedAt)}`, 320, 90, { width: 225, align: 'right' });

  const statusLabel = String(invoice.status || 'paid').toUpperCase();
  doc.fontSize(9).font('Helvetica-Bold')
    .fillColor(invoice.status === 'paid' ? '#15803d' : '#b45309')
    .text(statusLabel, 320, 104, { width: 225, align: 'right' });

  const headerBottom = Math.max(y, 122);
  doc.moveTo(LEFT, headerBottom).lineTo(RIGHT, headerBottom).stroke(LINE);

  /* ── Bill to / period ── */
  const blockTop = headerBottom + 20;

  // Everything the buyer's own accountant needs to file this: who it is for,
  // where they are, who to ask about it, and the two tax identifiers. Each
  // line is skipped when the field is blank rather than printing an empty
  // label, so an account that never filled the profile in still renders a
  // tidy document.
  doc.fontSize(8).font('Helvetica-Bold').fillColor(MUTED).text('BILLED TO', LEFT, blockTop);
  doc.fontSize(10.5).font('Helvetica-Bold').fillColor(INK)
    .text(pdfSafe(invoice.customer?.company || invoice.customer?.name || invoice.customer?.email || '-'), LEFT, blockTop + 13, { width: 240 });

  doc.fontSize(9).font('Helvetica').fillColor(MUTED);

  if (invoice.customer?.address) {
    // A postal address is the one field people type across several lines.
    doc.text(pdfSafe(String(invoice.customer.address).replace(/\r\n/g, '\n')), LEFT, doc.y + 1, { width: 240 });
  }
  if (invoice.customer?.contactPerson) {
    doc.text(pdfSafe(`Attn: ${invoice.customer.contactPerson}`), LEFT, doc.y + 1, { width: 240 });
  }
  doc.text(pdfSafe(invoice.customer?.email || ''), LEFT, doc.y + 1, { width: 240 });

  const buyerPhone = invoice.customer?.mobile || invoice.customer?.phone;
  if (buyerPhone) {
    doc.text(pdfSafe(buyerPhone), LEFT, doc.y + 1, { width: 240 });
  }
  if (invoice.customer?.gstin) {
    doc.text(`GSTIN ${invoice.customer.gstin}`, LEFT, doc.y + 1, { width: 240 });
  }
  if (invoice.customer?.pan) {
    doc.text(`PAN ${invoice.customer.pan}`, LEFT, doc.y + 1, { width: 240 });
  }

  const period = invoice.period?.end
    ? `${formatDate(invoice.period.start)} to ${formatDate(invoice.period.end)}`
    : formatDate(invoice.period?.start);

  doc.fontSize(8).font('Helvetica-Bold').fillColor(MUTED)
    .text('BILLING PERIOD', 320, blockTop, { width: 225, align: 'right' });
  doc.fontSize(10).font('Helvetica').fillColor(INK)
    .text(period, 320, blockTop + 13, { width: 225, align: 'right' });
  if (invoice.payment?.paymentId) {
    doc.fontSize(8).font('Helvetica-Bold').fillColor(MUTED)
      .text('PAYMENT REFERENCE', 320, blockTop + 34, { width: 225, align: 'right' });
    doc.fontSize(9).font('Helvetica').fillColor(INK)
      .text(invoice.payment.paymentId, 320, blockTop + 47, { width: 225, align: 'right' });
  }

  /* ── Line items ── */
  const tableTop = Math.max(doc.y, blockTop + 74) + 18;

  doc.rect(LEFT, tableTop, RIGHT - LEFT, 24).fill('#f9fafb');
  doc.fontSize(8).font('Helvetica-Bold').fillColor(MUTED)
    .text('DESCRIPTION', LEFT + 12, tableTop + 8)
    .text('AMOUNT', 380, tableTop + 8, { width: 153, align: 'right' });

  const rowY = tableTop + 34;
  doc.fontSize(10).font('Helvetica').fillColor(INK)
    .text(pdfSafe(invoice.line?.description || invoice.line?.planName || 'Subscription'), LEFT + 12, rowY, { width: 340 })
    .text(moneyAscii(invoice.amount, invoice.currency), 380, rowY, { width: 153, align: 'right' });

  let totalsY = Math.max(doc.y, rowY + 14) + 14;
  doc.moveTo(LEFT, totalsY).lineTo(RIGHT, totalsY).stroke(LINE);
  totalsY += 12;

  const totalRow = (label, value, { bold = false, size = 9.5 } = {}) => {
    doc.fontSize(size).font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor(bold ? INK : MUTED)
      .text(label, 300, totalsY, { width: 140, align: 'right' });
    doc.fontSize(size).font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor(INK)
      .text(value, 445, totalsY, { width: 100, align: 'right' });
    totalsY += bold ? 20 : 16;
  };

  // Tax is shown only when configured, and always as an inclusive split of the
  // amount that was actually charged.
  if (invoice.taxAmount > 0) {
    totalRow('Subtotal', moneyAscii(invoice.subtotal, invoice.currency));
    totalRow(`${pdfSafe(invoice.taxLabel)} (${invoice.taxPercent}%, inclusive)`, moneyAscii(invoice.taxAmount, invoice.currency));
  }
  totalRow('Total paid', moneyAscii(invoice.amount, invoice.currency), { bold: true, size: 12 });

  /* ── Footer ── */
  const footY = Math.max(totalsY + 24, 700);
  doc.moveTo(LEFT, footY).lineTo(RIGHT, footY).stroke(LINE);
  doc.fontSize(8.5).font('Helvetica').fillColor(MUTED)
    .text(
      pdfSafe(
        invoice.notes
          || `Paid via ${invoice.payment?.provider || 'card'}. This is a computer-generated invoice and needs no signature.`
      ),
      LEFT, footY + 10, { width: RIGHT - LEFT },
    );
  doc.fontSize(8).fillColor('#9ca3af')
    .text(pdfSafe(`Questions about this invoice? ${sellerEmail}`), LEFT, doc.y + 4, { width: RIGHT - LEFT });
}
