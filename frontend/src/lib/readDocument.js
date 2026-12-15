// Reading resumes and job descriptions into plain text, in the browser.
//
// Done here rather than on the server so the files themselves never leave the
// recruiter's computer: only the text goes up, which is all screening reads,
// and nothing has to store a PDF.
//
// PDF goes through pdfjs, loaded only when a PDF is actually opened. Word
// files (.docx) and .zip archives are both zip files underneath; SheetJS,
// already used for the candidate spreadsheets, carries a zip reader, so they
// need no new dependency either.

let xlsxPromise = null;
const loadXlsx = () => (xlsxPromise ||= import('xlsx'));

export const RESUME_TYPES = '.pdf,.docx,.txt,.zip';
export const EXPORT_TYPES = '.xlsx,.xls,.csv';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_BYTES = 60 * 1024 * 1024;
export const MAX_FILES = 500;

const extOf = (name) => String(name || '').toLowerCase().split('.').pop();
const baseName = (path) => String(path || '').split('/').pop();

/** Text of a PDF. Takes a File or the bytes. */
export async function extractPdfText(fileOrBytes) {
  const pdfjsLib = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = fileOrBytes instanceof Uint8Array
    ? fileOrBytes
    : new Uint8Array(await fileOrBytes.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  let out = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    // hasEOL marks the end of a line in the PDF; keeping it keeps the
    // resume's lines apart instead of one long run of words.
    out += content.items.map(it => (typeof it.str === 'string' ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join('') + '\n';
  }
  return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (s) => s
  .replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENTITIES[e])
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

/** Entries of a zip, by path, without the reader's own bookkeeping entries. */
async function unzip(bytes) {
  const XLSX = await loadXlsx();
  const archive = XLSX.CFB.read(bytes, { type: 'array' });
  const out = [];
  archive.FileIndex.forEach((entry, i) => {
    const path = String(archive.FullPaths[i] || '').replace(/^Root Entry\//, '');
    if (entry.type !== 2 || !entry.content || !path || path.includes('\u0001') || path.endsWith('/')) return;
    out.push({ path, bytes: entry.content instanceof Uint8Array ? entry.content : new Uint8Array(entry.content) });
  });
  return out;
}

/** Text of a Word .docx. */
export async function extractDocxText(bytes) {
  const entries = await unzip(bytes);
  const doc = entries.find(e => e.path.toLowerCase() === 'word/document.xml');
  if (!doc) throw new Error('not a Word document');
  const xml = new TextDecoder('utf-8').decode(doc.bytes);
  return decodeXml(xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function textOf(name, bytes) {
  const ext = extOf(name);
  if (ext === 'pdf') return extractPdfText(bytes);
  if (ext === 'docx') return extractDocxText(bytes);
  if (ext === 'txt') return new TextDecoder('utf-8').decode(bytes);
  if (ext === 'doc') throw new Error('Old Word format (.doc). Save it as .docx or PDF.');
  throw new Error('Not a resume file. Use PDF, Word (.docx) or .txt.');
}

const tidy = (text) => String(text || '').replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();

/**
 * Reads resume files - PDF, .docx, .txt, or a .zip of them - into text.
 *
 * Returns what could be read and, separately, what could not and why, so the
 * recruiter sees "scan.pdf: no text" rather than a file quietly missing.
 */
export async function readResumeFiles(files, onProgress = () => {}) {
  const items = [];
  const problems = [];
  const queue = [];

  for (const file of files) {
    if (extOf(file.name) === 'zip') {
      if (file.size > MAX_ZIP_BYTES) { problems.push({ fileName: file.name, reason: 'This zip is over 60 MB. Split it into smaller ones.' }); continue; }
      try {
        const entries = await unzip(new Uint8Array(await file.arrayBuffer()));
        for (const e of entries) {
          const name = baseName(e.path);
          if (!name || name.startsWith('.') || e.path.startsWith('__MACOSX')) continue;
          queue.push({ name, bytes: () => Promise.resolve(e.bytes), size: e.bytes.length });
        }
      } catch {
        problems.push({ fileName: file.name, reason: 'This zip could not be opened.' });
      }
    } else {
      queue.push({ name: file.name, bytes: async () => new Uint8Array(await file.arrayBuffer()), size: file.size });
    }
  }

  if (queue.length > MAX_FILES) {
    problems.push({ fileName: `${queue.length - MAX_FILES} more files`, reason: `Only ${MAX_FILES} resumes are read at a time.` });
    queue.length = MAX_FILES;
  }

  for (let i = 0; i < queue.length; i++) {
    const f = queue[i];
    onProgress({ done: i, total: queue.length, current: f.name });
    if (f.size > MAX_FILE_BYTES) { problems.push({ fileName: f.name, reason: 'Over 10 MB.' }); continue; }
    try {
      // eslint-disable-next-line no-await-in-loop
      const text = tidy(await textOf(f.name, await f.bytes()));
      if (text.replace(/\s+/g, '').length < 75) {
        problems.push({ fileName: f.name, reason: 'No readable text. A scanned image needs to be saved as a text PDF first.' });
      } else {
        items.push({ fileName: f.name, text });
      }
    } catch (err) {
      problems.push({ fileName: f.name, reason: /format|resume file/.test(err.message) ? err.message : 'This file could not be read.' });
    }
  }
  onProgress({ done: queue.length, total: queue.length, current: '' });
  return { items, problems };
}

/* ── Applicant exports ─────────────────────────────────────────────────── */

const squash = (s) => String(s ?? '').trim().toLowerCase().replace(/[^a-z]/g, '');
const NAME_KEYS = ['name', 'fullname', 'candidatename', 'applicantname', 'candidate', 'applicant'];
const FIRST_KEYS = ['firstname', 'givenname'];
const LAST_KEYS = ['lastname', 'surname', 'familyname'];
const EMAIL_KEYS = ['email', 'emailid', 'emailaddress', 'mail', 'candidateemail', 'applicantemail'];
const PHONE_KEYS = ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'contact', 'contactnumber', 'mobileno', 'phoneno'];
const pick = (headers, keys) => headers.find(h => keys.includes(squash(h)));

/**
 * Rows of an applicant export from a job site (Naukri, Internshala, LinkedIn,
 * Indeed all offer one), each turned into a short text profile.
 *
 * Every column goes into the text - "Skills: React, Node", "Experience: 3
 * years", "Current company: ..." - because each site names its columns
 * differently and screening reads text anyway. Name, email and phone are also
 * picked out when a column for them can be found.
 */
export async function readApplicantExport(file) {
  const XLSX = await loadXlsx();
  const book = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
  const sheetName = book.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(book.Sheets[sheetName], { defval: '', raw: false });
  if (!rows.length) throw new Error('That file has no rows under its header.');

  const headers = Object.keys(rows[0]);
  const nameCol = pick(headers, NAME_KEYS);
  const firstCol = pick(headers, FIRST_KEYS);
  const lastCol = pick(headers, LAST_KEYS);
  const emailCol = pick(headers, EMAIL_KEYS);
  const phoneCol = pick(headers, PHONE_KEYS);

  const items = [];
  const problems = [];
  rows.slice(0, MAX_FILES).forEach((row, i) => {
    const name = String(nameCol ? row[nameCol] : [row[firstCol], row[lastCol]].filter(Boolean).join(' ')).trim();
    const email = String(emailCol ? row[emailCol] : '').trim().toLowerCase();
    const phone = String(phoneCol ? row[phoneCol] : '').trim();
    const text = headers
      .map(h => [h, String(row[h] ?? '').trim()])
      .filter(([, v]) => v)
      .map(([h, v]) => `${h}: ${v}`)
      .join('\n');
    const label = name || email || `Row ${i + 2}`;
    if (text.replace(/\s+/g, '').length < 75) {
      problems.push({ fileName: label, reason: 'Too little in this row to screen - add the skills or experience columns to the export.' });
      return;
    }
    items.push({ fileName: `${file.name} · row ${i + 2}`, name, email, phone, text });
  });
  if (rows.length > MAX_FILES) {
    problems.push({ fileName: `${rows.length - MAX_FILES} more rows`, reason: `Only ${MAX_FILES} rows are read at a time.` });
  }
  return { items, problems, sheetName, columns: headers.length };
}
