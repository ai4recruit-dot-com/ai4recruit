// Reading a candidate list out of a spreadsheet, in the browser.
//
// Parsed here rather than on the server so the recruiter sees exactly what is
// about to be sent - the matched columns, the rows that will go out, and the
// rows that will not - before a single email leaves. An upload that turns into
// "48 of 60 sent" after the fact cannot be taken back.
//
// The server validates all of it again. This is for the person, not for safety.

// Loaded on demand, not at import.
//
// SheetJS is about 400KB. Bundling it into the assessment page would make every
// recruiter pay for it on every visit so that the few who upload a list do not
// wait a moment - the wrong way round. It is fetched when a file is actually
// chosen, and cached by the browser after that.
let xlsxPromise = null;
const loadXlsx = () => (xlsxPromise ||= import('xlsx'));

/** Every spelling of the two required columns we are willing to recognise. */
const NAME_KEYS = [
  'name', 'candidatename', 'candidate name', 'fullname', 'full name',
  'candidate', 'firstname', 'first name',
];
const EMAIL_KEYS = [
  'email', 'candidateemail', 'candidate email', 'emailaddress',
  'email address', 'e-mail', 'mail',
];

export const ACCEPTED_TYPES = '.xlsx,.xls,.csv';
export const MAX_ROWS = 500;

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
const squash = (s) => norm(s).replace(/\s+/g, '');

function matchColumn(headers, candidates) {
  for (const h of headers) {
    if (candidates.includes(squash(h)) || candidates.includes(norm(h))) return h;
  }
  return null;
}

/**
 * Reads the first sheet of a file into { rows, headers, nameColumn, emailColumn }.
 *
 * Throws with a message meant for a recruiter, not a developer - a file with no
 * email column is a normal mistake and the fix is to say which columns were
 * actually found.
 */
export async function parseCandidateFile(file) {
  const XLSX = await loadXlsx();
  const buffer = await file.arrayBuffer();

  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: 'array' });
  } catch {
    throw new Error('That file could not be read. Save it as .xlsx or .csv and try again.');
  }

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('That file has no sheets in it.');

  // defval keeps empty cells as empty strings, so a row missing one field still
  // arrives with the right shape and can be reported as incomplete.
  const raw = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '', raw: false });
  if (!raw.length) throw new Error('That sheet is empty. The first row should be the column headings.');

  const headers = Object.keys(raw[0]);
  const nameColumn = matchColumn(headers, NAME_KEYS);
  const emailColumn = matchColumn(headers, EMAIL_KEYS);

  if (!nameColumn || !emailColumn) {
    const missing = [!nameColumn && 'name', !emailColumn && 'email'].filter(Boolean).join(' and ');
    throw new Error(
      `The file needs a ${missing} column. `
      + `Found: ${headers.length ? headers.join(', ') : 'no headings at all'}.`
    );
  }

  const rows = raw.map((r, i) => ({
    // +2, so this is the line number in the sheet with the header counted.
    row: i + 2,
    name: String(r[nameColumn] ?? '').trim(),
    email: String(r[emailColumn] ?? '').trim().toLowerCase(),
  })).filter(r => r.name || r.email);   // drop the blank lines sheets collect

  return { rows, headers, nameColumn, emailColumn, sheetName };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

/**
 * Domains reserved by the RFCs for documentation and testing.
 *
 * Nothing can ever be delivered to any of them — that is what reserving them
 * is for. They are shaped like real addresses, so they pass every syntax check
 * and only fail at the provider, which rejects the whole send and tells the
 * recruiter their list is wrong without saying which row.
 *
 * Mirrors UNDELIVERABLE_DOMAINS in backend/domain/assessment/candidateRows.js.
 * Duplicated rather than shared because the two halves of this app do not
 * import from each other; the server checks it again either way, and the test
 * suite asserts the two lists agree.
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
    || /\.(test|invalid|example|localhost)$/.test(domain);
}

export const UNDELIVERABLE_REASON =
  'That domain cannot receive email — it is reserved for examples. Use a real address.';

/**
 * Splits parsed rows three ways, matching the checks the server will apply so
 * the preview does not promise more than it delivers.
 *
 *   ready      - will be invited
 *   problems   - cannot be invited: a missing field or an address that is not one
 *   duplicates - already handled: on this file twice, or already invited
 *
 * The third group is separate from the second on purpose. Re-uploading last
 * week's sheet with ten new names on the end is a completely normal thing to
 * do, and showing forty already-invited people as forty errors makes a working
 * upload look broken. They are not problems; they are people who already have
 * their invitation.
 */
export function reviewRows(rows, alreadyInvited = []) {
  const existing = new Set(alreadyInvited.map(e => String(e).trim().toLowerCase()));
  const seen = new Set();
  const ready = [];
  const problems = [];
  const duplicates = [];

  for (const r of rows) {
    if (!r.name) { problems.push({ ...r, reason: 'Name is missing' }); continue; }
    if (!r.email) { problems.push({ ...r, reason: 'Email is missing' }); continue; }
    if (!EMAIL_RE.test(r.email)) { problems.push({ ...r, reason: 'Not a valid email address' }); continue; }
    if (isUndeliverableDomain(r.email)) { problems.push({ ...r, reason: UNDELIVERABLE_REASON }); continue; }
    if (seen.has(r.email)) { duplicates.push({ ...r, reason: 'Listed twice in this file' }); continue; }
    if (existing.has(r.email)) {
      duplicates.push({ ...r, reason: 'Already invited to this assessment' });
      continue;
    }
    seen.add(r.email);
    ready.push(r);
  }

  return { ready, problems, duplicates };
}

/** A starter file, so nobody has to guess the column names. */
export async function downloadTemplate() {
  const XLSX = await loadXlsx();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['name', 'email'],
    // example.com on purpose. It is the domain the RFCs reserve for exactly
    // this, and it is the one address the validation above refuses by name —
    // so a recruiter who uploads the template without editing it is told
    // "that domain cannot receive email, use a real address" at upload,
    // instead of watching two invitations fail at the provider afterwards.
    //
    // A plausible-looking placeholder like yourcompany.com would be worse:
    // that domain is really registered, so it would pass every check and try
    // to deliver to somebody else's mail server.
    ['Replace this row', 'first.candidate@example.com'],
    ['And this one', 'second.candidate@example.com'],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Candidates');
  XLSX.writeFile(book, 'candidate-list-template.xlsx');
}
