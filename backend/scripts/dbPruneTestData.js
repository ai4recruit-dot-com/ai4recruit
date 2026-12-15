/**
 * Removes every customer account and everything it owns, EXCEPT the accounts
 * you name. Used to wipe test data before handing the platform over.
 *
 *   node scripts/dbPruneTestData.js --keep a@x.com,b@y.com --keep-admin ops@x.com          (dry run)
 *   node scripts/dbPruneTestData.js --keep a@x.com,b@y.com --keep-admin ops@x.com --yes    (delete)
 *
 * With --yes it ALWAYS writes a full backup first (scripts/dbBackup.js) and
 * aborts if the backup fails. Undo with:  node scripts/dbRestore.js <file> --yes
 *
 * Deleted for every account not kept:
 *   user:*, assessment:* (+ candidate sessions inside them), interview:*,
 *   room:*, offer:*, invoice:*, support:*, their per-account index sets,
 *   and their entries in users_index / assessments_index / invoices_index /
 *   support_index. Admin logins not in --keep-admin are removed too.
 *   Short-lived trial:* and ratelimit:* counters are cleared.
 *
 * --clear-history also empties planHistory, statusHistory and the invoice
 * copies on the KEPT accounts (their current plan and status are kept).
 */
import path from 'path';
import { backupDatabase, DEFAULT_BACKUP_DIR, rawRedis } from './dbBackup.js';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const list = (v) => String(v || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

const KEEP = new Set(list(arg('--keep')));
const KEEP_ADMINS = new Set(list(arg('--keep-admin')));
const EXECUTE = process.argv.includes('--yes');
const BACKUP_DIR = arg('--backup-dir') || DEFAULT_BACKUP_DIR;
const CLEAR_HISTORY = process.argv.includes('--clear-history');
// Past-only fields on a kept user record. Current plan/status stay as they are.
const HISTORY_FIELDS = ['planHistory', 'statusHistory', 'invoices', 'lastInvoiceId'];

if (!KEEP.size || !KEEP_ADMINS.size) {
  console.error('Refusing to run without --keep <emails> and --keep-admin <emails>.');
  process.exit(1);
}

const redis = rawRedis();
const norm = (s) => String(s || '').trim().toLowerCase();
const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };

async function scan(match) {
  const out = [];
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, { match, count: 1000 });
    out.push(...keys);
    cursor = String(next);
  } while (cursor !== '0');
  return out;
}

async function docs(prefix) {
  const keys = await scan(`${prefix}:*`);
  const out = [];
  for (let i = 0; i < keys.length; i += 50) {
    const batch = keys.slice(i, i + 50);
    const vals = await redis.mget(...batch);
    batch.forEach((k, j) => out.push({ key: k, doc: parse(vals[j]) }));
  }
  return out;
}

const del = new Set();
const srem = {}; // indexKey -> Set(members)
const remove = (index, member) => { (srem[index] ||= new Set()).add(member); };

// Users
for (const email of await redis.smembers('users_index')) {
  if (!KEEP.has(norm(email))) { del.add(`user:${email}`); remove('users_index', email); }
}
for (const { key } of await docs('user')) {
  if (!KEEP.has(norm(key.slice(5)))) del.add(key);
}

// Assessments
const keptAssessments = new Set();
const assessmentParts = [];
for (const { key, doc } of await docs('assessment')) {
  const id = key.slice('assessment:'.length);
  // assessment:<id>:sessions and the like belong to their assessment.
  if (id.includes(':')) { assessmentParts.push(key); continue; }
  if (doc && KEEP.has(norm(doc.recruiterId))) keptAssessments.add(id);
  else del.add(key);
}
for (const key of assessmentParts) {
  if (!keptAssessments.has(key.split(':')[1])) del.add(key);
}
for (const id of await redis.smembers('assessments_index')) {
  if (!keptAssessments.has(id)) remove('assessments_index', id);
}

