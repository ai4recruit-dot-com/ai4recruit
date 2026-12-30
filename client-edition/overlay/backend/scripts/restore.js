// Puts a backup back.
//
//   npm run db:restore -- path/to/backup.json         shows what is in the file
//   npm run db:restore -- path/to/backup.json --yes   writes it to the database
//
// Records with the same name are overwritten. Newer records are left alone.

import fs from 'node:fs';
import { rawDatabase, asObject } from './dbClient.js';

const file = process.argv.slice(2).find(a => a !== '--yes');
if (!file) {
  console.error('Usage: npm run db:restore -- path/to/backup.json --yes');
  process.exit(1);
}

const WRITE = {
  string: (db, key, v) => db.set(key, v),
  set: (db, key, v) => v.length && db.sadd(key, ...v),
  hash: (db, key, v) => Object.keys(asObject(v)).length && db.hset(key, asObject(v)),
  list: (db, key, v) => v.length && db.rpush(key, ...v),
  zset: async (db, key, v) => {
    for (let i = 0; i < v.length; i += 2) await db.zadd(key, { score: Number(v[i + 1]), member: v[i] });
  },
};

try {
  const { entries, createdAt } = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Backup from ${createdAt}: ${entries.length} records`);
  if (!process.argv.includes('--yes')) {
    console.log('Nothing was changed. Add --yes to write them to the database.');
    process.exit(0);
  }
  const db = rawDatabase();
  let done = 0;
  for (const { key, type, ttlMs, value } of entries) {
    if (ttlMs === -2 || value === null || value === undefined || !WRITE[type]) continue;
    await db.del(key);
    await WRITE[type](db, key, value);
    if (ttlMs > 0) await db.pexpire(key, ttlMs);
    done += 1;
  }
  console.log(`Restored ${done} records.`);
  process.exit(0);
} catch (err) {
  console.error('Restore failed:', err.message);
  process.exit(1);
}
