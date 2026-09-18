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
