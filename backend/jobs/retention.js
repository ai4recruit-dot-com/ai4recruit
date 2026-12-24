// Deletes candidate data once its retention period has passed (DPDP Act
// s.8(7)). Off unless CANDIDATE_RETENTION_DAYS or PROCTORING_RETENTION_DAYS is
// set. Runs once a day; a named lock keeps two servers from sweeping at once.

import { env } from '../config/env.js';
import { store } from '../data/store.js';
import { runInClientDatabase } from '../data/tenant.js';
import { sweepRetention } from '../domain/privacy/personalData.js';

const DAY_MS = 24 * 60 * 60 * 1000;
let timer = null;

export async function runRetentionSweep() {
  const lock = await store.acquireNamedLock('retention-sweep', 60 * 60);
  if (!lock) return null;
  try {
    const sweep = () => sweepRetention({
      candidateDays: env.candidateRetentionDays,
      proctoringDays: env.proctoringRetentionDays,
    });
    const result = await sweep();
    // Students on client domains are in the second database.
    if (env.clientDatabaseUrl) {
      const client = await runInClientDatabase(sweep);
      for (const key of Object.keys(result)) result[key] += client[key];
    }
    console.log(
      `[retention] ${result.attemptsErased} attempts and ${result.applicationsErased} applications erased, `
      + `evidence cleared from ${result.evidenceCleared} attempts, ${result.files} files deleted`
    );
    return result;
  } finally {
    await store.releaseNamedLock('retention-sweep', lock);
  }
}

function tick() {
  runRetentionSweep().catch(err => console.error('[retention] sweep failed:', err.message));
}

export function startRetentionScheduler() {
  if (timer) return timer;
  const { candidateRetentionDays: c, proctoringRetentionDays: p } = env;
  if (!c && !p) {
    console.log('[boot] Data retention sweep off (CANDIDATE_RETENTION_DAYS / PROCTORING_RETENTION_DAYS not set)');
    return null;
  }
  setTimeout(tick, 10 * 60_000).unref();
  timer = setInterval(tick, DAY_MS);
  timer.unref();
  console.log(`[boot] Data retention sweep daily (attempts ${c || 'kept'}${c ? 'd' : ''}, snapshots ${p || 'kept'}${p ? 'd' : ''})`);
  return timer;
}