// Interviews + their room pointers
const deletedInterviews = new Set();
for (const { key, doc } of await docs('interview')) {
  if (!doc || !KEEP.has(norm(doc.recruiterId))) {
    del.add(key);
    deletedInterviews.add(key.slice('interview:'.length));
    if (doc?.roomId) del.add(`room:${doc.roomId}`);
  }
}
for (const roomKey of await scan('room:*')) {
  const target = parse(await redis.get(roomKey)) ?? await redis.get(roomKey);
  if (deletedInterviews.has(String(target))) del.add(roomKey);
  else if (!(await redis.exists(`interview:${target}`))) del.add(roomKey); // orphan
}

// Offers
for (const { key, doc } of await docs('offer')) {
  if (!doc || !KEEP.has(norm(doc.recruiterId))) del.add(key);
}

// Invoices
for (const { key, doc } of await docs('invoice')) {
  if (!doc || !KEEP.has(norm(doc.recruiterEmail))) {
    del.add(key);
    remove('invoices_index', key.slice('invoice:'.length));
  }
}

// Support queries
for (const { key, doc } of await docs('support')) {
  if (!doc || !KEEP.has(norm(doc.email))) {
    del.add(key);
    remove('support_index', key.slice('support:'.length));
  }
}
for (const id of await redis.smembers('support_index')) {
  if (!(await redis.exists(`support:${id}`))) remove('support_index', id);
}

// Per-account index sets
for (const prefix of ['assessments', 'interviews', 'offers', 'invoices']) {
  for (const key of await scan(`${prefix}:*`)) {
    if (!KEEP.has(norm(key.slice(prefix.length + 1)))) del.add(key);
  }
}

// Admin logins
for (const email of await redis.smembers('admins_index')) {
  if (!KEEP_ADMINS.has(norm(email))) { del.add(`admin:${email}`); remove('admins_index', email); }
}

// Ephemeral counters left by tests
for (const key of [...await scan('trial:*'), ...await scan('ratelimit:*'), ...await scan('lock:*'), ...await scan('otp:*'), ...await scan('verified:*')]) {
  del.add(key);
}

// ── Report ──
const byPrefix = {};
for (const k of del) { const p = k.split(':')[0]; byPrefix[p] = (byPrefix[p] || 0) + 1; }
console.log('Keeping accounts :', [...KEEP].join(', '));
console.log('Keeping admins   :', [...KEEP_ADMINS].join(', '));
console.log('Kept assessments :', keptAssessments.size);
console.log('Keys to delete   :', del.size, byPrefix);
console.log('Index removals   :', Object.fromEntries(Object.entries(srem).map(([k, v]) => [k, v.size])));

if (!EXECUTE) {
  console.log('\nDry run - nothing deleted. Re-run with --yes.');
  process.exit(0);
}

// ── Backup, then delete ──
// --skip-backup only when a full backup was taken moments ago by hand.
let file = '<your backup file>';
if (process.argv.includes('--skip-backup')) {
  console.log('\nSkipping backup (--skip-backup).');
} else {
  console.log('\nBacking up before delete...');
  const out = await backupDatabase(BACKUP_DIR, 'before-prune');
  file = out.file;
  console.log(`Backup OK: ${out.keyCount} keys -> ${path.resolve(file)}`);
}

const keys = [...del];
for (let i = 0; i < keys.length; i += 100) await redis.del(...keys.slice(i, i + 100));
for (const [index, members] of Object.entries(srem)) {
  const m = [...members];
  for (let i = 0; i < m.length; i += 100) await redis.srem(index, ...m.slice(i, i + 100));
}
console.log(`Deleted ${keys.length} keys.`);

// --clear-history: wipe the audit trail on the KEPT accounts too, so a demo or
// handed-over account starts clean. Current plan and status are untouched -
// only the past entries (and invoice copies on the user record) go.
if (CLEAR_HISTORY) {
  for (const email of KEEP) {
    const key = `user:${email}`;
    const user = parse(await redis.get(key));
    if (!user) continue;
    const before = { plan: (user.planHistory || []).length, status: (user.statusHistory || []).length };
    for (const f of HISTORY_FIELDS) delete user[f];
    await redis.set(key, JSON.stringify(user));
    console.log(`Cleared history on ${email}: ${before.plan} plan, ${before.status} status entries`);
  }
}

console.log(`Undo with: node scripts/dbRestore.js "${file}" --yes`);
