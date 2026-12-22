// Text for PDFKit documents (reports, offer letters, answer keys, docs).
//
// PDFKit's built-in Helvetica/Courier are WinAnsi-encoded, so anything outside
// Latin-1 has to be mapped to ASCII before it is drawn - see pdfSafe() below.
// Every PDF in the app passes its text through here.

/**
 * Makes any string safe for PDFKit's built-in fonts.
 *
 * Those fonts are WinAnsi-encoded: they have no rupee glyph ("₹4,999" came out
 * as "¹4,999") and no curly quotes, dashes or arrows. Reports, offer letters
 * and answer keys carry text typed by people and written by an AI, so one
 * pasted curly quote or en dash used to be enough to put a stray character in
 * the middle of a document. The common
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
