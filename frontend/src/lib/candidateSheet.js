// Reading a candidate list out of a spreadsheet, in the browser.
//
// Parsed here rather than on the server so the recruiter sees exactly what is
// about to be sent — the matched columns, the rows that will go out, and the
// rows that will not — before a single email leaves. An upload that turns into
// "48 of 60 sent" after the fact cannot be taken back.
//
// The server validates all of it again. This is for the person, not for safety.

// Loaded on demand, not at import.
//
// SheetJS is about 400KB. Bundling it into the assessment page would make every
// recruiter pay for it on every visit so that the few who upload a list do not
// wait a moment — the wrong way round. It is fetched when a file is actually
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
 * Throws with a message meant for a recruiter, not a developer — a file with no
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
 * Splits parsed rows into what can be sent and what cannot, matching the checks
 * the server will apply so the preview does not promise more than it delivers.
 */
export function reviewRows(rows, alreadyInvited = []) {
  const existing = new Set(alreadyInvited.map(e => String(e).trim().toLowerCase()));
  const seen = new Set();
  const ready = [];
  const problems = [];

  for (const r of rows) {
    if (!r.name) { problems.push({ ...r, reason: 'Name is missing' }); continue; }
    if (!r.email) { problems.push({ ...r, reason: 'Email is missing' }); continue; }
    if (!EMAIL_RE.test(r.email)) { problems.push({ ...r, reason: 'Not a valid email address' }); continue; }
    if (seen.has(r.email)) { problems.push({ ...r, reason: 'Appears twice in this file' }); continue; }
    if (existing.has(r.email)) { problems.push({ ...r, reason: 'Already invited' }); continue; }
    seen.add(r.email);
    ready.push(r);
  }

  return { ready, problems };
}

/** A starter file, so nobody has to guess the column names. */
export async function downloadTemplate() {
  const XLSX = await loadXlsx();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['name', 'email'],
    ['Asha Menon', 'asha.menon@example.com'],
    ['Rahul Verma', 'rahul.verma@example.com'],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Candidates');
  XLSX.writeFile(book, 'candidate-list-template.xlsx');
}
