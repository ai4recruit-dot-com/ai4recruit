// Invoices.
//
// A captured payment used to leave nothing behind but a line in planHistory.
// This builds the document a customer expects after paying: a numbered
// invoice with the seller's details, the plan that was bought, the period it
// covers and the payment reference - emailed on capture, listed in the account,
// and readable by an operator from the admin panel.
//
// The amount is never recomputed here. It is copied from what the payment
// gateway reported, so an invoice can only ever restate what was actually
// charged. Tax, when configured, is shown as an inclusive breakdown of that
// same total for the same reason.

import crypto from 'crypto';
import { env, brandLogoUrl, primaryFrontendUrl } from '../../config/env.js';
import { escapeHtml } from '../../shared/validate.js';
import { PLANS } from './plans.js';

/** "A4R-2026-0F3A91C2" - sortable by year, unique without a counter in Redis. */
export function invoiceNumber(at = new Date()) {
  const year = new Date(at).getUTCFullYear();
  const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${env.invoicePrefix}-${year}-${suffix}`;
}

/** Paise to a display string. Razorpay quotes in the minor unit throughout. */
export function money(paise, currency = 'INR') {
  const amount = (Number(paise) || 0) / 100;
  const formatted = amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'INR' ? `₹${formatted}` : `${currency} ${formatted}`;
}

/**
 * The same amount, written so a PDF can draw it.
 *
 * PDFKit's built-in Helvetica is WinAnsi-encoded and has no rupee glyph, so
 * "₹4,999.00" came out of the renderer as "¹4,999.00" - U+20B9 silently
 * truncated to its low byte. The web app and the HTML email keep the real
 * symbol; only the PDF, which cannot draw it, falls back to "Rs.".
 *
 * Embedding a Unicode font would be the other fix. It would also mean shipping
 * a font binary and growing every invoice by a few hundred kilobytes, for one
 * character that "Rs." expresses unambiguously on an Indian tax invoice.
 */
export function moneyAscii(paise, currency = 'INR') {
  const amount = (Number(paise) || 0) / 100;
  const formatted = amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'INR' ? `Rs. ${formatted}` : `${currency} ${formatted}`;
}

/**
 * Makes any string safe for the same renderer.
 *
 * Amounts are ours, but a company address, a contact name and the invoice note
 * are typed by the customer, and one pasted curly quote or en dash used to be
 * enough to put a stray character in the middle of a tax document. The common
 * typographic characters are mapped to their ASCII equivalents; anything else
 * outside WinAnsi is dropped rather than drawn as mojibake.
 */
const PDF_SUBSTITUTIONS = [
  [/[\u20B9]/g, 'Rs.'],
  [/[\u2018\u2019\u201A\u2032]/g, "'"],
  [/[\u201C\u201D\u201E\u2033]/g, '"'],
  [/[\u2013\u2014\u2212]/g, '-'],
  [/[\u2026]/g, '...'],
  [/[\u2192\u27A1]/g, '->'],
  [/[\u2713\u2714]/g, 'Yes'],
  [/[\u2717\u2718]/g, 'No'],
  [/\u00A0/g, ' '],
];

export function pdfSafe(value) {
  let text = String(value ?? '');
  for (const [pattern, replacement] of PDF_SUBSTITUTIONS) text = text.replace(pattern, replacement);
  // A tab has no glyph in any of PDFKit's built-in fonts, and passing one to
  // doc.text() does not merely drop it - the encoder mis-maps the rest of the
  // line, so a single leading tab turns the whole line into mojibake. That is
  // what happened to the Go model answers in the answer key: gofmt indents with
  // tabs, so every indented line came out as garbage while the unindented ones
  // were fine. Four spaces, which is what a tab was standing in for anyway.
  text = text.replace(/\t/g, '    ');

  // WinAnsi covers Latin-1 plus a handful of punctuation in 0x80–0x9F.
  // Newlines are kept; every other control character and anything above U+00FF
  // that survived the table above is dropped.
  return text.replace(/[^\n\x20-\x7E\xA0-\xFF]/g, '');
}

/**
 * Splits a gross amount into net + tax at the configured rate.
 *
 * Inclusive on purpose: the charge is fixed by the time an invoice exists, so
 * turning INVOICE_TAX_PERCENT on must change how the total is described, never
 * what it is. With the rate at 0 the whole amount is net and no tax row shows.
 */
export function taxBreakdown(grossPaise, percent = env.invoiceTaxPercent) {
  const gross = Math.max(0, Math.round(Number(grossPaise) || 0));
  const rate = Math.max(0, Number(percent) || 0);
  if (!rate) return { gross, net: gross, tax: 0, percent: 0 };

  const net = Math.round(gross / (1 + rate / 100));
  return { gross, net, tax: gross - net, percent: rate };
}

/**
 * The stored invoice record. Kept flat and self-contained: an invoice must
 * still read correctly years later, after the plan catalogue has been
 * repriced or renamed, so the price and the name are copied in rather than
 * looked up at render time.
 */
export function buildInvoice({
  user,
  plan,
  amount,
  currency = 'INR',
  provider = 'razorpay',
  paymentId,
  orderId,
  periodStart,
  periodEnd,
  status = 'paid',
  at = new Date(),
}) {
  const issuedAt = new Date(at).toISOString();
  const definition = PLANS[plan] || null;
  const tax = taxBreakdown(amount);

  return {
    id: invoiceNumber(at),
    status,
    issuedAt,
    // Who it is for. Copied, not referenced, for the same durability reason:
    // an invoice has to keep reading correctly after the customer edits their
    // profile or closes the account.
    customer: {
      email: user?.email || null,
      name: user?.name || null,
      company: user?.companyName || null,
      // The person to contact about this document, who is not always whoever
      // happened to click Pay.
      contactPerson: user?.contactPerson || null,
      mobile: user?.mobile || null,
      phone: user?.phone || null,
      address: user?.companyAddress || null,
      gstin: user?.gstin || null,
      // On the invoice because whoever files it needs it there.
      pan: user?.pan || null,
      country: user?.country || null,
    },
    seller: {
      name: env.invoiceSellerName,
      email: env.invoiceSellerEmail,
      phone: env.invoiceSellerPhone || null,
      address: env.invoiceSellerAddress || null,
      // Ours, from the server environment. Copied onto the record rather than
      // read at render time, so re-downloading an old invoice shows the
      // numbers that were ours when it was issued.
      gstin: env.invoiceSellerGstin || null,
      pan: env.invoiceSellerPan || null,
    },
    line: {
      plan,
      planName: definition?.name || plan,
      description: `${definition?.name || plan} plan - ${env.planCycleDays} day subscription`,
      quantity: 1,
    },
    period: {
      start: periodStart ? new Date(periodStart).toISOString() : issuedAt,
      end: periodEnd ? new Date(periodEnd).toISOString() : null,
    },
    currency,
    amount: tax.gross,
    subtotal: tax.net,
    taxAmount: tax.tax,
    taxPercent: tax.percent,
    taxLabel: env.invoiceTaxLabel,
    payment: {
      provider,
      paymentId: paymentId || null,
      orderId: orderId || null,
      paidAt: status === 'paid' ? issuedAt : null,
    },
    notes: env.invoiceNotes || null,
  };
}

/* ── Email rendering ──────────────────────────────────────────────────── */

const row = (label, value) =>
  `<tr>
     <td style="padding:6px 16px 6px 0;color:#6b7280;font-size:13px;white-space:nowrap">${escapeHtml(label)}</td>
     <td style="padding:6px 0;color:#14181f;font-size:13px">${value}</td>
   </tr>`;

/** The invoice body, dropped into the shared email shell by the caller. */
export function invoiceEmailHtml(invoice, { billingUrl, hasAttachment = true } = {}) {
  const period = invoice.period?.end
    ? `${formatDate(invoice.period.start)} – ${formatDate(invoice.period.end)}`
    : formatDate(invoice.period?.start);

  const taxRow = invoice.taxAmount > 0
    ? `<tr>
         <td style="padding:4px 0;color:#6b7280;font-size:13px">${escapeHtml(invoice.taxLabel)} (${invoice.taxPercent}%, inclusive)</td>
         <td style="padding:4px 0;text-align:right;color:#14181f;font-size:13px">${money(invoice.taxAmount, invoice.currency)}</td>
       </tr>`
    : '';

  const subtotalRow = invoice.taxAmount > 0
    ? `<tr>
         <td style="padding:4px 0;color:#6b7280;font-size:13px">Subtotal</td>
         <td style="padding:4px 0;text-align:right;color:#14181f;font-size:13px">${money(invoice.subtotal, invoice.currency)}</td>
       </tr>`
    : '';

  return `
    <h2 style="margin:0 0 4px">Payment received</h2>
    <p style="margin:0 0 20px;color:#6b7280;font-size:14px">
      Thank you - your ${escapeHtml(invoice.line.planName)} subscription is active.
      ${hasAttachment
        ? 'Your invoice is attached as a PDF, and the same details are below.'
        : 'This email is your invoice.'}
    </p>

    <div style="border:1px solid #e5e7eb;border-radius:12px;overflow:hidden">
      <div style="background:#f9fafb;padding:16px 20px;border-bottom:1px solid #e5e7eb">
        <p style="margin:0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#6b7280">Invoice</p>
        <p style="margin:2px 0 0;font-size:18px;font-weight:600;color:#14181f">${escapeHtml(invoice.id)}</p>
      </div>

      <div style="padding:16px 20px">
        <table style="border-collapse:collapse;width:100%">
          ${row('Issued', formatDate(invoice.issuedAt))}
          ${row('Billed to', escapeHtml(invoice.customer.company || invoice.customer.name || invoice.customer.email || ''))}
          ${invoice.customer.address ? row('Address', escapeHtml(invoice.customer.address).replace(/\n/g, '<br>')) : ''}
          ${invoice.customer.contactPerson ? row('Contact person', escapeHtml(invoice.customer.contactPerson)) : ''}
          ${row('Account', escapeHtml(invoice.customer.email || ''))}
          ${invoice.customer.mobile || invoice.customer.phone ? row('Mobile', escapeHtml(invoice.customer.mobile || invoice.customer.phone)) : ''}
          ${invoice.customer.gstin ? row('Customer GSTIN', escapeHtml(invoice.customer.gstin)) : ''}
          ${invoice.customer.pan ? row('Customer PAN', escapeHtml(invoice.customer.pan)) : ''}
          ${row('Plan', escapeHtml(invoice.line.planName))}
          ${row('Billing period', escapeHtml(period))}
          ${invoice.payment.paymentId ? row('Payment reference', `<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px">${escapeHtml(invoice.payment.paymentId)}</span>`) : ''}
          ${row('Method', escapeHtml(invoice.payment.provider))}
        </table>
      </div>

      <div style="padding:4px 20px 16px">
        <table style="border-collapse:collapse;width:100%;border-top:1px solid #e5e7eb;margin-top:4px">
          <tr>
            <td style="padding:12px 0 4px;color:#14181f;font-size:13px">${escapeHtml(invoice.line.description)}</td>
            <td style="padding:12px 0 4px;text-align:right;color:#14181f;font-size:13px">${money(invoice.amount, invoice.currency)}</td>
          </tr>
          ${subtotalRow}
          ${taxRow}
          <tr>
            <td style="padding:10px 0 0;border-top:1px solid #e5e7eb;font-weight:600;color:#14181f;font-size:15px">Total paid</td>
            <td style="padding:10px 0 0;border-top:1px solid #e5e7eb;text-align:right;font-weight:600;color:#14181f;font-size:15px">${money(invoice.amount, invoice.currency)}</td>
          </tr>
        </table>
      </div>
    </div>

    ${invoice.period?.end ? `
      <p style="margin:18px 0 0;font-size:13px;color:#6b7280">
        Your next payment is due on <strong style="color:#14181f">${escapeHtml(formatDate(invoice.period.end))}</strong>.
        If it is not received, the account is suspended after a
        ${env.planGraceDays}-day grace period and only an administrator can reactivate it.
      </p>` : ''}

    <p style="margin:14px 0 0;font-size:13px;color:#6b7280">
      All invoices for this account are listed at
      <a href="${escapeHtml(billingUrl || `${primaryFrontendUrl}/recruiter/billing`)}" style="color:#1F3AE0">your billing page</a>.
    </p>

    <p style="margin:18px 0 0;font-size:12px;color:#9ca3af;line-height:1.6">
      <strong style="color:#6b7280">${escapeHtml(invoice.seller.name)}</strong>
      ${invoice.seller.address ? `<br>${escapeHtml(invoice.seller.address)}` : ''}
      ${invoice.seller.gstin ? `<br>GSTIN ${escapeHtml(invoice.seller.gstin)}` : ''}
      ${invoice.seller.pan ? `<br>PAN ${escapeHtml(invoice.seller.pan)}` : ''}
      <br>${escapeHtml(invoice.seller.email)}${invoice.seller.phone ? ` · ${escapeHtml(invoice.seller.phone)}` : ''}
    </p>

    ${invoice.notes ? `<p style="margin:12px 0 0;font-size:12px;color:#9ca3af">${escapeHtml(invoice.notes)}</p>` : ''}
  `;
}

function formatDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Referenced by the PDF renderer and the email header so both use one logo. */
export const invoiceLogoUrl = brandLogoUrl;
