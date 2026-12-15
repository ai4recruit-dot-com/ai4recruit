/**
 * Restores a snapshot written by scripts/dbBackup.js.
 *
 *   node scripts/dbRestore.js <backup.json> --yes
 *
 * Writes every key from the file back (overwriting keys with the same name).
 * Keys created after the backup are left alone. Without --yes it only prints
 * what it would do.
 */
import fs from 'fs';
import { rawRedis, hashFromReply } from './dbBackup.js';

const file = process.argv[2];
const confirm = process.argv.includes('--yes');
if (!file) { console.error('Usage: node scripts/dbRestore.js <backup.json> --yes'); process.exit(1); }

const { entries, createdAt, keyCount } = JSON.parse(fs.readFileSync(file, 'utf8'));
console.log(`Backup from ${createdAt}: ${keyCount} keys`);
if (!confirm) { console.log('Dry run. Re-run with --yes to write them back.'); process.exit(0); }

const redis = rawRedis();
let done = 0;
for (const { key, type, ttlMs, value } of entries) {
  if (ttlMs === -2 || value == null) continue;
  await redis.del(key);
  if (type === 'string') await redis.set(key, value);
  else if (type === 'set' && value.length) await redis.sadd(key, ...value);
  else if (type === 'hash' && Object.keys(hashFromReply(value)).length) await redis.hset(key, hashFromReply(value));
  else if (type === 'list' && value.length) await redis.rpush(key, ...value);
  else if (type === 'zset') {
    for (let i = 0; i < value.length; i += 2) await redis.zadd(key, { score: Number(value[i + 1]), member: value[i] });
  }
  if (ttlMs > 0) await redis.pexpire(key, ttlMs);
  done++;
}
console.log(`Restored ${done} keys.`);
