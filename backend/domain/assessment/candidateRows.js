// Validating a spreadsheet of candidates before a single email goes out.
//
// The file itself is parsed in the browser, where the recruiter can be shown a
// preview and fix a bad column before uploading anything. What arrives here is
// therefore already rows of {name, email} - but it arrives from a client, so
// none of it is trusted and all of it is checked again.
//
// The rule the product owner set is that name and email are both required. A
// row missing either is reported back with its spreadsheet line number rather
// than dropped, because a recruiter who uploads 200 rows and is told "48 sent"
// has no way to find the twelve that did not.

import { escapeHtml } from '../../shared/validate.js';

/** Matches the address check the rest of the app uses. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

/**
 * Domains reserved by the RFCs for documentation and testing.
 *
 * Nothing can be delivered to any of them, ever - that is what reserving them
 * is for. They are shaped like real addresses, so they pass every syntax
 * check, sail through the preview, and fail at the provider. The recruiter
 * then sees "your list is wrong" after the send rather than before it, with no
 * hint which part of it.
 *
 * Caught here instead, at upload, where the row can still be fixed.
 */
const UNDELIVERABLE_DOMAINS = new Set([
  // RFC 2606 and RFC 6761 set these aside so that nothing can ever be
  // delivered to them. That is the whole list - domains like company.com or
  // email.com look like placeholders but are really registered, and refusing
  // one would turn away a genuine candidate.
  'example.com', 'example.org', 'example.net', 'example.edu',
  'localhost', 'invalid',
]);

export function isUndeliverableDomain(email) {
  const domain = String(email || '').trim().toLowerCase().split('@').pop();
  if (!domain) return false;
  return UNDELIVERABLE_DOMAINS.has(domain)
    // .test, .invalid, .example and .localhost are reserved top-level domains.
    || /\.(test|invalid|example|localhost)$/.test(domain);
}

export const UNDELIVERABLE_REASON =
  'That domain cannot receive email - it is reserved for examples. Use a real address.';

export const MAX_ROWS = 500;
const MAX_NAME = 120;

const cell = (value) => (typeof value === 'string' ? value : value == null ? '' : String(value)).trim();

/**
 * Sorts rows into those that can be invited and those that cannot.
 *
 * `existing` is the set of addresses already invited to this assessment; those
 * are reported as skipped rather than failed, because re-uploading last week's
 * sheet with ten new names on the end is a normal thing to do and should not
 * read as ten errors.
 *
 * Returns { valid, rejected, duplicates }, where every entry carries `row` -
 * the 1-based line in the sheet, header included - so the UI can point at it.
 */
export function reviewCandidateRows(rows, existing = new Set()) {
  const valid = [];
  const rejected = [];
  const duplicates = [];
  const seen = new Set();

  const list = Array.isArray(rows) ? rows : [];

  list.forEach((raw, i) => {
    // +2: spreadsheets are 1-based and the first line is the header.
    const row = i + 2;
    const name = cell(raw?.name ?? raw?.Name ?? raw?.candidateName);
    const email = cell(raw?.email ?? raw?.Email ?? raw?.candidateEmail).toLowerCase();

    if (!name && !email) return;              // a blank line at the end of a sheet

    if (!name) {
      rejected.push({ row, name, email, reason: 'Name is missing' });
      return;
    }
    if (!email) {
      rejected.push({ row, name, email, reason: 'Email is missing' });
      return;
    }
    if (!EMAIL_RE.test(email)) {
      rejected.push({ row, name, email, reason: 'That is not a valid email address' });
      return;
    }
    if (isUndeliverableDomain(email)) {
      rejected.push({ row, name, email, reason: UNDELIVERABLE_REASON });
      return;
    }
    if (seen.has(email)) {
      duplicates.push({ row, name, email, reason: 'Appears more than once in this file' });
      return;
    }
    if (existing.has(email)) {
      duplicates.push({ row, name, email, reason: 'Already invited to this assessment' });
      return;
    }

    seen.add(email);
    valid.push({ row, name: name.slice(0, MAX_NAME), email });
  });

  return { valid, rejected, duplicates };
}

/** A one-line summary for the toast the recruiter sees. */
export function summarise({ sent, failed, rejected, duplicates }) {
  const parts = [`${sent} invitation${sent === 1 ? '' : 's'} sent`];
  if (failed) parts.push(`${failed} failed to send`);
  if (rejected) parts.push(`${rejected} row${rejected === 1 ? '' : 's'} rejected`);
  if (duplicates) parts.push(`${duplicates} skipped as duplicates`);
  return parts.join(', ');
}

/** Escaped for use in an email or an HTML preview. */
export const displayName = (row) => escapeHtml(row.name);
