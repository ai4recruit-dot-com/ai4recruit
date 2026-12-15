/**
 * Moves assessments between the two storage layouts.
 *
 *   node scripts/assessmentStorage.js status        how many are in each layout
 *   node scripts/assessmentStorage.js split         every assessment into parts (the current layout)
 *   node scripts/assessmentStorage.js join          every assessment back into one record
 *
 * `split` is optional: an assessment is split the first time anything in it
 * changes. `join` is for going back to a release from before the split,
 * which reads only the one record; run it with the servers stopped, so no
 * candidate saves into a part while it is being folded back. Take a backup
 * first (scripts/dbBackup.js).
 */
import 'dotenv/config';
import { redis, store } from '../data/store.js';

const command = process.argv[2] || 'status';
const ids = await redis.smembers('assessments_index');

async function layoutOf(id) {
  const doc = await redis.get(`assessment:${id}`);
  if (!doc) return 'missing';
  return doc.storage === 2 && !Array.isArray(doc.sessions) && !Array.isArray(doc.invites) ? 'split' : 'single';
}

if (command === 'status') {
  const count = { split: 0, single: 0, missing: 0 };
  for (const id of ids) count[await layoutOf(id)] += 1;
  console.log(`${ids.length} assessments: ${count.split} split, ${count.single} single record, ${count.missing} missing`);
} else if (command === 'split') {
  const n = await store.splitAllAssessments();
  console.log(`split ${n} of ${ids.length} assessments`);
} else if (command === 'join') {
  let joined = 0;
  for (const id of ids) {
    // Any record in the new layout, including one an older server has since
    // written arrays into: its hashes hold the rest of its attempts.
    const raw = await redis.get(`assessment:${id}`);
    if (raw?.storage !== 2) continue;
    const full = await store.getAssessment(id);
    const { storage, ...doc } = full;
    await redis.set(`assessment:${id}`, doc);
    await redis.del(`assessment:${id}:sessions`, `assessment:${id}:attempts`, `assessment:${id}:invites`, `assessment:${id}:status`);
    joined += 1;
    console.log(`joined ${id.slice(0, 8)}: ${doc.sessions.length} attempts, ${doc.invites.length} invitations`);
  }
  console.log(`joined ${joined} of ${ids.length} assessments`);
} else {
  console.error('Use: status | split | join');
  process.exit(1);
}
process.exit(0);
